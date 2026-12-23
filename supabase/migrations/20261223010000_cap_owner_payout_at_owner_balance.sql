BEGIN;

-- A payment to an owner can never be more than the owner's real balance: the
-- money IPS holds less what the owner still owes IPS on the payment date. Pilot
-- staff used "Available now", which ignored the owed part. The Finance page
-- now shows the same balance as the owner statement.

-- The one place that works out the Pilot balance. The statement header and the
-- payout check both read it.
CREATE FUNCTION app_private.pilot_owner_net_balance(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_as_of_date date
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH posted_due AS (
    SELECT e.signed_amount AS amount
    FROM public.owner_opening_balance_entries e
    WHERE e.organization_id = p_organization_id AND e.property_id = p_property_id
      AND e.owner_person_id = p_owner_person_id AND e.currency = p_currency
      AND e.component = 'owner_due_to_ips' AND e.effective_date <= p_as_of_date
    UNION ALL
    SELECT m.signed_amount
    FROM public.owner_component_movements m
    WHERE m.organization_id = p_organization_id AND m.property_id = p_property_id
      AND m.owner_person_id = p_owner_person_id AND m.currency = p_currency
      AND m.component = 'owner_due_to_ips' AND m.event_date <= p_as_of_date
  ), invoices AS (
    SELECT i.id FROM public.owner_invoices i
    WHERE i.organization_id = p_organization_id AND i.property_id = p_property_id
      AND i.owner_person_id = p_owner_person_id AND i.currency = p_currency
      AND i.lifecycle = 'issued'
  ), charges AS (
    SELECT 'management_fee_occurrence' AS kind, f.id, f.amount, app_private.owner_management_fee_event_date(f) AS day
    FROM public.management_fee_occurrences f
    WHERE f.organization_id = p_organization_id AND f.property_id = p_property_id
      AND f.currency = p_currency AND EXISTS (
        SELECT FROM public.owner_invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE l.organization_id = f.organization_id AND l.property_id = f.property_id
          AND l.source_type = 'management_fee' AND l.source_id = f.id)
    UNION ALL
    SELECT 'owner_paid_cost', r.id, r.customer_total_amount, e.invoice_date
    FROM public.ips_expense_responsibilities r
    JOIN public.finance_expense_items e ON e.organization_id = r.organization_id AND e.id = r.finance_expense_item_id
    JOIN public.owner_invoice_lines l ON l.organization_id = r.organization_id AND l.id = r.owner_invoice_line_id
    JOIN invoices i ON i.id = l.invoice_id
    WHERE r.organization_id = p_organization_id AND r.property_id = p_property_id
      AND r.responsibility = 'owner' AND r.responsible_person_id = p_owner_person_id
      AND l.source_type = 'owner_expense' AND l.source_id = r.id AND l.property_id = r.property_id
      AND e.currency = p_currency AND e.status IN ('approved','posted','paid') AND e.archived_at IS NULL
    UNION ALL
    SELECT 'reversal', a.id, a.amount, a.adjustment_date
    FROM public.expense_customer_adjustments a JOIN invoices i ON i.id = a.owner_invoice_id
    WHERE a.organization_id = p_organization_id AND a.property_id = p_property_id
      AND a.responsibility = 'owner' AND a.currency = p_currency
  ), pending AS (
    SELECT c.amount FROM charges c
    WHERE c.day <= p_as_of_date AND NOT EXISTS (
      SELECT FROM public.owner_event_allocation_sets s
      WHERE s.organization_id = p_organization_id AND s.source_type = c.kind AND s.source_line_id = c.id)
  ), cash AS (
    SELECT coalesce(sum(amount),0) AS held FROM (
      SELECT e.signed_amount AS amount FROM public.owner_opening_balance_entries e
      WHERE e.organization_id = p_organization_id AND e.property_id = p_property_id
        AND e.owner_person_id = p_owner_person_id AND e.currency = p_currency
        AND e.component = 'ips_held_owner_cash' AND e.effective_date <= p_as_of_date
      UNION ALL
      SELECT m.signed_amount FROM public.owner_component_movements m
      WHERE m.organization_id = p_organization_id AND m.property_id = p_property_id
        AND m.owner_person_id = p_owner_person_id AND m.currency = p_currency
        AND m.component = 'ips_held_owner_cash' AND m.event_date <= p_as_of_date
    ) entries
  ), totals AS (
    SELECT coalesce((SELECT sum(amount) FROM posted_due),0) AS owed,
      coalesce(sum(amount),0) AS outstanding, count(*) AS pending_count FROM pending
  )
  SELECT pg_catalog.jsonb_build_object(
    'owner_balance', (held - owed - outstanding)::numeric(15,2)::text,
    'posted_owner_due', owed::numeric(15,2)::text,
    'pending_owner_charges', outstanding::numeric(15,2)::text,
    'pending_charge_count', pending_count
  ) FROM totals CROSS JOIN cash
$$;
REVOKE ALL ON FUNCTION app_private.pilot_owner_net_balance(uuid,uuid,uuid,public.currency_code,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_owner_available_withdrawal(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency currency_code, p_as_of_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_result jsonb;
  v_period_status text;
  v_status text;
  v_sources_ready boolean := true;
BEGIN
  v_result := app_private.get_owner_available_withdrawal_baseline(
    p_organization_id,
    p_property_id,
    p_owner_person_id,
    p_currency,
    p_as_of_date
  );

  BEGIN
    PERFORM app_private.assert_owner_cash_sources_allocated(
      p_organization_id, p_property_id, p_currency, p_as_of_date
    );
  EXCEPTION WHEN check_violation THEN
    v_sources_ready := false;
  END;

  SELECT DISTINCT period.period_status
  INTO v_period_status
  FROM public.get_owner_balance_ledger(p_organization_id,p_property_id,p_owner_person_id,p_currency,
    pg_catalog.date_trunc('month',p_as_of_date)::date,
    pg_catalog.date_trunc('month',p_as_of_date)::date) AS period;

  -- Saved closed balances stay closed, but pending activity is not spendable cash.
  IF v_period_status='closed' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,p_currency,
      pg_catalog.date_trunc('month',p_as_of_date)::date)->'blockers') blocker
    WHERE blocker->>'code' IN ('source_allocation_incomplete','earlier_dependent_period_stale')
  ) THEN v_sources_ready:=false; END IF;

  v_status := CASE
    WHEN NOT v_sources_ready THEN 'blocked'
    WHEN pg_catalog.date_trunc('month', p_as_of_date)::date
      <> pg_catalog.date_trunc('month', current_date)::date THEN 'historical'
    WHEN v_period_status IN ('stale', 'blocked') THEN v_period_status
    ELSE 'available'
  END;

  -- Pilot statements net held funds against owner debt. Charges paid from those
  -- funds reduce both sides equally. The owner can be paid the smaller of the
  -- cash held and that balance, so nobody is paid money they still owe.
  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND p_currency = 'USD' THEN
    v_result := v_result || app_private.pilot_owner_net_balance(
      p_organization_id, p_property_id, p_owner_person_id, p_currency, p_as_of_date);
    v_result := v_result || pg_catalog.jsonb_build_object('available_withdrawal', pg_catalog.to_char(
      greatest(least((v_result->>'available_withdrawal')::numeric,
        (v_result->>'owner_balance')::numeric - (v_result->>'committed_reserved')::numeric), 0),
      'FM999999999990.00'));
  END IF;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'status', v_status,
    'period_status', v_period_status,
    'available_withdrawal', CASE WHEN v_status = 'available'
      THEN v_result->'available_withdrawal' ELSE 'null'::jsonb END
  );
