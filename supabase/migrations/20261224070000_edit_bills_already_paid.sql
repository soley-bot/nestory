-- Staff could not change the rent on a bill once its payment had been used for
-- a cost, a fee or a payout. They also could not raise a management fee when
-- the owner had too little money on that day.
--
-- Rent: payments keep their received day (before, they moved to today), and the
-- owner's money is matched again in the same way as a payment edit.
-- Fee: the part without money is paid from the next money, or the owner owes it.
-- Delete: an unpaid bill gives back the fee that was paid from other rent.
-- A bill still cannot go below the money received. Correct the payment first.
BEGIN;
SET LOCAL search_path TO public, extensions;

-- The fee of an unpaid bill can already be paid from other rent. Give that money
-- back, so the bill can be deleted. A bill with a payment is left alone.
CREATE FUNCTION app_private.release_unpaid_bill_fee(p_org uuid, p_invoice uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  bill public.tenant_invoices%ROWTYPE;
  charge uuid;
BEGIN
  IF p_org IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN RETURN; END IF;
  SELECT i.* INTO bill FROM public.tenant_invoices i
    WHERE i.organization_id=p_org AND i.id=p_invoice AND i.lifecycle='issued' AND i.voided_at IS NULL
      AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments p WHERE p.organization_id=p_org AND p.invoice_id=i.id
        AND p.reversal_of_id IS NULL AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments r
          WHERE r.organization_id=p_org AND r.reversal_of_id=p.id))
      AND NOT EXISTS (SELECT FROM public.owner_collection_confirmations c WHERE c.organization_id=p_org AND c.invoice_id=i.id
        AND c.reversal_of_id IS NULL AND NOT EXISTS (SELECT FROM public.owner_collection_confirmations r
          WHERE r.organization_id=p_org AND r.reversal_of_id=c.id));
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM app_private.assign_waiting_owner_money(p_org,bill.property_id,bill.currency);
  FOR charge IN
    SELECT cash.id FROM public.management_fee_occurrences fee
    JOIN public.owner_invoice_lines line ON line.organization_id=fee.organization_id
      AND line.source_type='management_fee' AND line.source_id=fee.id
    JOIN public.owner_charge_cash_allocations cash ON cash.organization_id=line.organization_id
      AND cash.owner_invoice_line_id=line.id AND cash.reversal_of_id IS NULL
    JOIN public.owner_event_allocation_sets s ON s.organization_id=cash.organization_id
      AND s.source_type='owner_invoice_payment' AND s.source_line_id=cash.id
    WHERE fee.organization_id=p_org AND fee.tenant_invoice_id=p_invoice AND fee.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT FROM public.owner_charge_cash_allocations r
        WHERE r.organization_id=p_org AND r.reversal_of_id=cash.id)
    ORDER BY cash.allocation_date,cash.id
  LOOP
    PERFORM app_private.release_owner_charge(p_org,bill.property_id,charge);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION app_private.release_unpaid_bill_fee(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
  definition text;
  patch record;
BEGIN

  definition := replace(pg_get_functiondef('app_private.pending_rent_date_reversal(uuid,uuid,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '3df260c6f3eb1171df00200ba48ceaf8312ee722fbb327a6b13d0b2bad0416de' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.pending_rent_date_reversal';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$      AND r.status='pending' AND p_key='payment-fix-'||r.id::text||':reverse'
  );$old$,
     $new$      AND r.status='pending' AND p_key='payment-fix-'||r.id::text||':reverse'
  ) OR (p_key='historical-rent-reverse-'||replace(p_payment::text,'-','') AND EXISTS (
    SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation='correct_historical_rent' AND r.actor_id=auth.uid() AND r.status='pending'
  ));$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.pending_rent_date_reversal';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.build_historical_rent_correction_preview(uuid,uuid,numeric,integer)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '71553358b67defab7cc65801361ed912542106ff8350f4aac8c240613344f744' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.build_historical_rent_correction_preview';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id
      AND payment.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments reversal
        WHERE reversal.organization_id=payment.organization_id AND reversal.reversal_of_id=payment.id)
      AND source_movement.component$old$,
     $new$    WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id
      -- Pilot matches used money again when it saves.
      AND p_organization_id<>'752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND payment.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments reversal
        WHERE reversal.organization_id=payment.organization_id AND reversal.reversal_of_id=payment.id)
      AND source_movement.component$new$),
    ($old$        AND allocation.invoice_id = p_invoice_id
        AND allocation.reversal_of_allocation_id IS NULL
        AND payment.reversal_of_id IS NULL
$old$,
     $new$        AND allocation.invoice_id = p_invoice_id
        -- Parking is often not owner money. It keeps its own assignment.
        AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR allocation.invoice_line_id = v_line.id)
        AND allocation.reversal_of_allocation_id IS NULL
        AND payment.reversal_of_id IS NULL
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.build_historical_rent_correction_preview';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.pilot_held_fee_plan(public.management_fee_occurrences,numeric,date)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'ff99334da4254af355365488d95e85fac8c55e2c20d37ff26bd868fda34de87c' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.pilot_held_fee_plan';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  property_cash numeric;
$old$,
     $new$  property_cash numeric;
  left_owed boolean := false;
