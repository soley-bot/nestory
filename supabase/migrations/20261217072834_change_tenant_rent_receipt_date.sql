BEGIN;

-- Only a replacement made inside the pending atomic command may skip the
-- ordinary fee sweep. Clients cannot mint private idempotency claims, and a
-- failed command rolls its claim back. Keep the financial-reset row guard.
DO $patch$
DECLARE definition text; anchor text:='  PERFORM app_private.apply_available_owner_cash(';
BEGIN
  definition:=replace(pg_get_functiondef('app_private.apply_owner_cash_after_tenant_payment()'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex')<>'d5f6253dd735b792441eb284a66a64f2e14b11973e5ca3999353860400fc8ffb'
    OR cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'Unexpected receipt cash trigger predecessor'; END IF;
  EXECUTE replace(definition,anchor,$skip$
  IF EXISTS(SELECT 1 FROM app_private.financial_idempotency_requests r
    JOIN app_private.financial_idempotency_requests child ON child.organization_id=r.organization_id
      AND child.operation='record_tenant_invoice_payment' AND child.status='pending'
      AND child.actor_id=r.actor_id AND child.idempotency_key='rent-date-'||r.id::text||':replace'
    WHERE r.organization_id=NEW.organization_id AND r.operation='change_tenant_rent_receipt_date'
      AND r.status='pending' AND r.actor_id=auth.uid()
      AND r.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid) THEN
    RETURN NEW;
  END IF;
$skip$||anchor);
END;
$patch$;

-- Date-only replacement. The existing receipt, allocations, owner movements
-- and audit trail remain immutable. Every leg succeeds or rolls back together.
CREATE FUNCTION public.change_tenant_rent_receipt_date(
  p_organization_id uuid,p_invoice_id uuid,p_payment_id uuid,
  p_original_date date,p_corrected_date date,p_idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  invoice public.tenant_invoices%ROWTYPE;
  payment public.tenant_invoice_payments%ROWTYPE;
  flag public.finance_entry_flags%ROWTYPE;
  claim record; allocation record; owner_id uuid; day date;
  payload jsonb; replay jsonb; allocation_payload jsonb; old_shares jsonb; new_shares jsonb;
  account_id uuid; replacement uuid; reversal uuid; replacement_allocation uuid;
  branch_id uuid; child_key text; old_total numeric; old_count integer;
  assigned_ids uuid[]; fees_before jsonb; fees_after jsonb; old_roster jsonb; new_roster jsonb;
BEGIN
  IF actor IS NULL OR p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    RAISE EXCEPTION 'tenant_rent_date_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_invoice_id IS NULL OR p_payment_id IS NULL OR p_original_date IS NULL OR p_corrected_date IS NULL
    OR NOT isfinite(p_original_date) OR NOT isfinite(p_corrected_date)
    OR p_original_date=p_corrected_date
    OR p_original_date>app_private.rent_business_date(p_organization_id)
    OR p_corrected_date>app_private.rent_business_date(p_organization_id)
    OR length(btrim(coalesce(p_idempotency_key,''))) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'tenant_rent_date_inputs_invalid' USING ERRCODE='22023';
  END IF;
  SELECT * INTO invoice FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id AND i.id=p_invoice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant_rent_date_forbidden' USING ERRCODE='42501'; END IF;
  PERFORM app_private.assert_property_permission(p_organization_id,invoice.property_id,'finance.correct_records');
  PERFORM app_private.assert_property_permission(p_organization_id,invoice.property_id,'finance.record_payments');
  payload:=jsonb_build_object('invoiceId',p_invoice_id,'paymentId',p_payment_id,
    'originalDate',p_original_date,'correctedDate',p_corrected_date);
  replay:=app_private.get_financial_idempotency_replay(p_organization_id,'change_tenant_rent_receipt_date',
    p_idempotency_key,actor,payload);
  IF replay IS NOT NULL THEN RETURN (replay->>'replacementPaymentId')::uuid; END IF;

  -- Match the financial command lock order: periods, owner lifecycle, cash,
  -- command identity, then invoice/source rows. Lock both periods in date order.
  SELECT p.branch_id INTO branch_id FROM public.properties p WHERE p.organization_id=p_organization_id AND p.id=invoice.property_id;
  FOR day IN SELECT DISTINCT date_trunc('month',d)::date FROM unnest(ARRAY[p_original_date,p_corrected_date]) d ORDER BY 1 LOOP
    PERFORM app_private.lock_financial_month_scope(p_organization_id,branch_id,day);
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,invoice.property_id,invoice.currency,day);
  END LOOP;
  FOR owner_id IN SELECT person_id FROM public.property_owners WHERE organization_id=p_organization_id AND property_id=invoice.property_id
    UNION SELECT owner_person_id FROM public.owner_component_movements WHERE organization_id=p_organization_id AND property_id=invoice.property_id
    ORDER BY 1 LOOP
    PERFORM app_private.lock_owner_balance_lifecycle(p_organization_id,invoice.property_id,owner_id,invoice.currency);
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||invoice.property_id::text||':owner-cash',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','tenant_invoice_payment_v1',p_organization_id,p_invoice_id),0));
  SELECT * INTO claim FROM app_private.claim_financial_idempotency(p_organization_id,'change_tenant_rent_receipt_date',p_idempotency_key,actor,payload);
  IF claim.is_replay THEN RETURN (claim.result_ids->>'replacementPaymentId')::uuid; END IF;
  SELECT * INTO invoice FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id AND i.id=p_invoice_id FOR UPDATE;
  SELECT * INTO payment FROM public.tenant_invoice_payments p WHERE p.organization_id=p_organization_id AND p.id=p_payment_id FOR UPDATE;
  IF NOT FOUND OR payment.invoice_id<>p_invoice_id OR payment.received_date<>p_original_date
    OR payment.reversal_of_id IS NOT NULL OR payment.amount<=0 OR payment.currency<>'USD'
    OR invoice.currency<>'USD' OR invoice.collection_route<>'through_ips' OR invoice.lifecycle<>'issued'
    OR EXISTS(SELECT 1 FROM public.tenant_invoice_payments r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=p_payment_id) THEN
    RAISE EXCEPTION 'tenant_rent_date_source_changed' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.property_owners WHERE organization_id=p_organization_id AND property_id=invoice.property_id ORDER BY id FOR SHARE;
  PERFORM 1 FROM public.tenant_invoice_payment_allocations WHERE organization_id=p_organization_id AND payment_id=p_payment_id ORDER BY id FOR UPDATE;
  SELECT count(*),sum(a.amount),jsonb_agg(jsonb_build_object('lineId',a.invoice_line_id,'amount',a.amount) ORDER BY a.allocation_order,a.id)
    INTO old_count,old_total,allocation_payload FROM public.tenant_invoice_payment_allocations a
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id;
  IF old_count=0 OR old_total IS DISTINCT FROM payment.amount OR EXISTS(
    SELECT 1 FROM public.tenant_invoice_payment_allocations a LEFT JOIN public.tenant_invoice_lines l
      ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id
      AND (a.invoice_id<>p_invoice_id OR a.reversal_of_allocation_id IS NOT NULL OR a.signed_amount IS DISTINCT FROM a.amount
        OR l.id IS NULL OR l.invoice_id<>p_invoice_id)) THEN
    RAISE EXCEPTION 'tenant_rent_date_source_changed' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.tenant_invoice_payment_allocations a JOIN public.tenant_invoice_lines l
    ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id AND l.line_type<>'rent') THEN
    RAISE EXCEPTION 'tenant_rent_date_unsupported' USING ERRCODE='23514';
  END IF;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.property_owner_id) INTO old_roster
    FROM app_private.validate_owner_roster_on_date(p_organization_id,invoice.property_id,p_original_date) r;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.property_owner_id) INTO new_roster
    FROM app_private.validate_owner_roster_on_date(p_organization_id,invoice.property_id,p_corrected_date) r;
  IF old_roster IS DISTINCT FROM new_roster THEN
    RAISE EXCEPTION 'tenant_rent_date_owner_roster_changed' USING ERRCODE='23514';
  END IF;
  child_key:='rent-date-'||claim.request_id::text;
  SELECT coalesce(array_agg(a.id),'{}'::uuid[]) INTO assigned_ids
    FROM public.tenant_invoice_payment_allocations a JOIN public.owner_event_allocation_sets s
      ON s.organization_id=a.organization_id AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id;
  FOR allocation IN SELECT a.* FROM public.tenant_invoice_payment_allocations a
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id ORDER BY a.allocation_order,a.id LOOP
    IF NOT allocation.id=ANY(assigned_ids) THEN
      PERFORM public.allocate_owner_event(p_organization_id,'tenant_rent_receipt',allocation.id,child_key||':original:'||allocation.allocation_order);
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
      AND s.source_type='tenant_rent_receipt' AND s.source_line_id=allocation.id AND s.event_date=p_original_date
      AND s.property_id=invoice.property_id AND s.currency=payment.currency AND s.gross_signed_amount=allocation.amount
      AND s.allocation_basis='effective_roster' AND s.reversal_of_allocation_set_id IS NULL) THEN
      RAISE EXCEPTION 'tenant_rent_date_owner_assignment_required' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
    AND p.property_id=invoice.property_id AND p.currency=payment.currency
    AND p.month_start>=date_trunc('month',least(p_original_date,p_corrected_date))::date
    AND (p.status='closed' OR p.closed_revision_id IS NOT NULL)) OR EXISTS(
    SELECT 1 FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
    AND s.property_id=invoice.property_id AND s.currency=payment.currency
    AND s.month_start>=date_trunc('month',least(p_original_date,p_corrected_date))::date
    AND s.current_closed_revision_id IS NOT NULL AND s.state IN ('closed','stale')) THEN
    RAISE EXCEPTION 'tenant_rent_date_owner_period_closed' USING ERRCODE='23514';
  END IF;
  -- Lock the source cash before testing consumers; no fee sweep or reassignment.
  PERFORM 1 FROM public.owner_component_movements m JOIN public.owner_event_owner_allocations o
    ON o.organization_id=m.organization_id AND o.id=m.owner_event_owner_allocation_id
    JOIN public.owner_event_allocation_sets s ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
    JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=s.organization_id AND a.id=s.source_line_id
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id AND s.source_type='tenant_rent_receipt'
    ORDER BY m.id FOR UPDATE OF m;
  IF EXISTS(SELECT 1 FROM public.owner_cash_source_consumptions c JOIN public.owner_component_movements m
    ON m.organization_id=c.organization_id AND m.id=c.source_movement_id
    JOIN public.owner_event_owner_allocations o ON o.organization_id=m.organization_id AND o.id=m.owner_event_owner_allocation_id
    JOIN public.owner_event_allocation_sets s ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
    JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=s.organization_id AND a.id=s.source_line_id
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id AND s.source_type='tenant_rent_receipt'
      AND NOT EXISTS(SELECT 1 FROM public.owner_component_movements reversed
        WHERE reversed.organization_id=c.organization_id AND reversed.reversal_of_movement_id=c.consumer_movement_id)) THEN
    RAISE EXCEPTION 'tenant_rent_date_dependent_cash' USING ERRCODE='23514';
  END IF;
  -- An unassigned legacy deduction has no source-consumption proof. Do not
  -- move this receipt past it and silently leave its earlier funding uncovered.
  -- Earlier history and deductions on the corrected date are unaffected.
  IF p_corrected_date>p_original_date AND (EXISTS(
    SELECT 1 FROM public.owner_charge_cash_allocations c
    JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
    JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id
    WHERE c.organization_id=p_organization_id AND c.property_id=invoice.property_id AND i.currency=payment.currency
      AND i.owner_person_id IN (SELECT (r->>'owner_person_id')::uuid FROM jsonb_array_elements(old_roster) r)
      AND c.amount>0 AND c.reversal_of_id IS NULL
      AND c.allocation_date>=p_original_date AND c.allocation_date<p_corrected_date
      AND NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations reversed
        WHERE reversed.organization_id=c.organization_id AND reversed.reversal_of_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=c.organization_id
        AND s.source_type='owner_invoice_payment' AND s.source_line_id=c.id)
  ) OR EXISTS(
    SELECT 1 FROM public.property_withdrawals w WHERE w.organization_id=p_organization_id AND w.property_id=invoice.property_id
      AND w.currency=payment.currency AND w.amount>0 AND w.reversal_of_id IS NULL
      AND (w.owner_person_id IS NULL OR w.owner_person_id IN (SELECT (r->>'owner_person_id')::uuid FROM jsonb_array_elements(old_roster) r))
      AND w.withdrawal_date>=p_original_date AND w.withdrawal_date<p_corrected_date
      AND NOT EXISTS(SELECT 1 FROM public.property_withdrawals reversed WHERE reversed.organization_id=w.organization_id AND reversed.reversal_of_id=w.id)
      AND NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=w.organization_id
        AND s.source_type='owner_distribution' AND s.source_line_id=w.id)
  )) THEN
    RAISE EXCEPTION 'tenant_rent_date_intervening_deduction' USING ERRCODE='23514';
  END IF;
  IF (SELECT count(DISTINCT l.account_id) FROM public.finance_account_source_links l
    WHERE l.organization_id=p_organization_id AND l.source_id=payment.reconciliation_source_id)<>1 THEN
    RAISE EXCEPTION 'tenant_rent_date_account_review' USING ERRCODE='23514';
  END IF;
  SELECT l.account_id INTO account_id FROM public.finance_account_source_links l
    WHERE l.organization_id=p_organization_id AND l.source_id=payment.reconciliation_source_id LIMIT 1;
  SELECT * INTO flag FROM public.finance_entry_flags f WHERE f.organization_id=p_organization_id
    AND f.source_type='tenant_invoice_payment' AND f.source_id=p_payment_id AND f.status='open' FOR UPDATE;
  SELECT jsonb_build_object('fees',(SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.id),'[]')
    FROM public.management_fee_occurrences f WHERE f.organization_id=p_organization_id AND f.property_id=invoice.property_id),
    'cash',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]') FROM public.owner_charge_cash_allocations c
    WHERE c.organization_id=p_organization_id AND c.property_id=invoice.property_id)) INTO fees_before;
  reversal:=public.reverse_tenant_invoice_payment(p_organization_id,p_payment_id,p_original_date,
    'Receipt date corrected from '||p_original_date::text||' to '||p_corrected_date::text,child_key||':reverse');
  replacement:=public.record_tenant_invoice_payment_with_account(p_organization_id,p_invoice_id,payment.amount,
    p_corrected_date,account_id,payment.reference,allocation_payload,child_key||':replace');
  -- The account resolver must preserve the precise original reconciliation source.
  IF NOT EXISTS(SELECT 1 FROM public.tenant_invoice_payments p WHERE p.organization_id=p_organization_id AND p.id=replacement
    AND p.amount=payment.amount AND p.reconciliation_source_id=payment.reconciliation_source_id
    AND p.reference IS NOT DISTINCT FROM payment.reference) THEN
    RAISE EXCEPTION 'tenant_rent_date_account_review' USING ERRCODE='23514';
  END IF;
  FOR allocation IN SELECT a.* FROM public.tenant_invoice_payment_allocations a
    WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id ORDER BY a.allocation_order,a.id LOOP
    SELECT a.id INTO STRICT replacement_allocation FROM public.tenant_invoice_payment_allocations a
      WHERE a.organization_id=p_organization_id AND a.payment_id=replacement AND a.invoice_line_id=allocation.invoice_line_id
      AND a.amount=allocation.amount AND a.reversal_of_allocation_id IS NULL;
    IF NOT allocation.id=ANY(assigned_ids) THEN CONTINUE; END IF;
    PERFORM public.allocate_owner_event(p_organization_id,'tenant_rent_receipt',replacement_allocation,child_key||':owner:'||allocation.allocation_order);
    SELECT jsonb_agg(to_jsonb(o)-ARRAY['id','allocation_set_id','created_at','created_by'] ORDER BY o.allocation_order)
      INTO old_shares FROM public.owner_event_owner_allocations o JOIN public.owner_event_allocation_sets s
      ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
      WHERE s.organization_id=p_organization_id AND s.source_type='tenant_rent_receipt' AND s.source_line_id=allocation.id;
    SELECT jsonb_agg(to_jsonb(o)-ARRAY['id','allocation_set_id','created_at','created_by'] ORDER BY o.allocation_order)
      INTO new_shares FROM public.owner_event_owner_allocations o JOIN public.owner_event_allocation_sets s
      ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
      WHERE s.organization_id=p_organization_id AND s.source_type='tenant_rent_receipt' AND s.source_line_id=replacement_allocation;
    IF old_shares IS NULL OR old_shares IS DISTINCT FROM new_shares THEN
      RAISE EXCEPTION 'tenant_rent_date_owner_roster_changed' USING ERRCODE='23514';
    END IF;
  END LOOP;
  SELECT jsonb_build_object('fees',(SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.id),'[]')
    FROM public.management_fee_occurrences f WHERE f.organization_id=p_organization_id AND f.property_id=invoice.property_id),
    'cash',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]') FROM public.owner_charge_cash_allocations c
    WHERE c.organization_id=p_organization_id AND c.property_id=invoice.property_id)) INTO fees_after;
  IF fees_before IS DISTINCT FROM fees_after THEN
    RAISE EXCEPTION 'tenant_rent_date_fee_changed' USING ERRCODE='23514';
  END IF;
  IF flag.id IS NOT NULL THEN
    -- The supplied date resolves day uncertainty; preserve any other open question.
    IF flag.note IS NOT NULL THEN
      PERFORM public.flag_finance_entry_not_clear(p_organization_id,'tenant_invoice_payment',replacement,false,flag.note);
    END IF;
    UPDATE public.finance_entry_flags SET status='cleared',cleared_at=now(),cleared_by=actor
      WHERE id=flag.id AND organization_id=p_organization_id AND status='open';
  END IF;
  PERFORM app_private.complete_financial_idempotency(claim.request_id,p_organization_id,actor,
    jsonb_build_object('replacementPaymentId',replacement,'reversalPaymentId',reversal));
  RETURN replacement;
END;
$$;
ALTER FUNCTION public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text) TO authenticated;
COMMIT;
