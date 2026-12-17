BEGIN;

-- Replacing an existing receipt must never run the cash sweep for a new receipt.
-- Extend the narrowly scoped exception from 20261217072834. Both the outer and
-- child claims are private, transaction-local pending records for the same actor.
DO $patch$
DECLARE
  definition text := replace(pg_get_functiondef('app_private.apply_owner_cash_after_tenant_payment()'::regprocedure),chr(13),'');
  anchor text := '  PERFORM app_private.apply_available_owner_cash(';
BEGIN
  IF cardinality(string_to_array(definition,anchor)) <> 2 OR
     position('change_tenant_rent_receipt_date' in definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected receipt cash trigger predecessor';
  END IF;
  EXECUTE replace(definition,anchor,$skip$
  IF EXISTS (
    SELECT 1 FROM app_private.financial_idempotency_requests parent
    JOIN app_private.financial_idempotency_requests child
      ON child.organization_id=parent.organization_id AND child.actor_id=parent.actor_id
      AND child.operation='record_tenant_invoice_payment' AND child.status='pending'
      AND child.idempotency_key='payment-fix-'||parent.id::text||':replace'
    WHERE parent.organization_id=NEW.organization_id AND parent.actor_id=auth.uid()
      AND parent.operation='correct_rent_payment' AND parent.status='pending'
  ) THEN
    RETURN NEW;
  END IF;
$skip$||anchor);
END;
$patch$;

-- Read the original and replacement splits through the same projection.
-- Direct confirmations are owner activity only. IPS rent is held owner cash.
CREATE FUNCTION app_private.rent_payment_lines(p_org uuid,p_route text,p_id uuid)
RETURNS TABLE (line_id uuid,allocation_id uuid,line_amount numeric,position_no integer,
               invoice_id uuid,is_rent boolean,valid boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.invoice_line_id,a.id,a.amount,a.allocation_order,a.invoice_id,l.line_type='rent',
         l.invoice_id=a.invoice_id AND a.amount=a.signed_amount AND a.reversal_of_allocation_id IS NULL
  FROM public.tenant_invoice_payment_allocations a
  LEFT JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
  WHERE p_route='through_ips' AND a.organization_id=p_org AND a.payment_id=p_id
  UNION ALL
  SELECT a.invoice_line_id,a.id,a.amount,a.allocation_order,a.invoice_id,l.line_type='rent',
         l.invoice_id=a.invoice_id AND a.amount=a.signed_amount AND a.reversal_of_allocation_id IS NULL
  FROM public.owner_collection_confirmation_allocations a
  LEFT JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
  WHERE p_route='direct_to_owner' AND a.organization_id=p_org AND a.confirmation_id=p_id
$$;
REVOKE ALL ON FUNCTION app_private.rent_payment_lines(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the two checked entry points below can call this worker. There is no
-- catch-and-continue after any write, including restoring the owner's share.
CREATE FUNCTION app_private.change_rent_payment(
  p_organization_id uuid, p_route text, p_invoice_id uuid, p_payment_id uuid,
  p_original_date date, p_original_amount numeric, p_original_reference text,
  p_corrected_date date, p_amount numeric, p_reference text, p_idempotency_key text,
  p_remove boolean, p_reason text
) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  ips boolean := p_route='through_ips';
  operation_name text := CASE WHEN p_remove THEN 'reverse_rent_payment' ELSE 'correct_rent_payment' END;
  source_kind text := CASE WHEN ips THEN 'tenant_rent_receipt' ELSE 'owner_direct_rent_receipt' END;
  bill public.tenant_invoices%ROWTYPE;
  source_payment record;
  original_line record;
  flag public.finance_entry_flags%ROWTYPE;
  target_invoice uuid;
  target_branch uuid;
  owner_id uuid;
  lock_day date;
  payload jsonb;
  replay jsonb;
  claim record;
  child_key text;
  old_roster jsonb;
  new_roster jsonb;
  old_split jsonb := '[]'::jsonb;
  new_split jsonb;
  assigned_lines uuid[] := '{}';
  old_owners jsonb;
  new_owners jsonb;
  new_line uuid;
  account_id uuid;
  left_to_apply numeric := p_amount;
  extra numeric := greatest(p_amount-p_original_amount,0);
  increase numeric;
  line_value numeric;
  reason text := btrim(p_reason);
  replacement uuid;
  reversal uuid;
  result_id uuid;
  has_owner_lines boolean;
  fee_count bigint;
  deduction_count bigint;
BEGIN
  IF actor IS NULL OR p_organization_id IS NULL THEN
    RAISE EXCEPTION 'payment_correction_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_route IS NULL OR p_route NOT IN ('through_ips','direct_to_owner') OR p_payment_id IS NULL
    OR p_original_date IS NULL OR NOT isfinite(p_original_date)
    OR p_original_date>app_private.rent_business_date(p_organization_id)
    OR length(btrim(coalesce(p_idempotency_key,''))) NOT BETWEEN 8 AND 120
    OR (p_remove AND length(coalesce(reason,'')) NOT BETWEEN 8 AND 500)
    OR (NOT p_remove AND (p_invoice_id IS NULL OR p_corrected_date IS NULL OR NOT isfinite(p_corrected_date)
      OR p_corrected_date>app_private.rent_business_date(p_organization_id)
      OR p_amount IS NULL OR p_amount<=0 OR p_amount>=1000000000000 OR round(p_amount,2)<>p_amount
      OR p_original_amount IS NULL OR length(coalesce(p_reference,''))>160
      OR (p_original_date=p_corrected_date AND p_amount=p_original_amount
          AND btrim(coalesce(p_reference,''))=btrim(coalesce(p_original_reference,''))))) THEN
    RAISE EXCEPTION 'payment_correction_inputs_invalid' USING ERRCODE='22023';
  END IF;

  IF ips THEN
    SELECT invoice_id INTO target_invoice FROM public.tenant_invoice_payments
      WHERE organization_id=p_organization_id AND id=p_payment_id;
  ELSE
    SELECT invoice_id INTO target_invoice FROM public.owner_collection_confirmations
      WHERE organization_id=p_organization_id AND id=p_payment_id;
  END IF;
  SELECT i.* INTO bill FROM public.tenant_invoices i
    WHERE i.organization_id=p_organization_id AND i.id=target_invoice;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_correction_forbidden' USING ERRCODE='42501'; END IF;
  PERFORM app_private.assert_property_permission(p_organization_id,bill.property_id,'finance.correct_records');
  IF NOT p_remove THEN
    PERFORM app_private.assert_property_permission(p_organization_id,bill.property_id,'finance.record_payments');
    IF p_invoice_id<>target_invoice THEN
      RAISE EXCEPTION 'payment_correction_source_changed' USING ERRCODE='23514';
    END IF;
  END IF;

  payload:=jsonb_build_object('route',p_route,'invoice',target_invoice,'payment',p_payment_id,
    'wasDate',p_original_date,'wasAmount',p_original_amount,'wasReference',p_original_reference,
    'date',p_corrected_date,'amount',p_amount,'reference',p_reference,'reason',reason);
  replay:=app_private.get_financial_idempotency_replay(p_organization_id,operation_name,p_idempotency_key,actor,payload);
  IF replay IS NOT NULL THEN RETURN (replay->>'resultId')::uuid; END IF;

  -- Lock months in date order before owners, owner cash, the invoice and the
  -- command identity. A second click with another key must still see the reversal.
  SELECT p.branch_id INTO target_branch FROM public.properties p
    WHERE p.organization_id=p_organization_id AND p.id=bill.property_id;
  FOR lock_day IN SELECT DISTINCT date_trunc('month',d)::date
    FROM unnest(ARRAY[p_original_date,p_corrected_date]) d ORDER BY 1 LOOP
    PERFORM app_private.lock_financial_month_scope(p_organization_id,target_branch,lock_day);
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,bill.property_id,bill.currency,lock_day);
  END LOOP;
  FOR owner_id IN SELECT person_id FROM public.property_owners WHERE organization_id=p_organization_id AND property_id=bill.property_id
    UNION SELECT owner_person_id FROM public.owner_component_movements WHERE organization_id=p_organization_id AND property_id=bill.property_id
    ORDER BY 1 LOOP
    PERFORM app_private.lock_owner_balance_lifecycle(p_organization_id,bill.property_id,owner_id,bill.currency);
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||bill.property_id::text||':owner-cash',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':',
    CASE WHEN ips THEN 'tenant_invoice_payment_v1' ELSE 'owner_collection_v1' END,p_organization_id,target_invoice),0));
  SELECT * INTO claim FROM app_private.claim_financial_idempotency(
    p_organization_id,operation_name,p_idempotency_key,actor,payload);
  IF claim.is_replay THEN RETURN (claim.result_ids->>'resultId')::uuid; END IF;
  child_key:='payment-fix-'||claim.request_id::text;

  PERFORM 1 FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id AND i.id=target_invoice
    AND i.lifecycle='issued' AND i.collection_route::text=p_route AND i.currency=bill.currency
    AND i.property_id=bill.property_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_correction_source_changed' USING ERRCODE='23514'; END IF;
  IF ips THEN
    SELECT p.id,p.received_date AS paid_on,p.amount,p.reference,p.reconciliation_source_id AS source_id,
      NULL::uuid AS direct_owner INTO source_payment
      FROM public.tenant_invoice_payments p WHERE p.organization_id=p_organization_id AND p.id=p_payment_id
      AND p.invoice_id=target_invoice AND p.currency=bill.currency AND p.reversal_of_id IS NULL
      AND NOT EXISTS(SELECT FROM public.tenant_invoice_payments r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=p.id)
      FOR UPDATE OF p;
    PERFORM 1 FROM public.tenant_invoice_payment_allocations WHERE organization_id=p_organization_id
      AND payment_id=p_payment_id ORDER BY id FOR UPDATE;
  ELSE
    SELECT c.id,c.confirmed_date AS paid_on,c.amount,c.reference,NULL::uuid AS source_id,
      c.owner_person_id AS direct_owner INTO source_payment
      FROM public.owner_collection_confirmations c WHERE c.organization_id=p_organization_id AND c.id=p_payment_id
      AND c.invoice_id=target_invoice AND c.currency=bill.currency AND c.reversal_of_id IS NULL
      AND NOT EXISTS(SELECT FROM public.owner_collection_confirmations r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=c.id)
      FOR UPDATE OF c;
    PERFORM 1 FROM public.owner_collection_confirmation_allocations WHERE organization_id=p_organization_id
      AND confirmation_id=p_payment_id ORDER BY id FOR UPDATE;
  END IF;
  IF source_payment.id IS NULL OR source_payment.paid_on IS DISTINCT FROM p_original_date
    OR source_payment.amount<=0 OR (NOT p_remove AND (source_payment.amount IS DISTINCT FROM p_original_amount
      OR btrim(coalesce(source_payment.reference,''))<>btrim(coalesce(p_original_reference,'')))) THEN
    RAISE EXCEPTION 'payment_correction_source_changed' USING ERRCODE='23514';
  END IF;

  SELECT bool_or(NOT ips OR a.is_rent) INTO has_owner_lines
    FROM app_private.rent_payment_lines(p_organization_id,p_route,p_payment_id) a
    HAVING count(*)>0 AND sum(a.line_amount)=source_payment.amount AND count(*)=count(DISTINCT a.line_id)
      AND bool_and(a.valid IS TRUE AND a.invoice_id=target_invoice AND a.line_amount>0);
  IF has_owner_lines IS NULL THEN RAISE EXCEPTION 'payment_correction_source_changed' USING ERRCODE='23514'; END IF;
  IF ips AND p_corrected_date<>p_original_date AND EXISTS(
    SELECT FROM app_private.rent_payment_lines(p_organization_id,p_route,p_payment_id) WHERE NOT is_rent) THEN
    RAISE EXCEPTION 'tenant_rent_date_unsupported' USING ERRCODE='23514';
  END IF;

  IF has_owner_lines THEN
    PERFORM 1 FROM public.property_owners WHERE organization_id=p_organization_id
      AND property_id=bill.property_id ORDER BY id FOR SHARE;
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.property_owner_id) INTO old_roster
      FROM app_private.validate_owner_roster_on_date(p_organization_id,bill.property_id,p_original_date) r;
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.property_owner_id) INTO new_roster
      FROM app_private.validate_owner_roster_on_date(p_organization_id,bill.property_id,p_corrected_date) r;
    IF old_roster IS DISTINCT FROM new_roster THEN
      RAISE EXCEPTION 'tenant_rent_date_owner_roster_changed' USING ERRCODE='23514';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
    AND p.property_id=bill.property_id AND p.currency=bill.currency
    AND p.month_start>=date_trunc('month',least(p_original_date,p_corrected_date))::date
    AND (p.status='closed' OR p.closed_revision_id IS NOT NULL)) OR EXISTS(
    SELECT 1 FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
    AND s.property_id=bill.property_id AND s.currency=bill.currency
    AND s.month_start>=date_trunc('month',least(p_original_date,p_corrected_date))::date
    AND s.current_closed_revision_id IS NOT NULL AND s.state IN ('closed','stale')) THEN
    RAISE EXCEPTION 'tenant_rent_date_owner_period_closed' USING ERRCODE='23514';
  END IF;
  -- The checked reversal protects consumed owner cash. Also reject unassigned
  -- deductions without source-consumption evidence during a funding gap.
  -- A reduction (including removal) can leave a shortfall even after the new date.
  IF ips AND has_owner_lines AND (p_remove OR p_amount<p_original_amount OR p_corrected_date>p_original_date) AND (EXISTS(
    SELECT 1 FROM public.owner_charge_cash_allocations c
    JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
    JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id
    WHERE c.organization_id=p_organization_id AND c.property_id=bill.property_id AND i.currency=bill.currency
      AND i.owner_person_id IN (SELECT (r->>'owner_person_id')::uuid FROM jsonb_array_elements(old_roster) r)
      AND c.amount>0 AND c.reversal_of_id IS NULL
      AND c.allocation_date>=p_original_date AND (p_remove OR p_amount<p_original_amount OR c.allocation_date<p_corrected_date)
      AND NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations reversed
        WHERE reversed.organization_id=c.organization_id AND reversed.reversal_of_id=c.id)
      AND NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=c.organization_id
        AND s.source_type='owner_invoice_payment' AND s.source_line_id=c.id)
  ) OR EXISTS(
    SELECT 1 FROM public.property_withdrawals w WHERE w.organization_id=p_organization_id AND w.property_id=bill.property_id
      AND w.currency=bill.currency AND w.amount>0 AND w.reversal_of_id IS NULL
      AND (w.owner_person_id IS NULL OR w.owner_person_id IN (SELECT (r->>'owner_person_id')::uuid FROM jsonb_array_elements(old_roster) r))
      AND w.withdrawal_date>=p_original_date AND (p_remove OR p_amount<p_original_amount OR w.withdrawal_date<p_corrected_date)
      AND NOT EXISTS(SELECT 1 FROM public.property_withdrawals reversed WHERE reversed.organization_id=w.organization_id AND reversed.reversal_of_id=w.id)
      AND NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=w.organization_id
        AND s.source_type='owner_distribution' AND s.source_line_id=w.id)
  )) THEN
    IF p_remove OR p_amount<p_original_amount THEN
      RAISE EXCEPTION 'payment_correction_funding_review' USING ERRCODE='23514';
    END IF;
    RAISE EXCEPTION 'tenant_rent_date_intervening_deduction' USING ERRCODE='23514';
  END IF;

  IF ips THEN
    IF NOT p_remove THEN
      SELECT (array_agg(DISTINCT l.account_id))[1] INTO account_id FROM public.finance_account_source_links l
        WHERE l.organization_id=p_organization_id AND l.source_id=source_payment.source_id
        HAVING count(DISTINCT l.account_id)=1;
      IF account_id IS NULL THEN RAISE EXCEPTION 'tenant_rent_date_account_review' USING ERRCODE='23514'; END IF;
    END IF;
    SELECT * INTO flag FROM public.finance_entry_flags f WHERE f.organization_id=p_organization_id
      AND f.source_type='tenant_invoice_payment' AND f.source_id=p_payment_id AND f.status='open' FOR UPDATE;
  END IF;
  SELECT count(*) INTO fee_count FROM public.management_fee_occurrences
    WHERE organization_id=p_organization_id AND property_id=bill.property_id;
  SELECT count(*) INTO deduction_count FROM public.owner_charge_cash_allocations
    WHERE organization_id=p_organization_id AND property_id=bill.property_id;

  -- Post the old owner share only if needed to produce its matching reversal.
  -- Never propagate these temporary assignments to an unassigned replacement.
  FOR original_line IN SELECT * FROM app_private.rent_payment_lines(p_organization_id,p_route,p_payment_id)
    ORDER BY position_no,allocation_id LOOP
    IF NOT p_remove AND left_to_apply>0 THEN
      line_value:=least(left_to_apply,original_line.line_amount);
      -- Preserve the full prior split on an increase. Add only the difference
      -- to the same charges, in order, without silently paying another bill line.
      IF extra>0 THEN
        increase:=least(extra,coalesce(app_private.tenant_invoice_line_outstanding(
          p_organization_id,original_line.line_id),0));
        line_value:=line_value+increase;
        extra:=extra-increase;
      END IF;
      old_split:=old_split||jsonb_build_array(jsonb_build_object('lineId',original_line.line_id,'amount',line_value));
      left_to_apply:=left_to_apply-line_value;
    END IF;
    IF ips AND NOT original_line.is_rent THEN CONTINUE; END IF;
    IF EXISTS(SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
      AND s.source_type=source_kind AND s.source_line_id=original_line.allocation_id) THEN
      assigned_lines:=array_append(assigned_lines,original_line.line_id);
    ELSE
      PERFORM public.allocate_owner_event(p_organization_id,source_kind,original_line.allocation_id,
        child_key||':original:'||original_line.position_no);
    END IF;
    IF NOT EXISTS(SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
      AND s.source_type=source_kind AND s.source_line_id=original_line.allocation_id
      AND s.event_date=p_original_date AND s.property_id=bill.property_id AND s.currency=bill.currency
      AND s.gross_signed_amount=original_line.line_amount AND s.reversal_of_allocation_set_id IS NULL
      AND s.allocation_basis=CASE WHEN ips THEN 'effective_roster' ELSE 'explicit_owner' END) THEN
      RAISE EXCEPTION 'tenant_rent_date_owner_assignment_required' USING ERRCODE='23514';
    END IF;
  END LOOP;

  IF NOT p_remove THEN
    IF left_to_apply<>0 THEN
      RAISE EXCEPTION 'payment_correction_exceeds_paid_lines' USING ERRCODE='22023';
    END IF;
    reason:=concat_ws(', ','Payment corrected',
      CASE WHEN p_original_date<>p_corrected_date THEN 'date '||p_original_date||' to '||p_corrected_date END,
      CASE WHEN p_original_amount<>p_amount THEN 'amount '||p_original_amount||' to '||p_amount END,
      CASE WHEN btrim(coalesce(p_reference,''))<>btrim(coalesce(p_original_reference,'')) THEN 'reference changed' END);
  END IF;
  IF ips THEN
    reversal:=public.reverse_tenant_invoice_payment(p_organization_id,p_payment_id,p_original_date,reason,child_key||':reverse');
  ELSE
    reversal:=public.reverse_owner_collection_confirmation(p_organization_id,p_payment_id,p_original_date,reason,child_key||':reverse');
  END IF;
  IF reversal IS NULL OR reversal=p_payment_id THEN RAISE EXCEPTION 'payment_correction_source_changed' USING ERRCODE='23514'; END IF;

  IF NOT p_remove THEN
    -- The authoritative recorder checks the explicit split again after reversal.
    IF ips THEN
      replacement:=public.record_tenant_invoice_payment_with_account(p_organization_id,target_invoice,p_amount,
        p_corrected_date,account_id,nullif(btrim(p_reference),''),old_split,child_key||':replace');
      IF NOT EXISTS(SELECT FROM public.tenant_invoice_payments p WHERE p.organization_id=p_organization_id AND p.id=replacement
        AND p.invoice_id=target_invoice AND p.amount=p_amount AND p.received_date=p_corrected_date
        AND p.reconciliation_source_id=source_payment.source_id AND p.reversal_of_id IS NULL
        AND btrim(coalesce(p.reference,''))=btrim(coalesce(p_reference,''))) THEN
        RAISE EXCEPTION 'tenant_rent_date_account_review' USING ERRCODE='23514';
      END IF;
    ELSE
      replacement:=public.confirm_owner_collected_rent(p_organization_id,target_invoice,p_amount,p_corrected_date,
        nullif(btrim(p_reference),''),old_split,child_key||':replace');
      IF NOT EXISTS(SELECT FROM public.owner_collection_confirmations c WHERE c.organization_id=p_organization_id AND c.id=replacement
        AND c.invoice_id=target_invoice AND c.amount=p_amount AND c.confirmed_date=p_corrected_date
        AND c.owner_person_id=source_payment.direct_owner AND c.reversal_of_id IS NULL
        AND btrim(coalesce(c.reference,''))=btrim(coalesce(p_reference,''))) THEN
        RAISE EXCEPTION 'tenant_rent_date_owner_roster_changed' USING ERRCODE='23514';
      END IF;
    END IF;
    SELECT jsonb_object_agg(a.line_id,a.line_amount) INTO new_split
      FROM app_private.rent_payment_lines(p_organization_id,p_route,replacement) a
      HAVING sum(a.line_amount)=p_amount AND count(*)=count(DISTINCT a.line_id)
        AND bool_and(a.valid IS TRUE AND a.invoice_id=target_invoice AND a.line_amount>0);
    IF new_split IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(old_split) item
      WHERE (new_split->>(item->>'lineId'))::numeric IS DISTINCT FROM (item->>'amount')::numeric)
      OR (ips AND p_corrected_date<>p_original_date AND EXISTS(
        SELECT FROM app_private.rent_payment_lines(p_organization_id,p_route,replacement) WHERE NOT is_rent)) THEN
      RAISE EXCEPTION 'payment_correction_unsupported' USING ERRCODE='23514';
    END IF;

    FOR original_line IN SELECT * FROM app_private.rent_payment_lines(p_organization_id,p_route,p_payment_id)
      WHERE line_id=ANY(assigned_lines) AND new_split ? line_id::text ORDER BY position_no LOOP
      SELECT a.allocation_id INTO STRICT new_line FROM app_private.rent_payment_lines(p_organization_id,p_route,replacement) a
        WHERE a.line_id=original_line.line_id;
      PERFORM public.allocate_owner_event(p_organization_id,source_kind,new_line,child_key||':owner:'||original_line.position_no);
      SELECT jsonb_agg(jsonb_build_array(o.owner_person_id,o.property_owner_id,o.ownership_percent_snapshot,
        o.ownership_started_on_snapshot,o.ownership_ended_on_snapshot,o.ownership_roster_hash) ORDER BY o.owner_person_id)
        INTO old_owners FROM public.owner_event_owner_allocations o JOIN public.owner_event_allocation_sets s
        ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
        WHERE s.organization_id=p_organization_id AND s.source_type=source_kind AND s.source_line_id=original_line.allocation_id;
      SELECT jsonb_agg(jsonb_build_array(o.owner_person_id,o.property_owner_id,o.ownership_percent_snapshot,
        o.ownership_started_on_snapshot,o.ownership_ended_on_snapshot,o.ownership_roster_hash) ORDER BY o.owner_person_id)
        INTO new_owners FROM public.owner_event_owner_allocations o JOIN public.owner_event_allocation_sets s
        ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
        WHERE s.organization_id=p_organization_id AND s.source_type=source_kind AND s.source_line_id=new_line
          AND s.event_date=p_corrected_date AND s.property_id=bill.property_id
          AND s.gross_signed_amount=(new_split->>original_line.line_id::text)::numeric
        HAVING sum(o.allocated_gross_signed_amount)=(new_split->>original_line.line_id::text)::numeric;
      IF old_owners IS NULL OR old_owners IS DISTINCT FROM new_owners THEN
        RAISE EXCEPTION 'tenant_rent_date_owner_roster_changed' USING ERRCODE='23514';
      END IF;
    END LOOP;
  END IF;

  IF fee_count<>(SELECT count(*) FROM public.management_fee_occurrences WHERE organization_id=p_organization_id AND property_id=bill.property_id)
    OR deduction_count<>(SELECT count(*) FROM public.owner_charge_cash_allocations WHERE organization_id=p_organization_id AND property_id=bill.property_id) THEN
    RAISE EXCEPTION 'tenant_rent_date_fee_changed' USING ERRCODE='23514';
  END IF;
  IF flag.id IS NOT NULL THEN
    IF NOT p_remove AND (flag.note IS NOT NULL OR (flag.day_unknown AND p_original_date=p_corrected_date)) THEN
      PERFORM public.flag_finance_entry_not_clear(p_organization_id,'tenant_invoice_payment',replacement,
        flag.day_unknown AND p_original_date=p_corrected_date,flag.note);
    END IF;
    UPDATE public.finance_entry_flags SET status='cleared',cleared_at=now(),cleared_by=actor
      WHERE id=flag.id AND organization_id=p_organization_id AND status='open';
  END IF;
  result_id:=CASE WHEN p_remove THEN reversal ELSE replacement END;
  PERFORM app_private.complete_financial_idempotency(claim.request_id,p_organization_id,actor,
    jsonb_build_object('resultId',result_id,'reversalId',reversal,'replacementId',replacement));
  RETURN result_id;
