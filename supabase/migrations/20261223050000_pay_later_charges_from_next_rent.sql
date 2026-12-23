BEGIN;
SET LOCAL search_path TO public, extensions;

-- Staff are entering October and November owner payouts late. A payout that
-- really happened was refused when a later cost or fee had been paid from the
-- same rent and no other money had arrived by that cost's own date.
--
-- The owner's balance on the payout date already decides whether the payout is
-- allowed. A later charge no longer blocks it: the charge is paid again on its
-- own date if there is money, otherwise on the first later day with enough
-- money, otherwise the owner owes it to IPS until the next rent. No amount and
-- no owner balance changes. Later payouts and closed months still block.

DO $guard$
DECLARE v_item record;
BEGIN
  FOR v_item IN SELECT * FROM (VALUES
    ('public.record_owner_distribution(uuid,uuid,uuid,public.currency_code,numeric,date,text,text)',
      'da113afc21ed30f8167462e7d2d38dd17fbf7203621305c8d73aca722a11bdf6'),
    ('app_private.release_later_owner_charges(uuid,uuid,uuid,public.currency_code,date,numeric)',
      'e7106984783e18434cdf35fca96c3dab2c2e0a3702ffaf8f4bb6352850769ab4'),
    ('app_private.assert_rematched_owner_charges(uuid,uuid,uuid,public.currency_code,date,uuid,jsonb)',
      '15552209301d4532216b95fed4c3438273e840f40a84a7aa4d69da6914c46038')
  ) AS expected(signature, hash)
  LOOP
    IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(
      pg_catalog.pg_get_functiondef(v_item.signature::regprocedure), chr(13), ''), 'UTF8')), 'hex') <> v_item.hash THEN
      RAISE EXCEPTION 'Unexpected definition of %', v_item.signature;
    END IF;
  END LOOP;
END;
$guard$;

-- Money received by a date that nothing has used: the same sources and
-- reservations consume_owner_held_cash will use.
CREATE FUNCTION app_private.unused_owner_cash_on(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date
) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  SELECT coalesce(sum(source.amount - coalesce((
      SELECT sum(used.consumed_amount) FROM app_private.owner_carryover_cash_reservations AS used
      WHERE used.organization_id = p_organization_id
        AND (used.source_movement_id = source.movement_id OR used.source_opening_entry_id = source.opening_id)
        AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements AS reversal
          WHERE reversal.organization_id = p_organization_id
            AND reversal.reversal_of_movement_id = used.consumer_movement_id)), 0)), 0)
  FROM (
    SELECT movement.id AS movement_id, NULL::uuid AS opening_id, movement.signed_amount AS amount
    FROM public.owner_component_movements AS movement
    WHERE movement.organization_id = p_organization_id AND movement.property_id = p_property_id
      AND movement.owner_person_id = p_owner_person_id AND movement.currency = p_currency
      AND movement.component = 'ips_held_owner_cash' AND movement.signed_amount > 0
      AND movement.reversal_of_movement_id IS NULL AND movement.event_date <= p_date
      AND NOT EXISTS (SELECT 1 FROM app_private.owner_contribution_opening_transfers AS transfer
        WHERE transfer.organization_id = movement.organization_id AND transfer.movement_id = movement.id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements AS reversal
        WHERE reversal.organization_id = movement.organization_id
          AND reversal.reversal_of_movement_id = movement.id)
    UNION ALL
    SELECT NULL::uuid, entry.id, entry.signed_amount
    FROM public.owner_opening_balance_entries AS entry
    WHERE entry.organization_id = p_organization_id AND entry.property_id = p_property_id
      AND entry.owner_person_id = p_owner_person_id AND entry.currency = p_currency
      AND entry.component = 'ips_held_owner_cash' AND entry.signed_amount > 0
      AND entry.effective_date <= p_date
      AND NOT EXISTS (SELECT 1 FROM public.owner_opening_balance_entries AS reversal
        WHERE reversal.organization_id = entry.organization_id AND reversal.reversal_of_entry_id = entry.id)
  ) AS source;
