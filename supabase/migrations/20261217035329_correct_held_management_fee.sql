BEGIN;

-- One full Pilot deduction, one owner, one rental month. Fee-only edits do
-- not replay tenant cash or run the portfolio-wide cash application routine.
-- The caller has already authorized this invoice. This helper only reads.
CREATE FUNCTION app_private.pilot_held_fee_plan(
  fee public.management_fee_occurrences, target numeric, rental_month date
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $plan$
DECLARE
  line public.owner_invoice_lines%ROWTYPE;
  bill public.owner_invoices%ROWTYPE;
  cash public.owner_charge_cash_allocations%ROWTYPE;
  assigned public.owner_event_allocation_sets%ROWTYPE;
  fee_set public.owner_event_allocation_sets%ROWTYPE;
  review CONSTANT jsonb := '{"blocker":"management_fee_held_review"}';
  min_balance numeric;
  snapshot text;
BEGIN
  IF fee.organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    RETURN '{"blocker":"owner_invoice_settlement_active"}';
  END IF;

  SELECT l.* INTO STRICT line FROM public.owner_invoice_lines l
    WHERE l.organization_id=fee.organization_id AND l.source_type='management_fee' AND l.source_id=fee.id;
  SELECT i.* INTO STRICT bill FROM public.owner_invoices i
    WHERE i.organization_id=fee.organization_id AND i.id=line.invoice_id;
  SELECT a.* INTO STRICT cash FROM public.owner_charge_cash_allocations a
    WHERE a.organization_id=fee.organization_id AND a.owner_invoice_line_id=line.id
      AND a.reversal_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r
        WHERE r.organization_id=a.organization_id AND r.reversal_of_id=a.id);

  -- Never move a debit between accounting months, substitute a different
  -- owner, or quietly replace a partial, mixed, or separately paid charge.
  IF fee.settlement_status <> 'held_cash' OR bill.lifecycle <> 'issued'
    OR bill.property_id <> fee.property_id OR line.property_id <> fee.property_id
    OR cash.property_id <> fee.property_id OR bill.currency <> fee.currency
    OR line.amount <> fee.amount OR cash.amount <> fee.amount OR cash.amount <= 0
    OR line.reversal_of_id IS NOT NULL OR line.recognized_on IS DISTINCT FROM fee.fee_date
    OR date_trunc('month',fee.fee_date)::date IS DISTINCT FROM rental_month
    OR date_trunc('month',cash.allocation_date)::date IS DISTINCT FROM rental_month
    OR app_private.owner_management_fee_event_date(fee) IS DISTINCT FROM fee.fee_date
    OR app_private.owner_fee_cash_event_date(cash) IS DISTINCT FROM cash.allocation_date
    OR EXISTS (SELECT 1 FROM public.owner_invoice_lines l WHERE l.organization_id=fee.organization_id
      AND (l.reversal_of_id=line.id OR l.supersedes_line_id=line.id))
    OR EXISTS (SELECT 1 FROM public.owner_payment_allocations a WHERE a.organization_id=fee.organization_id
      AND a.owner_invoice_line_id=line.id)
    OR (SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a WHERE a.organization_id=fee.organization_id
      AND a.owner_invoice_line_id=line.id) IS DISTINCT FROM fee.amount
    OR EXISTS (
      SELECT 1 FROM (SELECT DISTINCT d FROM unnest(ARRAY[fee.fee_date,cash.allocation_date,rental_month]) d) days
      WHERE (SELECT array_agg(o.owner_person_id) FROM app_private.validate_owner_roster_on_date(
        fee.organization_id,fee.property_id,days.d) o) IS DISTINCT FROM ARRAY[bill.owner_person_id]
    ) THEN
    RETURN review;
  END IF;

  IF target > fee.amount THEN RETURN '{"blocker":"management_fee_held_increase"}'; END IF;
  IF app_private.is_financial_month_locked(fee.organization_id,fee.property_id,cash.allocation_date)
    OR EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=fee.organization_id
      AND p.property_id=fee.property_id AND p.owner_person_id=bill.owner_person_id AND p.currency=fee.currency
      AND p.month_start>=rental_month AND (p.status='closed' OR p.closed_revision_id IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.owner_close_series s WHERE s.organization_id=fee.organization_id
      AND s.property_id=fee.property_id AND s.owner_person_id=bill.owner_person_id AND s.currency=fee.currency
      AND s.month_start>=rental_month AND s.current_closed_revision_id IS NOT NULL AND s.state IN ('closed','stale'))
  THEN RETURN '{"blocker":"management_fee_held_locked"}'; END IF;

  SELECT s.* INTO fee_set FROM public.owner_event_allocation_sets s
    WHERE s.organization_id=fee.organization_id AND s.source_type='management_fee_occurrence' AND s.source_line_id=fee.id;
  SELECT s.* INTO assigned FROM public.owner_event_allocation_sets s
    WHERE s.organization_id=fee.organization_id AND s.source_type='owner_invoice_payment' AND s.source_line_id=cash.id;

  IF (fee_set.id IS NOT NULL AND (fee_set.property_id<>fee.property_id OR fee_set.currency<>fee.currency
      OR fee_set.gross_signed_amount<>fee.amount OR NOT EXISTS (
        SELECT 1 FROM app_private.legacy_owner_cash_source_state(fee.organization_id,'owner_invoice_payment',cash.id)
        WHERE is_mappable)))
    OR (assigned.id IS NOT NULL AND (fee_set.id IS NULL OR assigned.property_id<>fee.property_id
      OR assigned.currency<>fee.currency OR assigned.gross_signed_amount<>-cash.amount
      OR assigned.explicit_owner_person_id IS DISTINCT FROM bill.owner_person_id))
    OR EXISTS (SELECT 1 FROM public.owner_event_allocation_sets r WHERE r.organization_id=fee.organization_id
      AND r.reversal_of_allocation_set_id IN (assigned.id,fee_set.id))
  THEN RETURN review; END IF;

  -- An imported cash charge may still need its first owner assignment. Only
  -- use existing owner funds. Never create a receipt or assign unrelated items.
  WITH changes AS (
    SELECT e.effective_date d,e.signed_amount amount FROM public.owner_opening_balance_entries e
      WHERE e.organization_id=fee.organization_id AND e.property_id=fee.property_id
        AND e.owner_person_id=bill.owner_person_id AND e.currency=fee.currency AND e.component='ips_held_owner_cash'
    UNION ALL
    SELECT m.event_date,m.signed_amount FROM public.owner_component_movements m
      WHERE m.organization_id=fee.organization_id AND m.property_id=fee.property_id
        AND m.owner_person_id=bill.owner_person_id AND m.currency=fee.currency AND m.component='ips_held_owner_cash'
    UNION ALL SELECT cash.allocation_date,0
  ), balances AS (SELECT d,sum(sum(amount)) OVER (ORDER BY d) available FROM changes GROUP BY d)
  SELECT min(available) INTO min_balance FROM balances WHERE d>=cash.allocation_date;
  IF min_balance < (CASE WHEN assigned.id IS NULL THEN cash.amount ELSE 0 END) THEN RETURN review; END IF;

  -- Bind confirmation to the exact payment, ownership, assignments, funding,
  -- and period state. Return only a digest of the underlying private records.
  snapshot := app_private.canonical_financial_payload_hash(jsonb_build_object(
    'bill',to_jsonb(bill),'line',to_jsonb(line),'charge',to_jsonb(fee_set),'payment',to_jsonb(assigned),
    'state',app_private.fee_payment_date_snapshot(fee.organization_id,fee.property_id,fee.currency,fee.fee_date,cash.allocation_date),
    'reservations',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
      FROM public.owner_cash_source_consumptions r JOIN public.owner_component_movements m
        ON m.organization_id=r.organization_id AND m.id=r.consumer_movement_id
      WHERE m.organization_id=fee.organization_id AND m.property_id=fee.property_id
        AND m.owner_person_id=bill.owner_person_id AND m.currency=fee.currency)));
  RETURN jsonb_build_object('allocationId',cash.id,'snapshot',snapshot,'heldFeeCorrection',
    jsonb_build_object('previousAmount',fee.amount,'correctedAmount',target,
      'ownerBalanceIncrease',fee.amount-target,'paymentDate',cash.allocation_date));
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RETURN review;
END;
$plan$;
REVOKE ALL ON FUNCTION app_private.pilot_held_fee_plan(public.management_fee_occurrences,numeric,date)
  FROM PUBLIC,anon,authenticated,service_role;