END;
$$;
REVOKE ALL ON FUNCTION app_private.change_rent_payment(uuid,text,uuid,uuid,date,numeric,text,date,numeric,text,text,boolean,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.correct_rent_payment(
  p_organization_id uuid,p_route text,p_invoice_id uuid,p_payment_id uuid,
  p_original_date date,p_original_amount numeric,p_original_reference text,
  p_corrected_date date,p_amount numeric,p_reference text,p_idempotency_key text
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT app_private.change_rent_payment(p_organization_id,p_route,p_invoice_id,p_payment_id,
    p_original_date,p_original_amount,p_original_reference,p_corrected_date,p_amount,p_reference,p_idempotency_key,false,NULL)
$$;
CREATE FUNCTION public.reverse_rent_payment(
  p_organization_id uuid,p_route text,p_payment_id uuid,p_reversal_date date,p_reason text,p_idempotency_key text
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT app_private.change_rent_payment(p_organization_id,p_route,NULL,p_payment_id,
    p_reversal_date,NULL,NULL,p_reversal_date,NULL,NULL,p_idempotency_key,true,p_reason)
$$;
REVOKE ALL ON FUNCTION public.correct_rent_payment(uuid,text,uuid,uuid,date,numeric,text,date,numeric,text,text)
  FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION public.reverse_rent_payment(uuid,text,uuid,date,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.correct_rent_payment(uuid,text,uuid,uuid,date,numeric,text,date,numeric,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_rent_payment(uuid,text,uuid,date,text,text) TO authenticated;

COMMIT;