$$;
REVOKE ALL ON FUNCTION app_private.unused_owner_cash_on(
  uuid, uuid, uuid, public.currency_code, date) FROM PUBLIC, anon, authenticated, service_role;

-- Release only as much as the payout needs, newest charge first. The caller
-- already holds the month and owner locks, and settles the released charges
-- after the payout.
CREATE OR REPLACE FUNCTION app_private.release_later_owner_charges(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date, p_amount numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_free numeric; v_short numeric; v_item record;
  v_reversal uuid;
  v_released jsonb := '[]'::jsonb;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR p_amount IS NULL OR p_amount <= 0 THEN RETURN v_released; END IF;

  v_free := app_private.unused_owner_cash_on(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, p_date);
  v_short := p_amount - v_free;

  FOR v_item IN
    SELECT cash.id, cash.owner_invoice_line_id, cash.allocation_date, cash.amount,
      source.event_date,
      coalesce((
        SELECT sum(used.consumed_amount) FROM app_private.owner_carryover_cash_reservations AS used
        LEFT JOIN public.owner_component_movements AS receipt
          ON receipt.organization_id = used.organization_id AND receipt.id = used.source_movement_id
        LEFT JOIN public.owner_opening_balance_entries AS opening
          ON opening.organization_id = used.organization_id AND opening.id = used.source_opening_entry_id
        WHERE used.organization_id = p_organization_id AND used.consumer_movement_id = movement.id
          AND coalesce(receipt.event_date, opening.effective_date) <= p_date
      ), 0) AS earlier_cash
    FROM public.owner_charge_cash_allocations AS cash
    JOIN public.owner_event_allocation_sets AS source
      ON source.organization_id = cash.organization_id AND source.source_line_id = cash.id
      AND source.source_type = 'owner_invoice_payment'
    JOIN public.owner_event_owner_allocations AS allocation
      ON allocation.organization_id = source.organization_id AND allocation.allocation_set_id = source.id
    JOIN public.owner_component_movements AS movement
      ON movement.organization_id = allocation.organization_id
      AND movement.owner_event_owner_allocation_id = allocation.id
    WHERE cash.organization_id = p_organization_id AND cash.property_id = p_property_id
      AND cash.reversal_of_id IS NULL AND cash.amount > 0
      AND movement.owner_person_id = p_owner_person_id AND movement.currency = p_currency
      AND movement.component = 'ips_held_owner_cash' AND movement.signed_amount = -cash.amount
      AND movement.event_date > p_date
      AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements AS reversal
        WHERE reversal.organization_id = movement.organization_id
          AND reversal.reversal_of_movement_id = movement.id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations AS reversal
        WHERE reversal.organization_id = cash.organization_id AND reversal.reversal_of_id = cash.id)
    ORDER BY movement.event_date DESC, cash.id DESC
    FOR UPDATE OF cash
  LOOP
    EXIT WHEN v_short <= 0;
    INSERT INTO public.owner_charge_cash_allocations(organization_id, property_id, owner_invoice_line_id,
      allocation_date, amount, created_by, reversal_of_id)
    VALUES (p_organization_id, p_property_id, v_item.owner_invoice_line_id,
      v_item.event_date, -v_item.amount, (SELECT auth.uid()), v_item.id)
    RETURNING id INTO v_reversal;
    PERFORM public.allocate_owner_event(p_organization_id, 'reversal', v_reversal,
      'payout-rematch:' || v_reversal::text);
    v_released := v_released || pg_catalog.jsonb_build_object('allocationId', v_item.id,
      'reversalId', v_reversal, 'lineId', v_item.owner_invoice_line_id,
      'allocationDate', v_item.allocation_date, 'amount', v_item.amount, 'date', v_item.event_date);
    v_short := v_short - v_item.earlier_cash;
  END LOOP;
  RETURN v_released;