$new$),
    ($old$       OR property_cash < target - cash.amount THEN
      RETURN insufficient;
    END IF;$old$,
     $new$       OR property_cash < target - cash.amount THEN
      left_owed := true;
    END IF;$new$),
    ($old$    IF spendable < target THEN RETURN insufficient; END IF;$old$,
     $new$    -- Too little money on that day: pay it from the next money, or leave it owed.
    left_owed := left_owed OR spendable < target;$new$),
    ($old$  insufficient CONSTANT jsonb := '{"blocker":"management_fee_held_insufficient_cash"}';
$old$,
     $new$$new$),
    ($old$'paymentDate',cash.allocation_date));$old$,
     $new$'paymentDate',cash.allocation_date)
    || CASE WHEN left_owed THEN '{"leftOwed":true}'::jsonb ELSE '{}'::jsonb END);$new$),
    ($old$    OR date_trunc('month',fee.fee_date)::date IS DISTINCT FROM rental_month
$old$,
     $new$    OR date_trunc('month',app_private.owner_management_fee_event_date(fee))::date IS DISTINCT FROM rental_month
$new$),
    ($old$              WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')))
    )
    OR app_private.owner_fee_cash_event_date(cash) IS DISTINCT FROM cash.allocation_date
$old$,
     $new$              WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')))
      -- A bill issued after its own month keeps its fee inside that month.
      OR date_trunc('month',fee.fee_date)::date > rental_month
    )
    OR (app_private.owner_fee_cash_event_date(cash) IS DISTINCT FROM cash.allocation_date
      AND date_trunc('month',fee.fee_date)::date = rental_month)
