BEGIN;

-- A correction may reverse one source and replace it with several others.
-- Wait for the complete transaction. The allocation authority already marks
-- the affected drafts stale through the last dependent month. Rebuild those
-- snapshots in order without calling Prepare draft (which sweeps the queue).
-- One transaction-local request per property, even for a multi-line bill.
-- Only the inserting transaction can see it and the deferred trigger consumes
-- it before commit. No worker, retries of the payment or persistent jobs.
CREATE TABLE app_private.owner_draft_refresh_requests (
  transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
  organization_id uuid NOT NULL,
  property_id uuid NOT NULL,
  currency public.currency_code NOT NULL,
  from_month date NOT NULL,
  PRIMARY KEY(transaction_id,organization_id,property_id,currency)
);
REVOKE ALL ON app_private.owner_draft_refresh_requests FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE app_private.owner_draft_refresh_requests ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER zzzzz_financial_reset_checkpoint_seal AFTER INSERT OR UPDATE OR DELETE
  ON app_private.owner_draft_refresh_requests FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_financial_reset_checkpoint_row();

CREATE FUNCTION app_private.request_owner_draft_refresh()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  first_month date := date_trunc('month',NEW.event_date)::date;
BEGIN
  IF auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid()
    OR NOT EXISTS (SELECT FROM public.owner_balance_periods p
      WHERE p.organization_id=NEW.organization_id AND p.property_id=NEW.property_id
        AND p.currency=NEW.currency AND p.status<>'closed' AND p.month_start>=first_month)
    OR EXISTS (SELECT FROM app_private.financial_write_controls c
      WHERE c.organization_id=NEW.organization_id AND c.status<>'open')
  THEN RETURN NULL; END IF;
  INSERT INTO app_private.owner_draft_refresh_requests AS request
    (organization_id,property_id,currency,from_month)
    VALUES (NEW.organization_id,NEW.property_id,NEW.currency,first_month)
    ON CONFLICT (transaction_id,organization_id,property_id,currency)
    DO UPDATE SET from_month=excluded.from_month WHERE excluded.from_month<request.from_month;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.request_owner_draft_refresh()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER request_owner_draft_refresh
AFTER INSERT ON public.owner_event_allocation_sets
FOR EACH ROW WHEN (NEW.source_type IN ('tenant_rent_receipt','owner_direct_rent_receipt',
  'management_fee_occurrence','owner_paid_cost','owner_invoice_payment','reversal'))
EXECUTE FUNCTION app_private.request_owner_draft_refresh();

CREATE FUNCTION app_private.refresh_open_owner_drafts_after_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  draft record;
  first_month date;
  result jsonb;
  waiting uuid[] := '{}';
BEGIN
  DELETE FROM app_private.owner_draft_refresh_requests r
  WHERE r.transaction_id=NEW.transaction_id AND r.organization_id=NEW.organization_id
    AND r.property_id=NEW.property_id AND r.currency=NEW.currency
  RETURNING r.from_month INTO first_month;
  IF NOT FOUND OR auth.uid() IS NULL
    OR app_private.can_access_property(NEW.organization_id,NEW.property_id,'finance.close_periods') IS NOT TRUE
  THEN RETURN NULL; END IF;

  FOR draft IN
    SELECT p.id,p.month_start,p.owner_person_id
    FROM public.owner_balance_periods p
    WHERE p.organization_id=NEW.organization_id AND p.property_id=NEW.property_id
      AND p.currency=NEW.currency AND p.month_start>=first_month AND p.status IN ('stale','blocked')
      AND p.closed_revision_id IS NULL AND NOT EXISTS (
        SELECT FROM public.owner_close_series s WHERE s.organization_id=p.organization_id
          AND s.property_id=p.property_id AND s.owner_person_id=p.owner_person_id
          AND s.currency=p.currency AND s.month_start=p.month_start
          AND s.current_closed_revision_id IS NOT NULL AND s.state IN ('closed','stale'))
    ORDER BY p.month_start,p.owner_person_id
  LOOP
    IF draft.owner_person_id=ANY(waiting) THEN CONTINUE; END IF;
    BEGIN
      PERFORM app_private.lock_open_property_financial_month(
        NEW.organization_id,NEW.property_id,NEW.currency,draft.month_start);
      result := public.generate_owner_balance_period(NEW.organization_id,NEW.property_id,
        draft.owner_person_id,NEW.currency,draft.month_start,'draft-refresh:'||gen_random_uuid());
      -- Manual generation replaces a blocked draft's components with a
      -- blocker. In the background keep the last snapshot explicitly stale
      -- and let the normal readiness checks explain which source needs review.
      IF result->>'status' IS DISTINCT FROM 'ready' THEN
        RAISE EXCEPTION 'owner_draft_waiting_for_review' USING ERRCODE='PDR01';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Never turn a successful edit into a second save attempt because
      -- reporting needs attention. Preserve the stale/blocked state on error.
      waiting := array_append(waiting,draft.owner_person_id);
      IF SQLSTATE<>'PDR01' THEN
        RAISE WARNING 'Owner draft refresh deferred for period % (%)',draft.id,SQLSTATE;
      END IF;
    END;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.refresh_open_owner_drafts_after_allocation()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE CONSTRAINT TRIGGER refresh_open_owner_drafts_after_allocation
