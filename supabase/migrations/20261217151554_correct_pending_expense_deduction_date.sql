BEGIN;

-- A deduction cancelled on the same day, before either side reached the
-- owner ledger, never spent owner cash. Record that exact pair as history.
-- An already posted debit always keeps its original movement and fingerprint.
CREATE FUNCTION app_private.cancelled_pending_expense(cash public.owner_charge_cash_allocations)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT cash.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND cash.reversal_of_id IS NULL AND cash.amount>0 AND EXISTS (
      SELECT 1 FROM public.owner_charge_cash_allocations r
      JOIN public.owner_invoice_lines l ON l.organization_id=r.organization_id
        AND l.id=r.owner_invoice_line_id AND l.property_id=r.property_id AND l.source_type='owner_expense'
      WHERE r.organization_id=cash.organization_id AND r.property_id=cash.property_id
        AND r.owner_invoice_line_id=cash.owner_invoice_line_id AND r.reversal_of_id=cash.id
        AND r.allocation_date=cash.allocation_date AND r.amount=-cash.amount
    ) AND NOT EXISTS (
      SELECT 1 FROM public.owner_event_allocation_sets s
      JOIN public.owner_event_owner_allocations a ON a.organization_id=s.organization_id AND a.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=a.organization_id AND m.owner_event_owner_allocation_id=a.id
      WHERE s.organization_id=cash.organization_id AND s.source_type='owner_invoice_payment' AND s.source_line_id=cash.id
    );
$$;
REVOKE ALL ON FUNCTION app_private.cancelled_pending_expense(public.owner_charge_cash_allocations)
  FROM PUBLIC,anon,authenticated,service_role;

-- Keep the standard source, ownership, allocation, and reversal checks.
-- Explicit choices to leave an amount owed must survive future rent sweeps.
-- A later vendor bill reversal must only reverse still-active deductions.
DO $patch$
DECLARE c record; def text;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('app_private.resolve_legacy_owner_cash_source(uuid,text,uuid)',
     'f4eb3865a5cb673ba6c3b2701892b9de541e420ff51a3d42921ccdfa0f237345',
     $a$      'ips_held_owner_cash'::public.owner_balance_component,
      false,$a$,
     $b$      CASE WHEN app_private.cancelled_pending_expense(cash) THEN NULL
           ELSE 'ips_held_owner_cash'::public.owner_balance_component END,
      app_private.cancelled_pending_expense(cash),$b$),
    ('app_private.apply_available_owner_cash(uuid,uuid,date,uuid)',
     'aeb62adef42523fda9a2eddbd7c74d099f88784d65544899e64d44e6f5bf7234',
     $a$    ORDER BY invoice.issue_date, line.sort_order, line.id$a$,
     $b$      AND NOT EXISTS (
        SELECT 1 FROM public.owner_charge_cash_allocations prior
        JOIN public.owner_charge_cash_allocations cancelled
          ON cancelled.organization_id=prior.organization_id AND cancelled.reversal_of_id=prior.id
        JOIN app_private.financial_idempotency_requests decision
          ON decision.organization_id=prior.organization_id AND decision.operation='correct_pending_expense_deduction_date'
          AND decision.status='completed' AND decision.result_ids->>'reversalId'=cancelled.id::text
          AND decision.result_ids->>'replacementId' IS NULL
        WHERE line.source_type='owner_expense' AND prior.organization_id=line.organization_id
          AND prior.owner_invoice_line_id=line.id
      )
    ORDER BY invoice.issue_date, line.sort_order, line.id$b$),
    ('public.reverse_expense(uuid,uuid,date,text,text)',
     '3c48c6a829e58773259f5062fd8c96711a6383ec9864e4c76e90ee3988dfba60',
     $a$        AND allocation.reversal_of_id IS NULL
      ORDER BY allocation.created_at, allocation.id$a$,
     $b$        AND allocation.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r
          WHERE r.organization_id=allocation.organization_id AND r.reversal_of_id=allocation.id)
      ORDER BY allocation.created_at, allocation.id$b$)
  ) AS edits(signature,sha,needle,replacement)
  LOOP
    def:=replace(pg_get_functiondef(c.signature::regprocedure),chr(13),'');
    IF encode(extensions.digest(def,'sha256'),'hex')<>c.sha
      OR cardinality(string_to_array(def,c.needle))<>2 THEN
      RAISE EXCEPTION 'Expense timing predecessor changed: %',c.signature;
    END IF;
    EXECUTE replace(def,c.needle,c.replacement);
  END LOOP;
