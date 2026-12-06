-- Pending earlier cash affects later openings, including a saved closed predecessor.
-- Keep allocation explicit and return the existing earlier-month review path.
DO $guard$ BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'app_private.build_owner_close_readiness(uuid,uuid,uuid,public.currency_code,date)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
    <> 'fd9f368a369681b0cebfb7e93f91cedadbb3803561e7d6b8ce54f2728cd95cc7'
  OR encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
    <> '6f9d377dcd1018cc0affd4285f8ba8ec0eed7c2da1b4889b3d89b6450d285cb9'
  THEN RAISE EXCEPTION 'owner_month_pending_predecessor definition drift'; END IF;
END; $guard$;

CREATE OR REPLACE FUNCTION app_private.build_owner_close_readiness(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency currency_code, p_month_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE result jsonb; gaps jsonb; first_month date; pending_month date;
BEGIN
  result:=app_private.build_owner_close_readiness_before_rent_completeness(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,p_month_start);
  gaps:=app_private.owner_month_rent_completeness(p_organization_id,p_property_id,p_currency,p_month_start)->'gaps';
  IF jsonb_array_length(gaps)>0 THEN
    result:=result || jsonb_build_object('is_ready',false,'blockers',(result->'blockers') || gaps);
  END IF;
  SELECT min(p.month_start) INTO first_month FROM public.owner_balance_periods p
  WHERE p.organization_id=p_organization_id AND p.property_id=p_property_id
    AND p.owner_person_id=p_owner_person_id AND p.currency=p_currency;
  IF first_month < p_month_start THEN
    SELECT date_trunc('month',min(q.event_date))::date INTO pending_month
    FROM public.get_owner_event_allocation_queue(p_organization_id,p_property_id,p_currency,
      first_month,p_month_start-1) q WHERE q.allocation_state<>'allocated';
    IF pending_month IS NOT NULL THEN
      result:=result || jsonb_build_object('is_ready',false,'blockers',(result->'blockers') ||
        jsonb_build_array(jsonb_build_object('code','earlier_dependent_period_stale',
          'month_start',pending_month,'reason','source_allocation_incomplete')));
    END IF;
  END IF;
  RETURN result;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prepare_pilot_owner_statement_draft(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_month_start date, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  month_end date := (p_month_start + interval '1 month' - interval '1 day')::date;
  source record;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR auth.uid() IS NULL
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.close_periods') IS NOT TRUE
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.record_payments') IS NOT TRUE THEN
    RAISE EXCEPTION 'owner_balance_generation_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_month_start IS NULL OR extract(day FROM p_month_start)<>1 OR p_idempotency_key IS NULL
    OR length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023';
  END IF;
  IF p_month_start > date_trunc('month',now() AT TIME ZONE 'Asia/Phnom_Penh')::date OR EXISTS (
      SELECT 1 FROM app_private.financial_write_controls w WHERE w.organization_id=p_organization_id AND
        p_month_start < date_trunc('month',w.financial_start_date)::date
    ) THEN RAISE EXCEPTION 'owner_statement_draft_month_invalid' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.property_owners a WHERE a.organization_id=p_organization_id AND a.property_id=p_property_id
        AND a.person_id=p_owner_person_id AND a.archived_at IS NULL AND a.started_on<=month_end
        AND (a.ended_on IS NULL OR a.ended_on>=p_month_start)
    ) THEN RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023'; END IF;
  PERFORM app_private.lock_property_financial_month(p_organization_id,p_property_id,'USD',p_month_start);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
      AND p.property_id=p_property_id AND p.owner_person_id=p_owner_person_id AND p.currency='USD'
      AND p.month_start=p_month_start AND p.status='closed') THEN
    RAISE EXCEPTION 'owner_balance_period_closed' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start)->'blockers') b
    WHERE b->>'code'='earlier_dependent_period_stale') THEN
    RAISE EXCEPTION 'owner_statement_draft_earlier_month_unresolved' USING ERRCODE='23514';
  END IF;
  LOOP
    -- Match the funding order in prepare_owner_distribution_sources. Reread the
    -- queue after each allocation so newly eligible reversals keep their date.
    SELECT q.source_type,q.source_line_id INTO source
    FROM public.get_owner_event_allocation_queue(p_organization_id,p_property_id,'USD',p_month_start,month_end) q
    WHERE q.allocation_state='pending' AND q.allocation_set_id IS NULL
    ORDER BY q.event_date, CASE
      WHEN q.source_type IN ('management_fee_occurrence','owner_paid_cost') THEN 0
      WHEN q.source_type IN ('tenant_rent_receipt','owner_contribution','owner_direct_rent_receipt','security_deposit_receipt') THEN 1
      WHEN q.source_type='reversal' THEN 2
      WHEN q.source_type='owner_invoice_payment' THEN 3
      ELSE 4 END, q.source_type,q.source_line_id
    LIMIT 1;
    EXIT WHEN NOT FOUND;
    PERFORM public.allocate_owner_event(p_organization_id,source.source_type,source.source_line_id,
      'owner-draft:' || auth.uid()::text || ':' || source.source_type || ':' || source.source_line_id::text);
    IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
        AND s.property_id=p_property_id AND s.source_type=source.source_type AND s.source_line_id=source.source_line_id) THEN
      RAISE EXCEPTION 'owner_statement_draft_source_unresolved' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN public.generate_owner_balance_period(p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start,p_idempotency_key);
END; $function$
;
