-- Prepare a review copy from the existing monthly sources. Publishing and
-- locking remain separate commands.
CREATE FUNCTION public.prepare_pilot_owner_statement_draft(
  p_organization_id uuid,p_property_id uuid,p_owner_person_id uuid,p_month_start date,p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
END; $$;
ALTER FUNCTION public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text) TO authenticated;