END;
$patch$;

-- Only an approved vendor expense whose owner deduction was never posted.
-- Neither option replaces any vendor payment or edits a batch of expenses.
CREATE FUNCTION public.correct_pending_expense_deduction_date(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_allocation_id uuid, p_original_date date, p_amount numeric, p_new_date date,
  p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  op constant text:='correct_pending_expense_deduction_date';
  org uuid:=p_organization_id;
  prop uuid:=p_property_id;
  branch uuid;
  item record;
  claim record;
  payload jsonb;
  answer jsonb;
  reason text:=btrim(p_reason);
  reversal uuid;
  replacement uuid;
  balance jsonb;
  held numeric;
  due numeric;
  target_month date:=date_trunc('month',p_original_date)::date;
  today date;
  day_paid date;
  move_count integer;
  posted_cash numeric;
  settled numeric;
BEGIN
  IF actor IS NULL OR org IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR app_private.is_super_admin(org) IS NOT TRUE THEN
    RAISE EXCEPTION 'expense_timing_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(org);
  PERFORM app_private.assert_property_permission(org,prop,'finance.correct_records');
  PERFORM app_private.assert_property_permission(org,prop,'finance.record_payments');
  today:=app_private.rent_business_date(org);
  IF p_allocation_id IS NULL OR prop IS NULL OR p_owner_person_id IS NULL
    OR p_original_date IS NULL OR NOT isfinite(p_original_date) OR p_original_date>today
    OR p_amount IS NULL OR p_amount<=0 OR p_amount>=1000000000000 OR round(p_amount,2)<>p_amount
    OR length(coalesce(reason,'')) NOT BETWEEN 8 AND 400
    OR length(btrim(coalesce(p_idempotency_key,''))) NOT BETWEEN 8 AND 120
    OR (p_new_date IS NOT NULL AND (NOT isfinite(p_new_date) OR p_new_date>today
         OR p_new_date=p_original_date OR date_trunc('month',p_new_date)::date<>target_month)) THEN
    RAISE EXCEPTION 'expense_timing_invalid' USING ERRCODE='22023';
  END IF;
  payload:=jsonb_build_object('property',prop,'owner',p_owner_person_id,'id',p_allocation_id,
    'previous',p_original_date,'amount',p_amount,'date',p_new_date,'reason',reason);
  answer:=app_private.get_financial_idempotency_replay(org,op,p_idempotency_key,actor,payload);
  IF answer IS NOT NULL THEN RETURN answer; END IF;

  SELECT branch_id INTO STRICT branch FROM public.properties
    WHERE organization_id=org AND id=prop AND archived_at IS NULL;
  PERFORM app_private.lock_financial_month_scope(org,branch,target_month);
  PERFORM app_private.lock_open_property_financial_month(org,prop,'USD',target_month);
  PERFORM app_private.lock_owner_balance_lifecycle(org,prop,p_owner_person_id,'USD');
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text||':'||prop::text||':owner-cash',0));
  SELECT * INTO claim FROM app_private.claim_financial_idempotency(org,op,p_idempotency_key,actor,payload);
  IF claim.is_replay THEN RETURN claim.result_ids; END IF;

  SELECT l.id AS line_id,l.amount AS line_total,r.id AS responsibility_id,r.held_cash_amount,
    r.ips_advance_amount,e.paid_date,e.id AS expense_id,s.id AS submission_id
  INTO item
  FROM public.owner_charge_cash_allocations a
  JOIN public.owner_invoice_lines l ON l.organization_id=a.organization_id AND l.property_id=a.property_id
    AND l.id=a.owner_invoice_line_id AND l.source_type='owner_expense' AND l.reversal_of_id IS NULL
  JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.property_id=l.property_id
    AND i.id=l.invoice_id AND i.lifecycle='issued' AND i.currency='USD' AND i.owner_person_id=p_owner_person_id
  JOIN public.ips_expense_responsibilities r ON r.organization_id=l.organization_id AND r.property_id=l.property_id
    AND r.id=l.source_id AND r.owner_invoice_line_id=l.id AND r.responsibility='owner' AND r.customer_total_amount=l.amount
    AND r.responsible_person_id=p_owner_person_id
  JOIN public.finance_expense_items e ON e.organization_id=r.organization_id AND e.property_id=r.property_id
    AND e.id=r.finance_expense_item_id AND e.archived_at IS NULL AND e.status='paid' AND e.currency='USD'
  JOIN public.expense_submissions s ON s.organization_id=e.organization_id AND s.property_id=e.property_id
    AND s.approved_finance_expense_item_id=e.id AND s.approved_responsibility_id=r.id AND s.status='approved'
  WHERE a.organization_id=org AND a.property_id=prop AND a.id=p_allocation_id
    AND a.allocation_date=p_original_date AND a.amount=p_amount AND a.reversal_of_id IS NULL
    AND e.paid_date BETWEEN target_month AND p_original_date AND l.recognized_on BETWEEN target_month AND p_original_date
  FOR UPDATE OF a,l,i,r,e,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'expense_timing_changed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.owner_event_allocation_sets a WHERE a.organization_id=org AND a.source_line_id=p_allocation_id)
    OR EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations a WHERE a.organization_id=org AND a.reversal_of_id=p_allocation_id)
    OR EXISTS(SELECT 1 FROM public.owner_payment_allocations a WHERE a.organization_id=org AND a.owner_invoice_line_id=item.line_id)
    OR EXISTS(SELECT 1 FROM public.expense_customer_adjustments a WHERE a.organization_id=org AND a.responsibility_id=item.responsibility_id)
    OR EXISTS(SELECT 1 FROM public.owner_invoice_lines l WHERE l.organization_id=org AND l.reversal_of_id=item.line_id) THEN
    RAISE EXCEPTION 'expense_timing_changed' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods b WHERE b.organization_id=org AND b.property_id=prop
      AND b.owner_person_id=p_owner_person_id AND b.status='closed' AND b.month_start>=target_month)
    OR EXISTS (SELECT 1 FROM public.owner_close_series c WHERE c.organization_id=org AND c.property_id=prop
      AND c.owner_person_id=p_owner_person_id AND c.current_closed_revision_id IS NOT NULL AND c.month_start>=target_month) THEN
    RAISE EXCEPTION 'expense_timing_closed' USING ERRCODE='23514';
  END IF;
  IF p_new_date<item.paid_date THEN RAISE EXCEPTION 'expense_timing_invalid' USING ERRCODE='22023'; END IF;
  FOR day_paid IN SELECT DISTINCT d FROM unnest(ARRAY[item.paid_date,p_original_date,p_new_date]) d WHERE d IS NOT NULL LOOP
    IF (SELECT count(*)<>1 OR count(*) FILTER (WHERE owner_person_id=p_owner_person_id)<>1
        FROM app_private.validate_owner_roster_on_date(org,prop,day_paid)) THEN
      RAISE EXCEPTION 'expense_timing_owner_changed' USING ERRCODE='23514';
    END IF;
  END LOOP;
  SELECT coalesce(sum(a.amount),0) INTO held FROM public.owner_charge_cash_allocations a
    WHERE a.organization_id=org AND a.owner_invoice_line_id=item.line_id;
  due:=app_private.owner_invoice_line_outstanding(org,item.line_id);
  IF held IS DISTINCT FROM item.held_cash_amount OR held<p_amount
    OR due IS DISTINCT FROM item.ips_advance_amount OR (held+due) IS DISTINCT FROM item.line_total THEN
    RAISE EXCEPTION 'expense_timing_changed' USING ERRCODE='23514';
  END IF;
  IF p_new_date IS NOT NULL THEN
    balance:=public.get_owner_available_withdrawal(org,prop,p_owner_person_id,'USD',p_new_date);
    IF coalesce((balance->>'authoritative_held_cash')::numeric-(balance->>'committed_reserved')::numeric,0)<p_amount THEN
      RAISE EXCEPTION 'insufficient_authoritative_held_cash' USING ERRCODE='23514';
    END IF;
  END IF;

  -- Assign the expense itself only if it has never reached the ledger.
  IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets a WHERE a.organization_id=org
      AND a.source_type='owner_paid_cost' AND a.source_line_id=item.responsibility_id) THEN
    PERFORM public.allocate_owner_event(org,'owner_paid_cost',item.responsibility_id,'expense-cost:'||claim.request_id);
  END IF;
  IF (SELECT count(*)<>1 OR count(*) FILTER (WHERE o.owner_person_id=p_owner_person_id
        AND o.allocated_gross_signed_amount=item.line_total AND a.property_id=prop AND a.currency='USD')<>1
      FROM public.owner_event_allocation_sets a
      JOIN public.owner_event_owner_allocations o ON o.organization_id=a.organization_id AND o.allocation_set_id=a.id
      WHERE a.organization_id=org AND a.source_type='owner_paid_cost' AND a.source_line_id=item.responsibility_id) THEN
    RAISE EXCEPTION 'expense_timing_owner_changed' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
    allocation_date,amount,created_by,reversal_of_id)
    VALUES(org,prop,item.line_id,p_original_date,-p_amount,actor,p_allocation_id) RETURNING id INTO reversal;
  PERFORM public.allocate_owner_event(org,'owner_invoice_payment',p_allocation_id,'expense-original:'||claim.request_id);
  PERFORM public.allocate_owner_event(org,'reversal',reversal,'expense-reverse:'||claim.request_id);
  IF p_new_date IS NOT NULL THEN
    INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
      allocation_date,amount,created_by)
      VALUES(org,prop,item.line_id,p_new_date,p_amount,actor) RETURNING id INTO replacement;
    PERFORM public.allocate_owner_event(org,'owner_invoice_payment',replacement,'expense-redate:'||claim.request_id);
    -- Leave later posted deductions and reserved payouts funded too.
    IF EXISTS (WITH flows AS (
      SELECT effective_date d,signed_amount amount FROM public.owner_opening_balance_entries
        WHERE organization_id=org AND property_id=prop AND owner_person_id=p_owner_person_id
          AND currency='USD' AND component='ips_held_owner_cash'
      UNION ALL
      SELECT event_date,signed_amount FROM public.owner_component_movements
        WHERE organization_id=org AND property_id=prop AND owner_person_id=p_owner_person_id
          AND currency='USD' AND component='ips_held_owner_cash'
      UNION ALL
      SELECT w.withdrawal_date,-w.amount FROM public.property_withdrawals w
        WHERE w.organization_id=org AND w.property_id=prop AND w.owner_person_id=p_owner_person_id
          AND w.currency='USD' AND w.reversal_of_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets a WHERE a.organization_id=org
            AND a.source_type='owner_distribution' AND a.source_line_id=w.id)
    ), running AS (SELECT d,sum(sum(amount)) OVER (ORDER BY d) balance FROM flows GROUP BY d)
      SELECT 1 FROM running WHERE d>=p_new_date AND running.balance<0) THEN
      RAISE EXCEPTION 'insufficient_authoritative_held_cash' USING ERRCODE='23514';
    END IF;
  ELSE
    held:=held-p_amount;
    due:=due+p_amount;
    UPDATE public.ips_expense_responsibilities SET held_cash_amount=held,ips_advance_amount=due,updated_by=actor
      WHERE organization_id=org AND id=item.responsibility_id;
  END IF;

  SELECT count(*),coalesce(sum(m.signed_amount) FILTER(WHERE m.component='ips_held_owner_cash'),0),
    coalesce(sum(m.signed_amount) FILTER(WHERE m.component='owner_due_to_ips'),0)
  INTO move_count,posted_cash,settled
  FROM public.owner_event_allocation_sets a
  JOIN public.owner_event_owner_allocations o ON o.organization_id=a.organization_id AND o.allocation_set_id=a.id
  JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
  WHERE a.organization_id=org AND a.source_line_id IN (p_allocation_id,reversal,replacement);
  IF move_count<>(CASE WHEN replacement IS NULL THEN 0 ELSE 2 END)
    OR posted_cash<>(CASE WHEN replacement IS NULL THEN 0 ELSE -p_amount END)
    OR settled<>posted_cash OR app_private.owner_invoice_line_outstanding(org,item.line_id) IS DISTINCT FROM due THEN
    RAISE EXCEPTION 'expense_timing_mismatch' USING ERRCODE='23514';
  END IF;
  answer:=jsonb_build_object('allocationId',p_allocation_id,'reversalId',reversal,'replacementId',replacement,
    'date',p_new_date,'amount',p_amount,'expenseId',item.expense_id,'ownerId',p_owner_person_id);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
    VALUES(org,actor,'expense_submission',item.submission_id,'corrected_owner_deduction',payload,
      answer||jsonb_build_object('reason',reason,'vendorPaidDate',item.paid_date));
  PERFORM app_private.complete_financial_idempotency(claim.request_id,org,actor,answer);
  RETURN answer;
END;
$$;
ALTER FUNCTION public.correct_pending_expense_deduction_date(uuid,uuid,uuid,uuid,date,numeric,date,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.correct_pending_expense_deduction_date(uuid,uuid,uuid,uuid,date,numeric,date,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.correct_pending_expense_deduction_date(uuid,uuid,uuid,uuid,date,numeric,date,text,text) TO authenticated;

COMMIT;