AFTER INSERT ON app_private.owner_draft_refresh_requests DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION app_private.refresh_open_owner_drafts_after_allocation();

-- Posted owner expenses differ from rent and fee corrections. Their approved
-- bill, cash deduction and reversal can still be pending in the source queue.
-- Only follow the exact invoice line saved by this edit. Never pay a bill,
-- sweep other pending items, pick a new owner or create a new statement.
CREATE FUNCTION app_private.assign_saved_owner_cost_for_draft()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item record;
  source record;
  cost_id uuid := NEW.approved_responsibility_id;
  org uuid := NEW.organization_id;
  prop uuid := NEW.property_id;
BEGIN
  IF auth.uid() IS NULL OR cost_id IS NULL OR
    EXISTS (SELECT FROM app_private.financial_write_controls c WHERE c.organization_id=org AND c.status<>'open') OR
    (CASE WHEN NEW.status='approved' THEN NEW.reviewed_by ELSE NEW.reversed_by END) IS DISTINCT FROM auth.uid()
    OR NOT EXISTS (SELECT FROM public.owner_balance_periods p WHERE p.organization_id=org
      AND p.property_id=prop AND p.status<>'closed')
    OR app_private.can_access_property(org,prop,'finance.close_periods') IS NOT TRUE
    OR app_private.can_access_property(org,prop,'finance.record_payments') IS NOT TRUE
  THEN RETURN NULL; END IF;

  -- A new approval must still appear in the unassigned queue, including
  -- when a closer was already waiting on that approval. Only an actual
  -- correction of a previously posted expense can carry its assignment.
  IF NEW.status='approved' AND NOT EXISTS (
    SELECT FROM public.expense_transaction_lines line
    JOIN public.expense_transactions replacement ON replacement.organization_id=line.organization_id
      AND replacement.id=line.transaction_id AND replacement.status='approved'
    WHERE line.organization_id=org AND line.submission_id=NEW.id AND (
      EXISTS (SELECT FROM public.expense_transactions original
        WHERE original.organization_id=org AND original.id=replacement.replaces_transaction_id
          AND original.replacement_transaction_id=replacement.id AND original.status='reversed')
      OR EXISTS (SELECT FROM public.expense_legacy_replacements legacy
        WHERE legacy.organization_id=org AND legacy.transaction_id=replacement.id))
  ) THEN RETURN NULL; END IF;

  SELECT r.id,r.owner_invoice_line_id AS line_id,i.owner_person_id,e.invoice_date,e.currency
  INTO item
  FROM public.ips_expense_responsibilities r
  JOIN public.finance_expense_items e ON e.organization_id=r.organization_id AND e.property_id=r.property_id
    AND e.id=r.finance_expense_item_id AND e.id=NEW.approved_finance_expense_item_id
    AND (e.status='paid' OR (NEW.status='reversed' AND e.status='posted')) AND e.archived_at IS NULL
  JOIN public.owner_invoice_lines l ON l.organization_id=r.organization_id AND l.property_id=r.property_id
    AND l.id=r.owner_invoice_line_id AND l.source_id=r.id AND l.source_type='owner_expense'
    AND l.amount=r.customer_total_amount AND l.reversal_of_id IS NULL
  JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.property_id=l.property_id
    AND i.id=l.invoice_id AND i.owner_person_id=r.responsible_person_id AND i.currency=e.currency
  WHERE r.organization_id=org AND r.property_id=prop AND r.id=cost_id AND r.responsibility='owner';
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=org
      AND s.source_type='owner_paid_cost' AND s.source_line_id=cost_id)
    AND (SELECT array_agg(r.owner_person_id) FROM app_private.validate_owner_roster_on_date(
      org,prop,item.invoice_date) r) IS DISTINCT FROM ARRAY[item.owner_person_id]
  THEN RETURN NULL; END IF;

  FOR source IN
    SELECT * FROM (
      SELECT 'owner_paid_cost' AS kind,item.id AS line_id,item.invoice_date AS event_date,1 AS priority
      UNION ALL
      SELECT CASE WHEN a.reversal_of_id IS NULL THEN 'owner_invoice_payment' ELSE 'reversal' END,
        a.id,a.allocation_date,CASE WHEN a.reversal_of_id IS NULL THEN 2 ELSE 3 END
      FROM public.owner_charge_cash_allocations a
      WHERE a.organization_id=org AND a.property_id=prop AND a.owner_invoice_line_id=item.line_id
        AND (NEW.status='approved' OR a.reversal_of_id IS NOT NULL OR EXISTS (
          SELECT FROM public.owner_charge_cash_allocations c WHERE c.organization_id=org
            AND c.owner_invoice_line_id=item.line_id AND c.reversal_of_id=a.id))
      UNION ALL
      SELECT 'reversal',a.id,a.adjustment_date,4
      FROM public.expense_customer_adjustments a
      WHERE NEW.status='reversed' AND a.organization_id=org
        AND a.property_id=prop AND a.submission_id=NEW.id AND a.responsibility_id=cost_id
    ) changes
    WHERE NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=org
      AND s.source_type=changes.kind AND s.source_line_id=changes.line_id)
    ORDER BY priority,event_date,line_id
  LOOP
    -- Resolve eligibility per missing leg. An already assigned bill may
    -- have been issued before the open month containing its reversal.
    IF NOT EXISTS (SELECT FROM public.owner_balance_periods p WHERE p.organization_id=org
        AND p.property_id=prop AND p.currency=item.currency AND p.owner_person_id=item.owner_person_id
        AND p.month_start=date_trunc('month',source.event_date)::date AND p.status<>'closed')
      OR EXISTS (SELECT FROM public.owner_close_series s WHERE s.organization_id=org
        AND s.property_id=prop AND s.currency=item.currency AND s.current_closed_revision_id IS NOT NULL
        AND s.month_start>=date_trunc('month',source.event_date)::date AND s.state IN ('closed','stale'))
    THEN RAISE EXCEPTION 'owner_cost_draft_scope_not_open' USING ERRCODE='23514'; END IF;
    PERFORM app_private.lock_open_property_financial_month(org,prop,item.currency,
      date_trunc('month',source.event_date)::date);
    PERFORM public.allocate_owner_event(org,source.kind,source.line_id,
      'draft-cost:'||source.kind||':'||source.line_id);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Failed roster, permission or funding checks leave the exact source pending
  -- for review. Roll back this attempt together, without resubmitting the cost.
  RAISE WARNING 'Owner expense draft pending for % (%)',NEW.id,SQLSTATE;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.assign_saved_owner_cost_for_draft()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE CONSTRAINT TRIGGER assign_saved_owner_cost_for_draft
AFTER UPDATE OF status ON public.expense_submissions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.responsibility='owner'
  AND NEW.status IN ('approved','reversed'))
EXECUTE FUNCTION app_private.assign_saved_owner_cost_for_draft();
COMMIT;
