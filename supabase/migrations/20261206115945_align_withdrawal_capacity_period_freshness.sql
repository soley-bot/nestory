-- Keep cash availability and the owner-month display on the same derived status.
DO $guard$ BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.get_owner_available_withdrawal(uuid,uuid,uuid,public.currency_code,date)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
    <> '563ddc2c831c4ff779754081a3a785f76254f10e188cb8ba5482729ae678eb38' THEN RAISE EXCEPTION 'owner_withdrawal_capacity definition drift'; END IF;
END; $guard$;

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

  RETURN v_result || pg_catalog.jsonb_build_object(
    'status', v_status,
    'period_status', v_period_status,
    'available_withdrawal', CASE WHEN v_status = 'available'
      THEN v_result->'available_withdrawal' ELSE 'null'::jsonb END
  );
END;
$function$
;
