BEGIN;
SET LOCAL search_path TO public, extensions;

-- Pilot staff are entering October and November payouts after December charges
-- were paid. First-in-first-out matching let those later charges reserve the
-- older rent, so a payout that was really made in October was refused even
-- when the owner's balance covers it on every day.
--
-- Match only those later charge payments again. Each one keeps its amount and
-- its date: the old match is reversed on its original date and the same charge
-- is paid again on that date from the money that is left. If any charge can no
-- longer be paid on its date, the whole payout rolls back.

-- True when a later use of this owner's cash cannot be matched again.
CREATE FUNCTION app_private.later_owner_cash_blocks_payout(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date
) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  WITH later AS (
    SELECT movement.id, movement.event_date, movement.reversal_of_movement_id,
      source.source_type, source.source_line_id
    FROM public.owner_component_movements AS movement
    JOIN public.owner_event_owner_allocations AS allocation
      ON allocation.organization_id = movement.organization_id
      AND allocation.id = movement.owner_event_owner_allocation_id
    JOIN public.owner_event_allocation_sets AS source
      ON source.organization_id = allocation.organization_id AND source.id = allocation.allocation_set_id
    WHERE movement.organization_id = p_organization_id AND movement.property_id = p_property_id
      AND movement.owner_person_id = p_owner_person_id AND movement.currency = p_currency
      AND movement.component = 'ips_held_owner_cash' AND movement.signed_amount < 0
      AND movement.event_date > p_date
      AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements AS reversal
        WHERE reversal.organization_id = movement.organization_id
          AND reversal.reversal_of_movement_id = movement.id)
  )
  SELECT EXISTS (SELECT 1 FROM later) AND (
    p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR EXISTS (
      SELECT 1 FROM later
      WHERE NOT (
        (later.source_type = 'owner_invoice_payment' AND EXISTS (
          SELECT 1 FROM public.owner_charge_cash_allocations AS cash
          WHERE cash.organization_id = p_organization_id AND cash.id = later.source_line_id
            AND cash.property_id = p_property_id AND cash.reversal_of_id IS NULL AND cash.amount > 0
        ))
        -- A receipt cancelled on its own date adds and removes the same money.
        OR (later.reversal_of_movement_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.owner_component_movements AS original
          WHERE original.organization_id = p_organization_id
            AND original.id = later.reversal_of_movement_id
            AND original.event_date = later.event_date
        ))
      )
    )
    OR EXISTS (SELECT 1 FROM public.owner_balance_periods AS period
      WHERE period.organization_id = p_organization_id AND period.property_id = p_property_id
        AND period.owner_person_id = p_owner_person_id AND period.currency = p_currency
        AND period.month_start >= pg_catalog.date_trunc('month', p_date)::date
        AND (period.status = 'closed' OR period.closed_revision_id IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.owner_close_series AS series
      WHERE series.organization_id = p_organization_id AND series.property_id = p_property_id
        AND series.owner_person_id = p_owner_person_id
        AND series.month_start >= pg_catalog.date_trunc('month', p_date)::date
        AND series.current_closed_revision_id IS NOT NULL)
  );
$$;
REVOKE ALL ON FUNCTION app_private.later_owner_cash_blocks_payout(
  uuid, uuid, uuid, public.currency_code, date) FROM PUBLIC, anon, authenticated, service_role;

-- Release only as much as the payout needs, newest charge first. The caller
-- already holds the month and owner locks, and posts the released charges
-- again in date order after the payout.
CREATE FUNCTION app_private.release_later_owner_charges(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date, p_amount numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_free numeric; v_short numeric; v_item record;
  v_reversal uuid; v_replacement public.owner_charge_cash_allocations%ROWTYPE;
  v_released jsonb := '[]'::jsonb;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR p_amount IS NULL OR p_amount <= 0 THEN RETURN v_released; END IF;

  -- The same sources and reservations consume_owner_held_cash will use.
  SELECT coalesce(sum(source.amount - coalesce((
      SELECT sum(used.consumed_amount) FROM app_private.owner_carryover_cash_reservations AS used
      WHERE used.organization_id = p_organization_id
        AND (used.source_movement_id = source.movement_id OR used.source_opening_entry_id = source.opening_id)
        AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements AS reversal
          WHERE reversal.organization_id = p_organization_id
            AND reversal.reversal_of_movement_id = used.consumer_movement_id)), 0)), 0)
  INTO v_free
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
    INSERT INTO public.owner_charge_cash_allocations(organization_id, property_id, owner_invoice_line_id,
      allocation_date, amount, created_by)
    VALUES (p_organization_id, p_property_id, v_item.owner_invoice_line_id,
      v_item.allocation_date, v_item.amount, (SELECT auth.uid()))
    RETURNING * INTO v_replacement;
    IF app_private.owner_fee_cash_event_date(v_replacement) IS DISTINCT FROM v_item.event_date THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;
    v_released := v_released || pg_catalog.jsonb_build_object('allocationId', v_item.id,
      'reversalId', v_reversal, 'replacementId', v_replacement.id,
      'amount', v_item.amount, 'date', v_item.event_date);
    v_short := v_short - v_item.earlier_cash;
  END LOOP;
  RETURN v_released;
END;
$$;
REVOKE ALL ON FUNCTION app_private.release_later_owner_charges(
  uuid, uuid, uuid, public.currency_code, date, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Prove the result before it commits, and keep the audit trail.
CREATE FUNCTION app_private.assert_rematched_owner_charges(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date, p_withdrawal_id uuid, p_rematched jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_rematched) AS item
    WHERE NOT EXISTS (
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
        AND movement.event_date = (item->>'date')::date
        AND movement.signed_amount = -(item->>'amount')::numeric
    )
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

DO $guard$
BEGIN
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(pg_catalog.pg_get_functiondef(
    'public.record_owner_distribution(uuid,uuid,uuid,public.currency_code,numeric,date,text,text)'::regprocedure
  ), chr(13), ''), 'UTF8')), 'hex') <> '82cb85e07c4ca0acf0322d86a7d1f9cdd765a1a89d7b4629fa9f759af180552f' THEN
    RAISE EXCEPTION 'Unexpected owner distribution definition';
  END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.record_owner_distribution(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_amount numeric, p_distribution_date date, p_reference text, p_idempotency_key text)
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

  -- Later charge payments can be matched again on their own dates. Every
  -- other later use of this owner's cash still blocks a backdated payout.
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

  -- Atomic validation of later source obligations: later cash cannot fund the
  -- payout, and the payout cannot strand an existing later charge or reversal.
  BEGIN
    PERFORM app_private.prepare_owner_distribution_sources(
      p_organization_id, p_property_id, p_currency, p_distribution_date + 1, v_obligation_end, p_owner_person_id);
  EXCEPTION WHEN check_violation THEN
    -- A released charge can no longer be paid on its own date. The payout
    -- would take money that charge needs, so undo everything.
    IF SQLERRM = 'insufficient_authoritative_held_cash' AND v_rematched <> '[]'::jsonb THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;
    RAISE;
  END;
  PERFORM app_private.assert_rematched_owner_charges(
    p_organization_id, p_property_id, p_owner_person_id, p_currency, p_distribution_date,
    (v_result->>'property_withdrawal_id')::uuid, v_rematched);
  PERFORM app_private.set_finance_branch_authority_context(
    p_organization_id, NULL, 'finance.record_payments', false);
  RETURN v_result;
END;
$function$;

COMMIT;
