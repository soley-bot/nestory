-- Derived status only: no saved period, closed revision, or publication is changed.
DO $guard$ BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.get_owner_balance_ledger(uuid,uuid,uuid,public.currency_code,date,date)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
    <> 'a8a9aa93eb6f4b58ae20b1f6d8ed6dfebc037a130cf23fe8da99425d0a2bea00' THEN RAISE EXCEPTION 'owner_balance_ledger definition drift'; END IF;
END; $guard$;

CREATE OR REPLACE FUNCTION public.get_owner_balance_ledger(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency currency_code, p_period_start date, p_period_end date)
 RETURNS TABLE(period_id uuid, month_start date, period_status text, component owner_balance_component, opening_amount text, movement_amount text, closing_amount text, available_withdrawal text, input_watermark text, input_hash text, blocked_reason_code text, blocked_reason_detail jsonb)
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
  SELECT
    period.id,
    period.month_start,
    CASE WHEN period.status='ready' AND v_pending_from < period.month_start+interval '1 month' THEN 'stale'::text ELSE period.status END,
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
    CASE WHEN held.closing_amount IS NULL OR (period.status='ready' AND v_pending_from < period.month_start+interval '1 month') THEN NULL ELSE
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
END;
$function$