-- Extend only the fee overloads. Check normalized PostgreSQL definitions so
-- a changed predecessor cannot silently lose a permission, lock or replay gate.
DO $migration$
DECLARE
  definition text;
  patch record;
BEGIN
  definition := replace(pg_get_functiondef(
    'app_private.build_historical_rent_correction_preview(uuid,uuid,numeric,integer,numeric)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '946b9ccdf21cf420067b26332f3ac59e92332591e825909cdb5e80e3e934bb3c' THEN
    RAISE EXCEPTION 'Unexpected fee preview predecessor';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ('  v_fee public.management_fee_occurrences%ROWTYPE;', $sql$  v_fee public.management_fee_occurrences%ROWTYPE;
  held_plan jsonb;$sql$),
    ($sql$    v_blockers := v_blockers || '[{"code":"owner_invoice_settlement_active"}]'::jsonb;$sql$,
     $sql$    held_plan := app_private.pilot_held_fee_plan(v_fee,p_corrected_management_fee_amount,v_invoice.billing_period_start);
    IF held_plan ? 'blocker' THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code',held_plan->>'blocker'));
    END IF;$sql$),
    ('  v_preview_hash := app_private.canonical_financial_payload_hash(v_preview);',
     $sql$  IF held_plan ? 'heldFeeCorrection' THEN
    v_preview := v_preview || jsonb_build_object('heldFeeCorrection',held_plan->'heldFeeCorrection',
      'heldAllocationId',held_plan->'allocationId','heldSnapshot',held_plan->'snapshot');
  END IF;
  v_preview_hash := app_private.canonical_financial_payload_hash(v_preview);$sql$)
  ) AS edits(anchor,replacement) LOOP
    IF cardinality(string_to_array(definition,patch.anchor)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected fee preview anchor: %',patch.anchor;
    END IF;
    definition := replace(definition,patch.anchor,patch.replacement);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef(
    'public.correct_historical_rent(uuid,uuid,numeric,integer,text,text,text,numeric)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '0268df20dde2557b51a258f9a002c2a5e16d92c7c832ba4f33460e76eb33f35d' THEN
    RAISE EXCEPTION 'Unexpected fee correction predecessor';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ('  owner_scope record;', $sql$  owner_scope record;
  held public.owner_charge_cash_allocations%ROWTYPE;
  released_id uuid;
  replacement public.owner_charge_cash_allocations%ROWTYPE;
  replacement_line uuid;
  effective_day date;$sql$),
    ('  -- Recheck after fee/owner-line and period locks:',
     $sql$  IF preview ? 'heldFeeCorrection' THEN
    -- The plan permits only the rental month already locked above.
    PERFORM app_private.assert_property_permission(p_organization_id,invoice.property_id,'finance.record_payments');
    PERFORM 1 FROM public.owner_invoices i
      WHERE i.organization_id=p_organization_id AND i.id=owner_line.invoice_id FOR UPDATE;
    SELECT a.* INTO STRICT held FROM public.owner_charge_cash_allocations a
      WHERE a.organization_id=p_organization_id AND a.property_id=invoice.property_id
        AND a.id=(preview->>'heldAllocationId')::uuid AND a.owner_invoice_line_id=owner_line.id
        AND a.reversal_of_id IS NULL AND a.amount=fee.amount FOR UPDATE;
    effective_day := app_private.owner_fee_cash_event_date(held);
  END IF;
  -- Recheck after fee/owner-line and period locks:$sql$),
    ('    INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,billing_term_id,
      fee_date,amount,currency,fee_mode,fee_value,settlement_status,created_by,reversal_of_id,correction_occurrence_id)',
     $sql$    IF held.id IS NOT NULL THEN
      -- The existing fee event is now assigned. Record its actual debit once
      -- if still pending, then release just that debit and its reservations.
      IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
          WHERE s.organization_id=p_organization_id AND s.source_type='owner_invoice_payment' AND s.source_line_id=held.id) THEN
        PERFORM public.allocate_owner_event(p_organization_id,'owner_invoice_payment',held.id,
          'fee-held-original-'||held.id::text);
      END IF;
      IF app_private.owner_fee_cash_event_date(held) IS DISTINCT FROM effective_day THEN
        RAISE EXCEPTION 'historical_rent_preview_stale' USING ERRCODE='40001';
      END IF;
      INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
        allocation_date,amount,created_by,reversal_of_id)
      VALUES(p_organization_id,invoice.property_id,owner_line.id,effective_day,-held.amount,actor,held.id)
        RETURNING id INTO released_id;
      PERFORM public.allocate_owner_event(p_organization_id,'reversal',released_id,'fee-held-reverse-'||correction_id::text);
    END IF;
    INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,billing_term_id,
      fee_date,amount,currency,fee_mode,fee_value,settlement_status,created_by,reversal_of_id,correction_occurrence_id)$sql$),
    ('        actor,owner_line.recognized_on,owner_line.id,correction_id);',
     '        actor,owner_line.recognized_on,owner_line.id,correction_id) RETURNING id INTO replacement_line;'),
    ($sql$    PERFORM public.allocate_owner_event(p_organization_id,'management_fee_occurrence',replacement_fee_id,'fee-correction-new-'||correction_id::text);$sql$,
     $sql$    PERFORM public.allocate_owner_event(p_organization_id,'management_fee_occurrence',replacement_fee_id,'fee-correction-new-'||correction_id::text);
    IF held.id IS NOT NULL THEN
      -- No new money. Debit only the replacement fee on the original day.
      INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
        allocation_date,amount,created_by)
      VALUES(p_organization_id,invoice.property_id,replacement_line,held.allocation_date,p_corrected_management_fee_amount,actor)
        RETURNING * INTO replacement;
      IF app_private.owner_fee_cash_event_date(replacement) IS DISTINCT FROM effective_day
        OR app_private.owner_invoice_line_outstanding(p_organization_id,replacement_line) IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'management_fee_held_review' USING ERRCODE='23514';
      END IF;
      PERFORM public.allocate_owner_event(p_organization_id,'owner_invoice_payment',replacement.id,
        'fee-held-replace-'||correction_id::text);
      UPDATE public.management_fee_occurrences SET settlement_status='held_cash'
        WHERE organization_id=p_organization_id AND id=replacement_fee_id AND supersedes_occurrence_id=fee.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'management_fee_held_review' USING ERRCODE='23514'; END IF;
    END IF;$sql$),
    ('  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)',
     $sql$  IF held.id IS NOT NULL THEN
    result := result || jsonb_build_object('heldFeeCorrection',preview->'heldFeeCorrection',
      'originalAllocationId',held.id,'reversalAllocationId',released_id,'replacementAllocationId',replacement.id);
  END IF;
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)$sql$)
  ) AS edits(anchor,replacement) LOOP
    IF cardinality(string_to_array(definition,patch.anchor)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected fee apply anchor: %',patch.anchor;
    END IF;
    definition := replace(definition,patch.anchor,patch.replacement);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
