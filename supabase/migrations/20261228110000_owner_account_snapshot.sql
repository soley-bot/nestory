-- The Balances page asked for one owner's queue, monthly balance and payout limit in
-- three calls. Each call worked out the same allocation queue again, so opening a few
-- owners together overloaded the database (timeouts on 25 and 28 December 2026).
-- get_owner_account_snapshot works the queue out once and returns all three.
-- The two old functions keep their names, rules and results. They now share their
-- calculation with the new one, so the numbers cannot drift apart.

CREATE FUNCTION app_private.owner_balance_ledger_rows(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_period_start date, p_period_end date, p_pending_from date)
 RETURNS TABLE(period_id uuid, month_start date, period_status text, component public.owner_balance_component, opening_amount text, movement_amount text, closing_amount text, available_withdrawal text, input_watermark text, input_hash text, blocked_reason_code text, blocked_reason_detail jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    period.id,
    period.month_start,
    CASE WHEN period.status='ready' AND p_pending_from < period.month_start+interval '1 month' THEN 'stale'::text ELSE period.status END,
    period_component.component,
    CASE WHEN period_component.id IS NULL THEN NULL ELSE
      pg_catalog.to_char(period_component.opening_amount, 'FM999999999990.00')
    END,
    CASE WHEN period_component.id IS NULL THEN NULL ELSE
      pg_catalog.to_char(period_component.movement_amount, 'FM999999999990.00')
    END,
    CASE WHEN period_component.id IS NULL THEN NULL ELSE
      pg_catalog.to_char(period_component.closing_amount, 'FM999999999990.00')
    END,
    CASE WHEN held.closing_amount IS NULL OR (period.status='ready' AND p_pending_from < period.month_start+interval '1 month') THEN NULL ELSE
      pg_catalog.to_char(greatest(held.closing_amount, 0), 'FM999999999990.00')
    END,
    period.input_watermark,
    period.input_hash,
    period.blocked_reason_code,
    period.blocked_reason_detail
  FROM public.owner_balance_periods AS period
  LEFT JOIN public.owner_balance_period_components AS period_component
    ON period_component.organization_id = period.organization_id
    AND period_component.owner_balance_period_id = period.id
  LEFT JOIN public.owner_balance_period_components AS held
    ON held.organization_id = period.organization_id
    AND held.owner_balance_period_id = period.id
    AND held.component = 'ips_held_owner_cash'
  WHERE period.organization_id = p_organization_id
    AND period.property_id = p_property_id
    AND period.owner_person_id = p_owner_person_id
    AND period.currency = p_currency
    AND period.month_start BETWEEN p_period_start AND p_period_end
  ORDER BY period.month_start, period_component.component;
$function$;

CREATE OR REPLACE FUNCTION public.get_owner_balance_ledger(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_period_start date, p_period_end date)
 RETURNS TABLE(period_id uuid, month_start date, period_status text, component public.owner_balance_component, opening_amount text, movement_amount text, closing_amount text, available_withdrawal text, input_watermark text, input_hash text, blocked_reason_code text, blocked_reason_detail jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_pending_from date;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT app_private.can_read_finance_property(
      p_organization_id,p_property_id
    ) THEN
    RAISE EXCEPTION 'owner_balance_ledger_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL
    OR p_period_end < p_period_start
    OR p_period_start <> pg_catalog.date_trunc('month', p_period_start)::date
    OR p_period_end <> pg_catalog.date_trunc('month', p_period_end)::date THEN
    RAISE EXCEPTION 'owner_balance_ledger_period_invalid' USING ERRCODE = '22023';
  END IF;

  -- Pending sources do not yet have allocations to invalidate persisted periods.
  -- Read through the owner's earlier periods too: their closing feeds later openings.
  SELECT min(queue.event_date) INTO v_pending_from
  FROM public.get_owner_event_allocation_queue(
    p_organization_id,p_property_id,p_currency,
    least(p_period_start,coalesce((SELECT min(previous.month_start)
      FROM public.owner_balance_periods previous
      WHERE previous.organization_id=p_organization_id AND previous.property_id=p_property_id
        AND previous.owner_person_id=p_owner_person_id AND previous.currency=p_currency),p_period_start)),
    (p_period_end+interval '1 month - 1 day')::date
  ) queue WHERE queue.allocation_state<>'allocated';

  RETURN QUERY
  SELECT ledger.*
  FROM app_private.owner_balance_ledger_rows(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,
    p_period_start,p_period_end,v_pending_from
  ) AS ledger;
END;
$function$;

CREATE FUNCTION app_private.owner_available_withdrawal_for_status(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_as_of_date date, p_period_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_result jsonb;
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

  -- Saved closed balances stay closed, but pending activity is not spendable cash.
  IF p_period_status='closed' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,p_currency,
      pg_catalog.date_trunc('month',p_as_of_date)::date)->'blockers') blocker
    WHERE blocker->>'code' IN ('source_allocation_incomplete','earlier_dependent_period_stale')
  ) THEN v_sources_ready:=false; END IF;

  v_status := CASE
    WHEN NOT v_sources_ready THEN 'blocked'
    WHEN pg_catalog.date_trunc('month', p_as_of_date)::date
      <> pg_catalog.date_trunc('month', current_date)::date THEN 'historical'
    WHEN p_period_status IN ('stale', 'blocked') THEN p_period_status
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
    'period_status', p_period_status,
    'available_withdrawal', CASE WHEN v_status = 'available'
      THEN v_result->'available_withdrawal' ELSE 'null'::jsonb END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_owner_available_withdrawal(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_as_of_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_period_status text;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT app_private.can_read_finance_property(
      p_organization_id,p_property_id
    ) THEN
    RAISE EXCEPTION 'owner_withdrawal_capacity_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_as_of_date IS NULL THEN
    RAISE EXCEPTION 'owner_withdrawal_as_of_date_required' USING ERRCODE = '22023';
  END IF;

  SELECT DISTINCT period.period_status
  INTO v_period_status
  FROM public.get_owner_balance_ledger(p_organization_id,p_property_id,p_owner_person_id,p_currency,
    pg_catalog.date_trunc('month',p_as_of_date)::date,
    pg_catalog.date_trunc('month',p_as_of_date)::date) AS period;

  RETURN app_private.owner_available_withdrawal_for_status(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,p_as_of_date,v_period_status);
END;
$function$;

CREATE FUNCTION public.get_owner_account_snapshot(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_period_start date, p_period_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_as_of_date date;
  v_first_period date;
  v_queue jsonb;
  v_pending_from date;
  v_last_month_pending_from date;
  v_ledger jsonb;
  v_last_month_status text;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT app_private.can_read_finance_property(
      p_organization_id,p_property_id
    ) THEN
    RAISE EXCEPTION 'owner_account_snapshot_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL
    OR p_period_end < p_period_start
    OR p_period_start <> pg_catalog.date_trunc('month', p_period_start)::date
    OR p_period_end <> pg_catalog.date_trunc('month', p_period_end)::date THEN
    RAISE EXCEPTION 'owner_account_snapshot_period_invalid' USING ERRCODE = '22023';
  END IF;
  v_as_of_date := (p_period_end + interval '1 month - 1 day')::date;

  SELECT min(period.month_start) INTO v_first_period
  FROM public.owner_balance_periods AS period
  WHERE period.organization_id = p_organization_id AND period.property_id = p_property_id
    AND period.owner_person_id = p_owner_person_id AND period.currency = p_currency;

  -- One read covers all three answers. Each answer below keeps its own first day.
  SELECT
    coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(queue) - 'position' ORDER BY queue.position)
      FILTER (WHERE queue.event_date >= p_period_start), '[]'::jsonb),
    min(queue.event_date) FILTER (WHERE queue.allocation_state <> 'allocated'),
    min(queue.event_date) FILTER (WHERE queue.allocation_state <> 'allocated'
      AND queue.event_date >= least(p_period_end, v_first_period))
  INTO v_queue, v_pending_from, v_last_month_pending_from
  FROM public.get_owner_event_allocation_queue(
    p_organization_id,p_property_id,p_currency,
    least(p_period_start, v_first_period), v_as_of_date
  ) WITH ORDINALITY AS queue(source_type, source_id, source_line_id, event_date,
    gross_signed_amount, allocation_state, remediation_code, remediation_detail,
    allocation_set_id, position);

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ledger)
    ORDER BY ledger.month_start, ledger.component), '[]'::jsonb)
  INTO v_ledger
  FROM app_private.owner_balance_ledger_rows(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,
    p_period_start,p_period_end,v_pending_from
  ) AS ledger;

  SELECT DISTINCT ledger.period_status INTO v_last_month_status
  FROM app_private.owner_balance_ledger_rows(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,
    p_period_end,p_period_end,v_last_month_pending_from
  ) AS ledger;

  RETURN pg_catalog.jsonb_build_object(
    'queue', v_queue,
    'ledger', v_ledger,
    'capacity', app_private.owner_available_withdrawal_for_status(
      p_organization_id,p_property_id,p_owner_person_id,p_currency,v_as_of_date,v_last_month_status)
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.owner_balance_ledger_rows(uuid,uuid,uuid,public.currency_code,date,date,date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.owner_available_withdrawal_for_status(uuid,uuid,uuid,public.currency_code,date,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_owner_account_snapshot(uuid,uuid,uuid,public.currency_code,date,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_owner_account_snapshot(uuid,uuid,uuid,public.currency_code,date,date) TO authenticated;