$new$),
    ($old$  IF target > fee.amount THEN
$old$,
     $new$  left_owed := app_private.owner_fee_cash_event_date(cash) IS DISTINCT FROM cash.allocation_date;
  IF target > fee.amount THEN
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.pilot_held_fee_plan';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.correct_historical_rent(uuid,uuid,numeric,integer,text,text,text,numeric)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '535f9cd8d741fb390c5c1a127256fb1daae77c1dbaf953f2e91e955311be34ce' THEN
    RAISE EXCEPTION 'Unexpected definition of public.correct_historical_rent';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    IF held.id IS NOT NULL THEN
      -- No new money. Debit only the replacement fee on the original day.$old$,
     $new$    IF held.id IS NOT NULL AND coalesce((preview#>>'{heldFeeCorrection,leftOwed}')::boolean,false) THEN
      PERFORM app_private.settle_released_owner_charges(p_organization_id,invoice.property_id,
        (SELECT i.owner_person_id FROM public.owner_invoices i WHERE i.organization_id=p_organization_id AND i.id=owner_line.invoice_id),
        invoice.currency,jsonb_build_array(jsonb_build_object('allocationId',held.id,'lineId',replacement_line,
          'allocationDate',held.allocation_date,'date',effective_day,'amount',p_corrected_management_fee_amount)));
      SELECT a.* INTO replacement FROM public.owner_charge_cash_allocations a
        WHERE a.organization_id=p_organization_id AND a.owner_invoice_line_id=replacement_line AND a.reversal_of_id IS NULL;
      UPDATE public.management_fee_occurrences SET settlement_status='held_cash'
        WHERE organization_id=p_organization_id AND id=replacement_fee_id
          AND app_private.owner_invoice_line_outstanding(p_organization_id,replacement_line)=0;
    ELSIF held.id IS NOT NULL THEN
      -- No new money. Debit only the replacement fee on the original day.$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.correct_historical_rent';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.append_management_fee_owner_effect_reversal(uuid,uuid,uuid,uuid)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '535a2efb4638c49a816edfa3d525e28ac2e8cb5e261b725cf3de7b8dde769f45' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.append_management_fee_owner_effect_reversal';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    AND v_original_fee.settlement_status='held_cash'
    AND v_reversal_fee.correction_occurrence_id=p_correction_id
    AND EXISTS (SELECT 1 FROM public.tenant_invoice_corrections c
      WHERE c.organization_id=v_original_fee.organization_id AND c.id=p_correction_id
        AND c.tenant_invoice_id=v_original_fee.tenant_invoice_id AND c.action='management_fee') THEN$old$,
     $new$    AND v_reversal_fee.correction_occurrence_id=p_correction_id
    AND EXISTS (SELECT 1 FROM public.tenant_invoice_corrections c
      WHERE c.organization_id=v_original_fee.organization_id AND c.id=p_correction_id
        AND c.tenant_invoice_id=v_original_fee.tenant_invoice_id
        AND ((c.action='management_fee' AND v_original_fee.settlement_status='held_cash')
          -- A bill issued late in its month records its fee on the first day.
          -- Undo it on that same day, whatever is being corrected.
          OR EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
            WHERE s.organization_id=v_original_fee.organization_id AND s.source_type='management_fee_occurrence'
              AND s.source_line_id=v_original_fee.id AND s.event_date<>v_original_fee.fee_date
              AND s.event_date=app_private.owner_management_fee_event_date(v_original_fee)))) THEN$new$),
    ($old$         IS DISTINCT FROM date_trunc('month',app_private.owner_management_fee_event_date(v_original_fee))::date THEN$old$,
     $new$         IS DISTINCT FROM date_trunc('month',app_private.owner_management_fee_event_date(v_original_fee))::date
        AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
          WHERE s.organization_id=v_original_fee.organization_id AND s.source_type='management_fee_occurrence'
            AND s.source_line_id=v_original_fee.id
            AND s.event_date=app_private.owner_management_fee_event_date(v_original_fee)) THEN$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.append_management_fee_owner_effect_reversal';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.void_tenant_invoice_checked(uuid,uuid,date,jsonb,text,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'bfac25443de289ddeb1e2083d16d870b2f02ca6eccdf824c559d81577fd55bd5' THEN
    RAISE EXCEPTION 'Unexpected definition of public.void_tenant_invoice_checked';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  PERFORM app_private.release_departed_rent_fee(p_organization_id,p_invoice_id);
$old$,
     $new$  PERFORM app_private.release_departed_rent_fee(p_organization_id,p_invoice_id);
  PERFORM app_private.release_unpaid_bill_fee(p_organization_id,p_invoice_id);
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.void_tenant_invoice_checked';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.correct_historical_rent(uuid,uuid,numeric,integer,text,text,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '739413d09f253025f321b8940bca1568bd3daa547acc4811d7ad077c0ed2f3b8' THEN
    RAISE EXCEPTION 'Unexpected definition of public.correct_historical_rent';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  v_held_reversal_id uuid;
BEGIN$old$,
     $new$  v_held_reversal_id uuid;
  v_uses jsonb;
  v_fee_paid jsonb;
BEGIN$new$),
    ($old$  SELECT claim.* INTO STRICT v_claim$old$,
     $new$  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    -- Payments keep their received day, so lock every month they are used in.
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,v_invoice.property_id,v_invoice.currency,m.month_start)
      FROM (SELECT DISTINCT date_trunc('month',d.d)::date AS month_start FROM (
        SELECT payment.received_date AS d FROM public.tenant_invoice_payments payment
          WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id AND payment.reversal_of_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=payment.id)
        UNION SELECT app_private.rent_payment_use_days(p_organization_id,payment.id) FROM public.tenant_invoice_payments payment
          WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id
        UNION SELECT confirmation.confirmed_date FROM public.owner_collection_confirmations confirmation
          WHERE confirmation.organization_id=p_organization_id AND confirmation.invoice_id=p_invoice_id AND confirmation.reversal_of_id IS NULL
      ) d ORDER BY 1) m;
  END IF;

  SELECT claim.* INTO STRICT v_claim$new$),
    ($old$  IF v_original_fee.id IS NOT NULL THEN
    IF NOT EXISTS ($old$,
     $new$  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    SELECT jsonb_build_object('allocationId',cash.id,'allocationDate',cash.allocation_date,
        'date',app_private.owner_fee_cash_event_date(cash),'ownerId',bill.owner_person_id) INTO v_fee_paid
      FROM public.owner_charge_cash_allocations cash
      JOIN public.owner_invoices bill ON bill.organization_id=cash.organization_id AND bill.id=v_original_owner_line.invoice_id
      WHERE cash.organization_id=p_organization_id AND cash.owner_invoice_line_id=v_original_owner_line.id AND cash.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=cash.id)
      ORDER BY cash.allocation_date,cash.id LIMIT 1;
    PERFORM app_private.assign_waiting_owner_money(p_organization_id,v_invoice.property_id,v_invoice.currency);
    v_uses := app_private.release_owner_money_uses(p_organization_id,v_invoice.property_id,ARRAY(
      SELECT m.id FROM public.tenant_invoice_payment_allocations a
      JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
      JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE a.organization_id=p_organization_id AND a.invoice_id=p_invoice_id));
  END IF;

  IF v_original_fee.id IS NOT NULL THEN
    IF NOT EXISTS ($new$),
    ($old$        v_held_allocation.owner_invoice_line_id,
        v_business_date,$old$,
     $new$        v_held_allocation.owner_invoice_line_id,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN (SELECT app_private.owner_fee_cash_event_date(c) FROM public.owner_charge_cash_allocations c
          WHERE c.organization_id=p_organization_id AND c.id=v_held_allocation.id) ELSE v_business_date END,$new$),
    ($old$      v_payment.id,
      v_business_date,$old$,
     $new$      v_payment.id,
      CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_payment.received_date ELSE v_business_date END,$new$),
    ($old$        v_reapplied_amount,
        v_business_date,
        v_payment.$old$,
     $new$        v_reapplied_amount,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_payment.received_date ELSE v_business_date END,
        v_payment.$new$),
    ($old$      v_confirmation.id,
      v_business_date,$old$,
     $new$      v_confirmation.id,
      CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_confirmation.confirmed_date ELSE v_business_date END,$new$),
    ($old$        v_reapplied_amount,
        v_business_date,
        pg_catalog.concat_ws($old$,
     $new$        v_reapplied_amount,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_confirmation.confirmed_date ELSE v_business_date END,
        pg_catalog.concat_ws($new$),
    ($old$  PERFORM app_private.mark_tenant_rent_owner_periods_stale($old$,
     $new$  IF v_uses IS NOT NULL THEN
    -- The old fee is replaced by the new one. Everything else is matched again.
    v_uses := jsonb_set(v_uses,'{charges}',coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_uses->'charges') x
        WHERE (x->>'lineId')::uuid IS DISTINCT FROM v_original_owner_line.id),'[]'::jsonb)
      || CASE WHEN v_fee_paid IS NOT NULL AND v_replacement_fee_amount > 0 THEN jsonb_build_array(v_fee_paid ||
          jsonb_build_object('lineId',v_replacement_owner_line_id,'amount',v_replacement_fee_amount)) ELSE '[]'::jsonb END);
    PERFORM app_private.restore_owner_money_uses(p_organization_id,v_invoice.property_id,v_invoice.currency,
      v_invoice.billing_period_start,v_uses,'tenant_invoice',p_invoice_id);
    UPDATE public.management_fee_occurrences SET settlement_status='held_cash'
      WHERE organization_id=p_organization_id AND id=v_replacement_fee_id
        AND app_private.owner_invoice_line_outstanding(p_organization_id,v_replacement_owner_line_id)=0;
  END IF;

  PERFORM app_private.mark_tenant_rent_owner_periods_stale($new$),
    ($old$        WHERE allocation.organization_id = p_organization_id
          AND allocation.payment_id = v_replacement_settlement_id
$old$,
     $new$        WHERE allocation.organization_id = p_organization_id
          AND allocation.payment_id = v_replacement_settlement_id
          AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
            OR allocation.invoice_line_id = v_replacement_line_id
            OR EXISTS (SELECT 1 FROM public.tenant_invoice_payment_allocations earlier
              JOIN public.owner_event_allocation_sets assigned ON assigned.organization_id=earlier.organization_id
                AND assigned.source_type='tenant_rent_receipt' AND assigned.source_line_id=earlier.id
              WHERE earlier.organization_id=p_organization_id AND earlier.payment_id=v_payment.id
                AND earlier.invoice_line_id=allocation.invoice_line_id))
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.correct_historical_rent';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.correct_effective_month_rent(uuid,uuid,numeric,integer,text,text,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'cd8e203cc5ccbcffd15ef9527c032868070b9df83b04b5223e5e08541f6743a8' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.correct_effective_month_rent';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  v_held_reversal_id uuid;
BEGIN$old$,
     $new$  v_held_reversal_id uuid;
  v_uses jsonb;
  v_fee_paid jsonb;
BEGIN$new$),
    ($old$  SELECT claim.* INTO STRICT v_claim$old$,
     $new$  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    -- Payments keep their received day, so lock every month they are used in.
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,v_invoice.property_id,v_invoice.currency,m.month_start)
      FROM (SELECT DISTINCT date_trunc('month',d.d)::date AS month_start FROM (
        SELECT payment.received_date AS d FROM public.tenant_invoice_payments payment
          WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id AND payment.reversal_of_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=payment.id)
        UNION SELECT app_private.rent_payment_use_days(p_organization_id,payment.id) FROM public.tenant_invoice_payments payment
          WHERE payment.organization_id=p_organization_id AND payment.invoice_id=p_invoice_id
        UNION SELECT confirmation.confirmed_date FROM public.owner_collection_confirmations confirmation
          WHERE confirmation.organization_id=p_organization_id AND confirmation.invoice_id=p_invoice_id AND confirmation.reversal_of_id IS NULL
      ) d ORDER BY 1) m;
  END IF;

  SELECT claim.* INTO STRICT v_claim$new$),
    ($old$  IF v_original_fee.id IS NOT NULL THEN
    IF NOT EXISTS ($old$,
     $new$  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    SELECT jsonb_build_object('allocationId',cash.id,'allocationDate',cash.allocation_date,
        'date',app_private.owner_fee_cash_event_date(cash),'ownerId',bill.owner_person_id) INTO v_fee_paid
      FROM public.owner_charge_cash_allocations cash
      JOIN public.owner_invoices bill ON bill.organization_id=cash.organization_id AND bill.id=v_original_owner_line.invoice_id
      WHERE cash.organization_id=p_organization_id AND cash.owner_invoice_line_id=v_original_owner_line.id AND cash.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=cash.id)
      ORDER BY cash.allocation_date,cash.id LIMIT 1;
    PERFORM app_private.assign_waiting_owner_money(p_organization_id,v_invoice.property_id,v_invoice.currency);
    v_uses := app_private.release_owner_money_uses(p_organization_id,v_invoice.property_id,ARRAY(
      SELECT m.id FROM public.tenant_invoice_payment_allocations a
      JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
      JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE a.organization_id=p_organization_id AND a.invoice_id=p_invoice_id));
  END IF;

  IF v_original_fee.id IS NOT NULL THEN
    IF NOT EXISTS ($new$),
    ($old$        v_held_allocation.owner_invoice_line_id,
        v_business_date,$old$,
     $new$        v_held_allocation.owner_invoice_line_id,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN (SELECT app_private.owner_fee_cash_event_date(c) FROM public.owner_charge_cash_allocations c
          WHERE c.organization_id=p_organization_id AND c.id=v_held_allocation.id) ELSE v_business_date END,$new$),
    ($old$      v_payment.id,
      v_business_date,$old$,
     $new$      v_payment.id,
      CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_payment.received_date ELSE v_business_date END,$new$),
    ($old$        v_reapplied_amount,
        v_business_date,
        v_payment.$old$,
     $new$        v_reapplied_amount,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_payment.received_date ELSE v_business_date END,
        v_payment.$new$),
    ($old$      v_confirmation.id,
      v_business_date,$old$,
     $new$      v_confirmation.id,
      CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_confirmation.confirmed_date ELSE v_business_date END,$new$),
    ($old$        v_reapplied_amount,
        v_business_date,
        pg_catalog.concat_ws($old$,
     $new$        v_reapplied_amount,
        CASE WHEN p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN v_confirmation.confirmed_date ELSE v_business_date END,
        pg_catalog.concat_ws($new$),
    ($old$  PERFORM app_private.mark_tenant_rent_owner_periods_stale($old$,
     $new$  IF v_uses IS NOT NULL THEN
    -- The old fee is replaced by the new one. Everything else is matched again.
    v_uses := jsonb_set(v_uses,'{charges}',coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(v_uses->'charges') x
        WHERE (x->>'lineId')::uuid IS DISTINCT FROM v_original_owner_line.id),'[]'::jsonb)
      || CASE WHEN v_fee_paid IS NOT NULL AND v_replacement_fee_amount > 0 THEN jsonb_build_array(v_fee_paid ||
          jsonb_build_object('lineId',v_replacement_owner_line_id,'amount',v_replacement_fee_amount)) ELSE '[]'::jsonb END);
    PERFORM app_private.restore_owner_money_uses(p_organization_id,v_invoice.property_id,v_invoice.currency,
      v_invoice.billing_period_start,v_uses,'tenant_invoice',p_invoice_id);
    UPDATE public.management_fee_occurrences SET settlement_status='held_cash'
      WHERE organization_id=p_organization_id AND id=v_replacement_fee_id
        AND app_private.owner_invoice_line_outstanding(p_organization_id,v_replacement_owner_line_id)=0;
  END IF;

  PERFORM app_private.mark_tenant_rent_owner_periods_stale($new$),
    ($old$        WHERE allocation.organization_id = p_organization_id
          AND allocation.payment_id = v_replacement_settlement_id
$old$,
     $new$        WHERE allocation.organization_id = p_organization_id
          AND allocation.payment_id = v_replacement_settlement_id
          AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
            OR allocation.invoice_line_id = v_replacement_line_id
            OR EXISTS (SELECT 1 FROM public.tenant_invoice_payment_allocations earlier
              JOIN public.owner_event_allocation_sets assigned ON assigned.organization_id=earlier.organization_id
                AND assigned.source_type='tenant_rent_receipt' AND assigned.source_line_id=earlier.id
              WHERE earlier.organization_id=p_organization_id AND earlier.payment_id=v_payment.id
                AND earlier.invoice_line_id=allocation.invoice_line_id))
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.correct_effective_month_rent';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