END;
$function$;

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

  -- The cash was there, but part of it is owed to IPS on this date.
  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND p_currency = 'USD'
    AND (app_private.pilot_owner_net_balance(p_organization_id, p_property_id, p_owner_person_id,
      p_currency, p_distribution_date)->>'owner_balance')::numeric < 0 THEN
    RAISE EXCEPTION 'owner_distribution_exceeds_owner_balance' USING ERRCODE = '23514';
  END IF;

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

-- "I don't know the day" on a payout: the first day of the month, up to today,
-- on which the owner had enough money. Null when no day has enough.
CREATE FUNCTION public.get_first_owner_payout_date(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_month date, p_amount numeric
) RETURNS date LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_day date; v_capacity jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.can_access_property(
    p_organization_id, p_property_id, 'finance.record_payments') THEN
    RAISE EXCEPTION 'owner_distribution_forbidden' USING ERRCODE = '42501';
  END IF;
  FOR v_day IN SELECT days::date FROM pg_catalog.generate_series(
    pg_catalog.date_trunc('month', p_month)::timestamp,
    least(pg_catalog.date_trunc('month', p_month)::date + interval '1 month - 1 day', current_date::timestamp),
    interval '1 day') AS days ORDER BY 1
  LOOP
    v_capacity := app_private.get_owner_available_withdrawal_baseline(
      p_organization_id, p_property_id, p_owner_person_id, p_currency, v_day);
    IF (v_capacity->>'available_withdrawal')::numeric < p_amount THEN CONTINUE; END IF;
    IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND p_currency = 'USD'
      AND (app_private.pilot_owner_net_balance(p_organization_id, p_property_id, p_owner_person_id,
        p_currency, v_day)->>'owner_balance')::numeric
        - (v_capacity->>'committed_reserved')::numeric < p_amount THEN CONTINUE; END IF;
    RETURN v_day;
  END LOOP;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.get_first_owner_payout_date(uuid,uuid,uuid,public.currency_code,date,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_first_owner_payout_date(uuid,uuid,uuid,public.currency_code,date,numeric) TO authenticated;

-- Finance pages: the Pilot balance is held cash less what is owed, as on the
-- statement. Rent the owner collected directly is not money IPS holds, and
-- balance adjustments count. The rent total reads the whole account activity,
-- which made the Finance page time out, so it is only worked out when asked for.
CREATE OR REPLACE VIEW public.property_finance_positions WITH (security_invoker=true) AS
 WITH owner_funding AS (
         SELECT funding.organization_id,
            funding.property_id,
            sum(funding.amount) AS amount
           FROM ( SELECT owner_cash_events.organization_id,
                    owner_cash_events.property_id,
                    owner_cash_events.amount
                   FROM owner_cash_events
                  WHERE owner_cash_events.event_type = 'owner_contribution'::text
                UNION ALL
                 SELECT pilot_owner_opening_activity.organization_id,
                    pilot_owner_opening_activity.property_id,
                    pilot_owner_opening_activity.amount
                   FROM pilot_owner_opening_activity
                UNION ALL
                 SELECT owner_event_allocation_sets.organization_id,
                    owner_event_allocation_sets.property_id,
                    owner_event_allocation_sets.gross_signed_amount
                   FROM owner_event_allocation_sets
                  WHERE owner_event_allocation_sets.source_type = 'retained_deposit_owner_credit'::text
                UNION ALL
                 SELECT owner_balance_adjustments.organization_id,
                    owner_balance_adjustments.property_id,
                    owner_balance_adjustments.signed_amount
                   FROM owner_balance_adjustments
                  WHERE owner_balance_adjustments.currency = 'USD'::currency_code) funding
          GROUP BY funding.organization_id, funding.property_id
        ), current_owner AS (
         SELECT owner_link.organization_id,
            owner_link.property_id,
            owner_link.person_id AS owner_person_id
           FROM property_owners owner_link
          WHERE owner_link.is_primary AND owner_link.archived_at IS NULL AND (owner_link.started_on IS NULL OR owner_link.started_on <= CURRENT_DATE) AND (owner_link.ended_on IS NULL OR owner_link.ended_on >= CURRENT_DATE)
        ), fee_expense AS (
         SELECT fee.organization_id,
            fee.property_id,
            sum(fee.amount)::numeric(14,2) AS amount
           FROM management_fee_occurrences fee
          GROUP BY fee.organization_id, fee.property_id
        ), owner_expense AS (
         SELECT effect.organization_id,
            effect.property_id,
            sum(effect.amount)::numeric(14,2) AS amount
           FROM ( SELECT responsibility.organization_id,
                    responsibility.property_id,
                    responsibility.customer_total_amount AS amount
                   FROM ips_expense_responsibilities responsibility
                  WHERE responsibility.responsibility = 'owner'::text
                UNION ALL
                 SELECT adjustment.organization_id,
                    adjustment.property_id,
                    adjustment.amount
                   FROM expense_customer_adjustments adjustment
                  WHERE adjustment.responsibility = 'owner'::text) effect
          GROUP BY effect.organization_id, effect.property_id
        ), withdrawal_total AS (
         SELECT withdrawal.organization_id,
            withdrawal.property_id,
            sum(
                CASE
                    WHEN withdrawal.reversal_of_id IS NULL THEN withdrawal.amount
                    ELSE - withdrawal.amount
                END)::numeric(14,2) AS amount
           FROM property_withdrawals withdrawal
          GROUP BY withdrawal.organization_id, withdrawal.property_id
        ), ips_rent_cash AS (
         SELECT invoice.organization_id,
            invoice.property_id,
            sum(allocation.amount)::numeric(14,2) AS amount
           FROM tenant_invoice_payment_allocations allocation
             JOIN tenant_invoice_lines line ON line.organization_id = allocation.organization_id AND line.id = allocation.invoice_line_id
             JOIN tenant_invoices invoice ON invoice.organization_id = allocation.organization_id AND invoice.id = allocation.invoice_id
          WHERE line.line_type = 'rent'::text AND (EXISTS ( SELECT 1
                   FROM finance_receipts receipt
                  WHERE receipt.organization_id = allocation.organization_id AND receipt.id = allocation.finance_receipt_id AND receipt.reversal_of_id IS NULL AND NOT (EXISTS ( SELECT 1
                           FROM finance_receipts reversal
                          WHERE reversal.organization_id = receipt.organization_id AND reversal.reversal_of_id = receipt.id))))
          GROUP BY invoice.organization_id, invoice.property_id
        ), charge_cash AS (
         SELECT allocation.organization_id,
            allocation.property_id,
            sum(allocation.amount)::numeric(14,2) AS amount
           FROM owner_charge_cash_allocations allocation
          GROUP BY allocation.organization_id, allocation.property_id
        ), owner_charge_total AS (
         SELECT charge.organization_id,
            charge.property_id,
            sum(charge.amount)::numeric(14,2) AS amount
           FROM ( SELECT line.organization_id,
                    line.property_id,
                    line.amount
                   FROM owner_invoice_lines line
                UNION ALL
                 SELECT adjustment.organization_id,
                    adjustment.property_id,
                    adjustment.amount
                   FROM expense_customer_adjustments adjustment
                  WHERE adjustment.responsibility = 'owner'::text) charge
          GROUP BY charge.organization_id, charge.property_id
        ), owner_paid AS (
         SELECT invoice.organization_id,
            invoice.property_id,
            sum(allocation.amount)::numeric(14,2) AS amount
           FROM owner_payment_allocations allocation
             JOIN owner_invoices invoice ON invoice.organization_id = allocation.organization_id AND invoice.id = allocation.owner_invoice_id
          GROUP BY invoice.organization_id, invoice.property_id
        )
 SELECT property.organization_id,
    property.id AS property_id,
    property.code AS property_code,
    property.name AS property_name,
    current_owner.owner_person_id,
    'USD'::currency_code AS currency,
    COALESCE(( SELECT sum(entry.amount) FROM property_account_entries entry
                  WHERE entry.organization_id = property.organization_id AND entry.property_id = property.id
                    AND entry.category = 'rent_income'::text), 0::numeric)::numeric(14,2) AS rent_income,
    COALESCE(fee_expense.amount, 0::numeric)::numeric(14,2) AS management_fee_expense,
    COALESCE(owner_expense.amount, 0::numeric)::numeric(14,2) AS owner_expense,
    COALESCE(withdrawal_total.amount, 0::numeric)::numeric(14,2) AS withdrawals,
    CASE WHEN property.organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN position_parts.cash - position_parts.owed
        ELSE (COALESCE(( SELECT sum(entry.amount) FROM property_account_entries entry
                  WHERE entry.organization_id = property.organization_id AND entry.property_id = property.id
                    AND entry.category = 'rent_income'::text), 0::numeric) - COALESCE(fee_expense.amount, 0::numeric) - COALESCE(owner_expense.amount, 0::numeric) + COALESCE(owner_funding.amount, 0::numeric) - COALESCE(withdrawal_total.amount, 0::numeric)) END::numeric(14,2) AS running_balance,
    GREATEST(position_parts.cash, 0::numeric)::numeric(14,2) AS cash_held_by_ips,
    GREATEST(position_parts.owed, 0::numeric)::numeric(14,2) AS owner_owes_ips,
    CASE WHEN property.organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN GREATEST(LEAST(position_parts.cash, position_parts.cash - position_parts.owed), 0::numeric)
        ELSE GREATEST(COALESCE(ips_rent_cash.amount, 0::numeric) - COALESCE(charge_cash.amount, 0::numeric) + COALESCE(owner_funding.amount, 0::numeric) - COALESCE(withdrawal_total.amount, 0::numeric), 0::numeric) END::numeric(14,2) AS available_withdrawal
   FROM properties property
     LEFT JOIN current_owner ON current_owner.organization_id = property.organization_id AND current_owner.property_id = property.id
     LEFT JOIN fee_expense ON fee_expense.organization_id = property.organization_id AND fee_expense.property_id = property.id
     LEFT JOIN owner_expense ON owner_expense.organization_id = property.organization_id AND owner_expense.property_id = property.id
     LEFT JOIN withdrawal_total ON withdrawal_total.organization_id = property.organization_id AND withdrawal_total.property_id = property.id
     LEFT JOIN ips_rent_cash ON ips_rent_cash.organization_id = property.organization_id AND ips_rent_cash.property_id = property.id
     LEFT JOIN charge_cash ON charge_cash.organization_id = property.organization_id AND charge_cash.property_id = property.id
     LEFT JOIN owner_charge_total ON owner_charge_total.organization_id = property.organization_id AND owner_charge_total.property_id = property.id
     LEFT JOIN owner_paid ON owner_paid.organization_id = property.organization_id AND owner_paid.property_id = property.id
     LEFT JOIN owner_funding ON owner_funding.organization_id = property.organization_id AND owner_funding.property_id = property.id
     CROSS JOIN LATERAL ( SELECT COALESCE(ips_rent_cash.amount, 0::numeric) - COALESCE(charge_cash.amount, 0::numeric) + COALESCE(owner_funding.amount, 0::numeric) + COALESCE(( SELECT sum(m.signed_amount) AS sum
           FROM owner_event_allocation_sets s
             JOIN owner_event_owner_allocations o ON o.organization_id = s.organization_id AND o.allocation_set_id = s.id AND o.owner_person_id = s.explicit_owner_person_id
             JOIN owner_component_movements m ON m.organization_id = s.organization_id AND m.owner_event_owner_allocation_id = o.id AND m.property_id = s.property_id AND m.owner_person_id = s.explicit_owner_person_id AND m.currency = s.currency AND m.event_date = s.event_date AND m.component = 'ips_held_owner_cash'::owner_balance_component
          WHERE s.organization_id = property.organization_id AND s.property_id = property.id AND s.organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND s.source_type = 'deposit_rent_application'::text AND s.source_id = s.source_line_id AND s.currency = 'USD'::currency_code AND s.gross_signed_amount = m.signed_amount), 0::numeric) - COALESCE(withdrawal_total.amount, 0::numeric) AS cash,
            COALESCE(owner_charge_total.amount, 0::numeric) - COALESCE(charge_cash.amount, 0::numeric) - COALESCE(owner_paid.amount, 0::numeric) AS owed) position_parts
  WHERE property.archived_at IS NULL;

COMMIT;
