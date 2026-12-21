BEGIN;

-- When a corrected deduction was posted before an earlier bill, FIFO may
-- have used up the older receipt. Release ONE such reservation by reversing
-- and re-queuing the same settlement on the same day. The draft must post
-- it again in chronological order or the entire operation rolls back.
CREATE FUNCTION app_private.requeue_dated_owner_deduction(
  p_org uuid, p_property uuid, p_owner uuid, p_month date, p_waiting uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  item record;
  reversal uuid;
  replacement uuid;
  earlier date;
BEGIN
  IF p_org IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR actor IS NULL OR app_private.is_super_admin(p_org) IS NOT TRUE
    OR app_private.can_access_property(p_org,p_property,'finance.correct_records') IS NOT TRUE
    THEN RETURN NULL; END IF;
  PERFORM app_private.assert_financial_write_allowed(p_org);
  PERFORM app_private.lock_open_property_financial_month(p_org,p_property,'USD',p_month);
  PERFORM app_private.lock_owner_balance_lifecycle(p_org,p_property,p_owner,'USD');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':'||p_property::text||':owner-cash',0));
  IF EXISTS (SELECT FROM public.owner_balance_periods b WHERE b.organization_id=p_org
      AND b.property_id=p_property AND b.owner_person_id=p_owner AND b.month_start>=p_month
      AND (b.status='closed' OR b.closed_revision_id IS NOT NULL))
    OR EXISTS (SELECT FROM public.owner_close_series b WHERE b.organization_id=p_org
      AND b.property_id=p_property AND b.owner_person_id=p_owner AND b.month_start>=p_month
      AND b.current_closed_revision_id IS NOT NULL) THEN RETURN NULL; END IF;

  -- An unposted withdrawal is a separate commitment. Leave its funding alone.
  IF EXISTS (SELECT FROM public.property_withdrawals w WHERE w.organization_id=p_org
    AND w.property_id=p_property AND w.owner_person_id=p_owner AND w.currency='USD'
    AND w.withdrawal_date>=p_month AND w.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_org
      AND s.source_type='owner_distribution' AND s.source_line_id=w.id))
  THEN RETURN NULL; END IF;

  SELECT app_private.owner_fee_cash_event_date(c) INTO earlier
  FROM public.owner_charge_cash_allocations c
  JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
  JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id
  WHERE c.organization_id=p_org AND c.property_id=p_property AND c.id=p_waiting
    AND c.reversal_of_id IS NULL AND c.amount>0 AND i.property_id=p_property
    AND i.owner_person_id=p_owner AND i.currency='USD' AND i.lifecycle='issued'
    AND NOT EXISTS (SELECT FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=c.id)
  FOR UPDATE OF c;
  IF earlier IS NULL OR date_trunc('month',earlier)::date<>p_month THEN RETURN NULL; END IF;

  -- Only rematch an active replacement made by the audited date correction.
  -- Never move a vendor payment, a payout, a receipt or an opening balance.
  SELECT c.id,c.amount,c.owner_invoice_line_id,c.allocation_date,t.id AS submission
  INTO item
  FROM public.owner_charge_cash_allocations c
  JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
    AND l.property_id=c.property_id AND l.source_type='owner_expense' AND l.reversal_of_id IS NULL
  JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id
    AND i.property_id=p_property AND i.owner_person_id=p_owner AND i.lifecycle='issued' AND i.currency='USD'
  JOIN public.expense_submissions t ON t.organization_id=c.organization_id AND t.property_id=c.property_id
    AND t.approved_responsibility_id=l.source_id AND t.status='approved'
  JOIN public.owner_event_allocation_sets a ON a.organization_id=c.organization_id AND a.property_id=c.property_id
    AND a.source_type='owner_invoice_payment' AND a.source_line_id=c.id AND a.event_date=c.allocation_date
    AND a.explicit_owner_person_id=p_owner AND a.gross_signed_amount=-c.amount
  JOIN public.owner_event_owner_allocations o ON o.organization_id=a.organization_id AND o.allocation_set_id=a.id
    AND o.owner_person_id=p_owner AND o.allocated_gross_signed_amount=-c.amount
  JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
    AND m.component='ips_held_owner_cash' AND m.signed_amount=-c.amount
  WHERE c.organization_id=p_org AND c.property_id=p_property AND c.reversal_of_id IS NULL
    AND c.amount>0 AND c.allocation_date>earlier AND c.allocation_date<p_month+interval '1 month'
    AND NOT EXISTS (SELECT FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=c.id)
    AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=m.id)
    AND EXISTS (SELECT FROM app_private.financial_idempotency_requests f WHERE f.organization_id=p_org
      AND f.operation='correct_pending_expense_deduction_date' AND f.status='completed'
      AND f.result_ids->>'replacementId'=c.id::text)
    AND EXISTS (SELECT FROM app_private.owner_carryover_cash_reservations use_of_rent
      JOIN public.owner_component_movements rent ON rent.organization_id=use_of_rent.organization_id
        AND rent.id=use_of_rent.source_movement_id
      JOIN public.owner_event_owner_allocations ro ON ro.organization_id=rent.organization_id
        AND ro.id=rent.owner_event_owner_allocation_id
      JOIN public.owner_event_allocation_sets receipt ON receipt.organization_id=ro.organization_id
        AND receipt.id=ro.allocation_set_id AND receipt.source_type='tenant_rent_receipt'
      WHERE use_of_rent.organization_id=p_org AND use_of_rent.consumer_movement_id=m.id
        AND rent.property_id=p_property AND rent.owner_person_id=p_owner
        AND rent.event_date BETWEEN p_month AND earlier)
  ORDER BY c.allocation_date DESC,c.id LIMIT 1 FOR UPDATE OF c,t;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
    allocation_date,amount,created_by,reversal_of_id)
  VALUES(p_org,p_property,item.owner_invoice_line_id,item.allocation_date,-item.amount,actor,item.id)
  RETURNING id INTO reversal;
  PERFORM public.allocate_owner_event(p_org,'reversal',reversal,'draft-rematch:'||reversal);
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
    allocation_date,amount,created_by)
  VALUES(p_org,p_property,item.owner_invoice_line_id,item.allocation_date,item.amount,actor)
  RETURNING id INTO replacement;
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
  VALUES(p_org,actor,'expense_submission',item.submission,'rematched_owner_deduction',
    jsonb_build_object('allocationId',item.id,'amount',item.amount,'date',item.allocation_date),
    jsonb_build_object('replacementId',replacement,'reversalId',reversal,'amount',item.amount,
      'date',item.allocation_date,'earlierAllocationId',p_waiting));
  RETURN replacement;