END;
$$;
REVOKE ALL ON FUNCTION app_private.release_later_owner_charges(
  uuid, uuid, uuid, public.currency_code, date, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Pay the released charges again, oldest first. Returns each one with the date
-- it is now paid on, or without a date when the owner still owes it.
CREATE FUNCTION app_private.settle_released_owner_charges(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_released jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_item record; v_day date; v_paid public.owner_charge_cash_allocations%ROWTYPE;
  v_today date := app_private.rent_business_date(p_organization_id);
  v_settled jsonb := '[]'::jsonb;
BEGIN
  FOR v_item IN
    SELECT item, (item->>'lineId')::uuid AS line_id, (item->>'amount')::numeric AS amount,
      (item->>'date')::date AS event_date, (item->>'allocationDate')::date AS allocation_date,
      line.source_type, line.source_id
    FROM pg_catalog.jsonb_array_elements(p_released) AS item
    JOIN public.owner_invoice_lines AS line
      ON line.organization_id = p_organization_id AND line.id = (item->>'lineId')::uuid
    ORDER BY (item->>'date')::date, item->>'allocationId'
  LOOP
    -- Its own date, or the first later day money arrived that makes it enough.
    SELECT min(days.day) INTO v_day FROM (
      SELECT v_item.event_date AS day
      UNION SELECT movement.event_date FROM public.owner_component_movements AS movement
      WHERE movement.organization_id = p_organization_id AND movement.property_id = p_property_id
        AND movement.owner_person_id = p_owner_person_id AND movement.currency = p_currency
        AND movement.component = 'ips_held_owner_cash' AND movement.signed_amount > 0
        AND movement.reversal_of_movement_id IS NULL
        AND movement.event_date > v_item.event_date AND movement.event_date <= v_today
    ) AS days
    WHERE app_private.unused_owner_cash_on(p_organization_id, p_property_id, p_owner_person_id,
      p_currency, days.day) >= v_item.amount;

    -- A fee kept inside its rent month cannot wait for later money.
    IF v_day IS DISTINCT FROM v_item.event_date AND v_item.allocation_date <> v_item.event_date THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;

    IF v_day IS NULL THEN
      IF v_item.source_type = 'management_fee' THEN
        UPDATE public.management_fee_occurrences AS fee
        SET settlement_status = CASE WHEN app_private.owner_invoice_line_outstanding(
          p_organization_id, v_item.line_id) < fee.amount THEN 'split' ELSE 'owner_due' END
        WHERE fee.organization_id = p_organization_id AND fee.id = v_item.source_id;
      ELSIF v_item.source_type = 'owner_expense' THEN
        UPDATE public.ips_expense_responsibilities AS responsibility
        SET held_cash_amount = responsibility.held_cash_amount - v_item.amount,
          ips_advance_amount = responsibility.ips_advance_amount + v_item.amount,
          updated_by = (SELECT auth.uid())
        WHERE responsibility.organization_id = p_organization_id AND responsibility.id = v_item.source_id;
      END IF;
      v_settled := v_settled || v_item.item;
      CONTINUE;
    END IF;

    INSERT INTO public.owner_charge_cash_allocations(organization_id, property_id, owner_invoice_line_id,
      allocation_date, amount, created_by)
    VALUES (p_organization_id, p_property_id, v_item.line_id,
      CASE WHEN v_day = v_item.event_date THEN v_item.allocation_date ELSE v_day END,
      v_item.amount, (SELECT auth.uid()))
    RETURNING * INTO v_paid;
    IF app_private.owner_fee_cash_event_date(v_paid) IS DISTINCT FROM v_day THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;
    PERFORM public.allocate_owner_event(p_organization_id, 'owner_invoice_payment', v_paid.id,
      'payout-rematch:' || v_paid.id::text);
    v_settled := v_settled || (v_item.item || pg_catalog.jsonb_build_object(
      'replacementId', v_paid.id, 'newDate', v_day));
  END LOOP;
  RETURN v_settled;
END;
$$;
REVOKE ALL ON FUNCTION app_private.settle_released_owner_charges(
  uuid, uuid, uuid, public.currency_code, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Prove the result before it commits, and keep the audit trail.
CREATE OR REPLACE FUNCTION app_private.assert_rematched_owner_charges(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date, p_withdrawal_id uuid, p_rematched jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN RETURN; END IF;
  IF EXISTS (
    -- Every charge is either paid once more in full, on its own date or later,
    -- or is still owed by the owner.
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_rematched) AS item
    WHERE item->>'replacementId' IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.owner_event_allocation_sets AS source
      JOIN public.owner_event_owner_allocations AS allocation
        ON allocation.organization_id = source.organization_id AND allocation.allocation_set_id = source.id
      JOIN public.owner_component_movements AS movement
        ON movement.organization_id = allocation.organization_id
        AND movement.owner_event_owner_allocation_id = allocation.id
      WHERE source.organization_id = p_organization_id AND source.property_id = p_property_id
        AND source.source_type = 'owner_invoice_payment'
        AND source.source_line_id = (item->>'replacementId')::uuid
        AND movement.owner_person_id = p_owner_person_id AND movement.component = 'ips_held_owner_cash'
        AND movement.event_date = (item->>'newDate')::date
        AND movement.event_date >= (item->>'date')::date
        AND movement.signed_amount = -(item->>'amount')::numeric
    )
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_rematched) AS item
    WHERE item->>'replacementId' IS NULL
      AND app_private.owner_invoice_line_outstanding(p_organization_id, (item->>'lineId')::uuid)
        < (item->>'amount')::numeric
  ) OR EXISTS (
    -- The owner's balance must never go below zero on any later day.
    WITH daily AS (
      SELECT entry.effective_date AS day, entry.signed_amount AS amount
      FROM public.owner_opening_balance_entries AS entry
      WHERE entry.organization_id = p_organization_id AND entry.property_id = p_property_id
        AND entry.owner_person_id = p_owner_person_id AND entry.currency = p_currency
        AND entry.component = 'ips_held_owner_cash'
      UNION ALL
      SELECT movement.event_date, movement.signed_amount
      FROM public.owner_component_movements AS movement
      WHERE movement.organization_id = p_organization_id AND movement.property_id = p_property_id
        AND movement.owner_person_id = p_owner_person_id AND movement.currency = p_currency
        AND movement.component = 'ips_held_owner_cash'
    ), totals AS (SELECT day, sum(amount) AS amount FROM daily GROUP BY day),
    running AS (SELECT day, sum(amount) OVER (ORDER BY day) AS balance FROM totals)
    SELECT 1 FROM running WHERE day >= p_date AND balance < 0
  ) THEN
    RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
  END IF;
  IF p_rematched <> '[]'::jsonb THEN
    INSERT INTO public.activity_logs(organization_id, actor_id, entity_type, entity_id, action, new_values)
    VALUES (p_organization_id, (SELECT auth.uid()), 'property_withdrawal', p_withdrawal_id,
      'rematched_later_owner_charges', pg_catalog.jsonb_build_object('charges', p_rematched));
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_private.assert_rematched_owner_charges(
  uuid, uuid, uuid, public.currency_code, date, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_owner_distribution(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency currency_code, p_amount numeric, p_distribution_date date, p_reference text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_queue jsonb; v_locked_queue jsonb; v_month date; v_owner uuid; v_result jsonb; v_source record;
  v_obligation_end date; v_rematched jsonb := '[]'::jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.can_access_property(
    p_organization_id, p_property_id, 'finance.record_payments'
  ) THEN
    RAISE EXCEPTION 'owner_distribution_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_distribution_date IS NULL THEN
    RAISE EXCEPTION 'owner_distribution_date_required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.property_withdrawals AS withdrawal
    WHERE withdrawal.organization_id = p_organization_id
      AND withdrawal.idempotency_key = pg_catalog.btrim(p_idempotency_key)) THEN
    RETURN app_private.record_owner_distribution_baseline(
      p_organization_id, p_property_id, p_owner_person_id, p_currency,
      p_amount, p_distribution_date, p_reference, p_idempotency_key);
  END IF;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(queue)
    ORDER BY queue.event_date, queue.source_type, queue.source_line_id), '[]'::jsonb)
  INTO v_queue FROM public.get_owner_event_allocation_queue(
    p_organization_id, p_property_id, p_currency, DATE '0001-01-01', DATE '9999-12-31'
  ) AS queue;

  -- Future credits and non-cash accruals alone are not obligations of this
  -- payout. Stop at the last existing source that can consume held cash.
  SELECT greatest(p_distribution_date, max((item->>'event_date')::date))
  INTO v_obligation_end FROM pg_catalog.jsonb_array_elements(v_queue) AS item
  WHERE (item->>'event_date')::date > p_distribution_date
    AND CASE WHEN item->>'source_type' IN (
      'owner_distribution', 'owner_invoice_payment', 'reversal', 'owner_component_transfer'
    ) THEN app_private.owner_distribution_source_cash(p_organization_id,
      item->>'source_type', (item->>'source_line_id')::uuid, p_owner_person_id) < 0
      ELSE false END;

  -- All financial-month locks precede all lifecycle locks, including future
  -- obligations which must remain fully funded after a backdated payout.
  FOR v_month IN
    SELECT DISTINCT pg_catalog.date_trunc('month', dates.event_date)::date
    FROM (SELECT (item->>'event_date')::date AS event_date
      FROM pg_catalog.jsonb_array_elements(v_queue) AS item
      UNION SELECT p_distribution_date) AS dates ORDER BY 1
  LOOP
    PERFORM app_private.lock_property_financial_month(
      p_organization_id, p_property_id, p_currency, v_month);
  END LOOP;
  FOR v_owner IN
    SELECT owners.person_id FROM (
      SELECT p_owner_person_id AS person_id
      UNION SELECT person_id FROM public.property_owners
        WHERE organization_id = p_organization_id AND property_id = p_property_id
      UNION SELECT allocation.owner_person_id FROM public.owner_event_owner_allocations AS allocation
        JOIN public.owner_event_allocation_sets AS source
          ON source.organization_id = allocation.organization_id AND source.id = allocation.allocation_set_id
        WHERE source.organization_id = p_organization_id AND source.property_id = p_property_id
      UNION SELECT owner_person_id FROM public.owner_cash_events
        WHERE organization_id = p_organization_id AND property_id = p_property_id
      UNION SELECT owner_person_id FROM public.property_withdrawals
        WHERE organization_id = p_organization_id AND property_id = p_property_id
      UNION SELECT from_owner_person_id FROM public.owner_component_transfer_instructions
        WHERE organization_id = p_organization_id AND property_id = p_property_id
      UNION SELECT to_owner_person_id FROM public.owner_component_transfer_instructions
        WHERE organization_id = p_organization_id AND property_id = p_property_id
    ) AS owners WHERE owners.person_id IS NOT NULL ORDER BY owners.person_id
  LOOP
    PERFORM app_private.lock_owner_balance_lifecycle(
      p_organization_id, p_property_id, v_owner, p_currency);
  END LOOP;
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(queue)
    ORDER BY queue.event_date, queue.source_type, queue.source_line_id), '[]'::jsonb)
  INTO v_locked_queue FROM public.get_owner_event_allocation_queue(
    p_organization_id, p_property_id, p_currency, DATE '0001-01-01', DATE '9999-12-31'
  ) AS queue;
  IF v_locked_queue IS DISTINCT FROM v_queue THEN
    RAISE EXCEPTION 'owner_distribution_sources_changed' USING ERRCODE = '40001';
  END IF;

  -- Later charge payments can be matched again, on their own dates or when the
  -- next money arrives. Every other later use still blocks a backdated payout.
  IF app_private.later_owner_cash_blocks_payout(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, p_distribution_date) THEN
    RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
  END IF;

  -- A selected-owner legacy payment can predate its invoice/fee. Allocate
  -- only its required non-cash original, at the original date. Unrelated
  -- historical or future accruals are not prerequisites of this payout.
  FOR v_source IN SELECT queue.* FROM public.get_owner_event_allocation_queue(
    p_organization_id, p_property_id, p_currency, DATE '0001-01-01', DATE '9999-12-31'
  ) AS queue WHERE queue.allocation_state = 'pending'
    AND queue.source_type IN ('management_fee_occurrence', 'owner_paid_cost')
    AND EXISTS (
      SELECT 1 FROM public.owner_charge_cash_allocations AS cash
      JOIN public.owner_invoice_lines AS line
        ON line.organization_id = cash.organization_id AND line.id = cash.owner_invoice_line_id
      WHERE cash.organization_id = p_organization_id AND cash.property_id = p_property_id
        AND cash.allocation_date <= v_obligation_end AND line.source_id = queue.source_line_id
        AND queue.source_type = CASE line.source_type
          WHEN 'management_fee' THEN 'management_fee_occurrence' WHEN 'owner_expense' THEN 'owner_paid_cost' END
        AND EXISTS (
          SELECT 1 FROM public.owner_invoices AS invoice
          WHERE invoice.organization_id = line.organization_id AND invoice.id = line.invoice_id
            AND invoice.owner_person_id = p_owner_person_id
        )
    )
    ORDER BY queue.event_date, queue.source_type, queue.source_line_id
  LOOP
    PERFORM public.allocate_owner_event(p_organization_id, v_source.source_type,
      v_source.source_line_id,
      'distribution-source:' || v_source.source_type || ':' || v_source.source_line_id::text);
  END LOOP;
  PERFORM app_private.prepare_owner_distribution_sources(
    p_organization_id, p_property_id, p_currency, DATE '0001-01-01', p_distribution_date, p_owner_person_id);
  PERFORM app_private.assert_owner_distribution_sources_allocated(
    p_organization_id, p_property_id, p_currency, p_distribution_date, p_owner_person_id);
  v_rematched := app_private.release_later_owner_charges(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, p_distribution_date, p_amount);
  PERFORM app_private.begin_finance_property_authority(
    p_organization_id, p_property_id, 'finance.record_payments');
  v_result := app_private.record_owner_distribution_baseline(
    p_organization_id, p_property_id, p_owner_person_id, p_currency,
    p_amount, p_distribution_date, p_reference, p_idempotency_key);

  -- The cash was there, but part of it is owed to IPS on this date.
  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND p_currency = 'USD'
    AND (app_private.pilot_owner_net_balance(p_organization_id, p_property_id, p_owner_person_id,
      p_currency, p_distribution_date)->>'owner_balance')::numeric < 0 THEN
    RAISE EXCEPTION 'owner_distribution_exceeds_owner_balance' USING ERRCODE = '23514';
  END IF;

  -- Atomic validation of later source obligations: later cash cannot fund the
  -- payout, and a charge it can no longer cover waits for the next money.
  BEGIN
    PERFORM app_private.prepare_owner_distribution_sources(
      p_organization_id, p_property_id, p_currency, p_distribution_date + 1, v_obligation_end, p_owner_person_id);
  EXCEPTION WHEN check_violation THEN
    -- Another later use of this money cannot be paid any more, so undo all.
    IF SQLERRM = 'insufficient_authoritative_held_cash' AND v_rematched <> '[]'::jsonb THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;
    RAISE;
  END;
  v_rematched := app_private.settle_released_owner_charges(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, v_rematched);
  PERFORM app_private.assert_rematched_owner_charges(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, p_distribution_date,
    (v_result->>'property_withdrawal_id')::uuid, v_rematched);
  PERFORM app_private.set_finance_branch_authority_context(
    p_organization_id, NULL, 'finance.record_payments', false);
  RETURN v_result;
END;
$function$;

COMMIT;