END;
$$;
REVOKE ALL ON FUNCTION app_private.requeue_dated_owner_deduction(uuid,uuid,uuid,date,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing permissions, monthly locks and order. Retry just
-- one out-of-order debit, with no writes at deployment time.
DO $guard$
BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text)'::regprocedure),chr(13),''),'UTF8')),'hex')
    <> '04cf13478d49a1d62647594376a4b756fd6a32bc9e71db3524be938a55bcf789'
  THEN RAISE EXCEPTION 'Unexpected owner draft definition'; END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.prepare_pilot_owner_statement_draft(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_month_start date, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  month_end date := (p_month_start + interval '1 month' - interval '1 day')::date;
  source record;
  rematched uuid;
  draft jsonb;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR auth.uid() IS NULL
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.close_periods') IS NOT TRUE
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.record_payments') IS NOT TRUE THEN
    RAISE EXCEPTION 'owner_balance_generation_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_month_start IS NULL OR extract(day FROM p_month_start)<>1 OR p_idempotency_key IS NULL
    OR length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023';
  END IF;
  IF p_month_start > date_trunc('month',now() AT TIME ZONE 'Asia/Phnom_Penh')::date OR EXISTS (
      SELECT 1 FROM app_private.financial_write_controls w WHERE w.organization_id=p_organization_id AND
        p_month_start < date_trunc('month',w.financial_start_date)::date
    ) THEN RAISE EXCEPTION 'owner_statement_draft_month_invalid' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.property_owners a WHERE a.organization_id=p_organization_id AND a.property_id=p_property_id
        AND a.person_id=p_owner_person_id AND a.archived_at IS NULL AND a.started_on<=month_end
        AND (a.ended_on IS NULL OR a.ended_on>=p_month_start)
    ) THEN RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023'; END IF;
  PERFORM app_private.lock_property_financial_month(p_organization_id,p_property_id,'USD',p_month_start);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
      AND p.property_id=p_property_id AND p.owner_person_id=p_owner_person_id AND p.currency='USD'
      AND p.month_start=p_month_start AND p.status='closed') THEN
    RAISE EXCEPTION 'owner_balance_period_closed' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start)->'blockers') b
    WHERE b->>'code'='earlier_dependent_period_stale') THEN
    RAISE EXCEPTION 'owner_statement_draft_earlier_month_unresolved' USING ERRCODE='23514';
  END IF;
  LOOP
    -- Match the funding order in prepare_owner_distribution_sources. Reread the
    -- queue after each allocation so newly eligible reversals keep their date.
    SELECT q.source_type,q.source_line_id INTO source
    FROM public.get_owner_event_allocation_queue(p_organization_id,p_property_id,'USD',p_month_start,month_end) q
    WHERE q.allocation_state='pending' AND q.allocation_set_id IS NULL
    ORDER BY q.event_date, CASE
      WHEN q.source_type IN ('management_fee_occurrence','owner_paid_cost') THEN 0
      WHEN q.source_type IN ('tenant_rent_receipt','owner_contribution','owner_direct_rent_receipt','security_deposit_receipt') THEN 1
      WHEN q.source_type='reversal' THEN 2
      WHEN q.source_type='owner_invoice_payment' THEN 3
      ELSE 4 END, q.source_type,q.source_line_id
    LIMIT 1;
    EXIT WHEN NOT FOUND;
    BEGIN
      PERFORM public.allocate_owner_event(p_organization_id,source.source_type,source.source_line_id,
        'owner-draft:' || auth.uid()::text || ':' || source.source_type || ':' || source.source_line_id::text);
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM<>'insufficient_authoritative_held_cash' OR source.source_type<>'owner_invoice_payment'
        OR rematched IS NOT NULL THEN RAISE; END IF;
      rematched:=app_private.requeue_dated_owner_deduction(
        p_organization_id,p_property_id,p_owner_person_id,p_month_start,source.source_line_id);
      IF rematched IS NULL THEN RAISE; END IF;
      CONTINUE;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
        AND s.property_id=p_property_id AND s.source_type=source.source_type AND s.source_line_id=source.source_line_id) THEN
      RAISE EXCEPTION 'owner_statement_draft_source_unresolved' USING ERRCODE='23514';
    END IF;
  END LOOP;
  draft:=public.generate_owner_balance_period(p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start,p_idempotency_key);
  IF rematched IS NOT NULL AND (draft->>'status' IS DISTINCT FROM 'ready'
    OR NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s
      JOIN public.owner_event_owner_allocations a ON a.organization_id=s.organization_id AND a.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=a.organization_id AND m.owner_event_owner_allocation_id=a.id
      WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id AND a.owner_person_id=p_owner_person_id
        AND s.source_type='owner_invoice_payment' AND s.source_line_id=rematched
        AND m.component='ips_held_owner_cash' AND m.signed_amount=s.gross_signed_amount AND m.signed_amount<0)
    OR EXISTS (SELECT FROM public.get_owner_event_allocation_queue(
       p_organization_id,p_property_id,'USD',p_month_start,month_end) q WHERE q.allocation_state<>'allocated')) THEN
    RAISE EXCEPTION 'owner_statement_draft_source_unresolved' USING ERRCODE='23514';
  END IF;
  RETURN draft;
END; $function$;


COMMIT;
