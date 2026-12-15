-- Let finance staff correct who collects one issued rent bill while nothing has
-- been collected on it. The lease billing rule is not changed: the bill keeps
-- its own route, which only decides whether staff record a payment received by
-- the company or confirm that the owner received the rent.
CREATE FUNCTION public.correct_unpaid_rent_bill_collection_route(
  p_organization_id uuid, p_invoice_id uuid, p_expected_route text,
  p_new_route text, p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_invoice public.tenant_invoices%ROWTYPE;
  v_balance public.tenant_invoice_balances%ROWTYPE;
  v_payload jsonb; v_replay jsonb; v_claim record; v_result jsonb;
  v_branch uuid; v_month date;
BEGIN
  SELECT * INTO v_invoice FROM public.tenant_invoices
    WHERE organization_id=p_organization_id AND id=p_invoice_id;
  IF v_actor IS NULL OR v_invoice.id IS NULL THEN
    RAISE EXCEPTION 'rent_bill_route_correction_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.begin_finance_property_authority(p_organization_id,v_invoice.property_id,'finance.correct_records');
  IF NOT app_private.current_privileged_email_step_up_satisfied(p_organization_id) THEN
    RAISE EXCEPTION 'privileged_email_step_up_required' USING ERRCODE='42501';
  END IF;
  IF p_expected_route IS NULL OR p_new_route IS NULL
    OR p_expected_route NOT IN ('through_ips','direct_to_owner')
    OR p_new_route NOT IN ('through_ips','direct_to_owner')
    OR p_expected_route = p_new_route
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 8 AND 500
    OR length(btrim(coalesce(p_idempotency_key,''))) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'rent_bill_route_correction_invalid' USING ERRCODE='22023';
  END IF;
  v_payload := jsonb_build_object('invoiceId',p_invoice_id,'expectedRoute',p_expected_route,
    'newRoute',p_new_route,'reason',btrim(p_reason));
  v_replay := app_private.get_financial_idempotency_replay(p_organization_id,'correct_unpaid_rent_bill_collection_route',btrim(p_idempotency_key),v_actor,v_payload);
  IF v_replay IS NOT NULL THEN
    PERFORM app_private.set_finance_branch_authority_context(p_organization_id,NULL,'finance.correct_records',false);
    RETURN v_replay;
  END IF;
  -- Same key as the checked void, so a void and a route correction of one bill
  -- cannot interleave.
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','tenant_invoice_correction_v1',p_organization_id::text,p_invoice_id::text),0));
  SELECT * INTO STRICT v_invoice FROM public.tenant_invoices
    WHERE organization_id=p_organization_id AND id=p_invoice_id FOR UPDATE;
  SELECT * INTO STRICT v_claim FROM app_private.claim_financial_idempotency(p_organization_id,'correct_unpaid_rent_bill_collection_route',btrim(p_idempotency_key),v_actor,v_payload);
  IF v_claim.is_replay THEN
    PERFORM app_private.set_finance_branch_authority_context(p_organization_id,NULL,'finance.correct_records',false);
    RETURN v_claim.result_ids;
  END IF;
  -- Payments and owner confirmations lock the bill row FOR SHARE before they
  -- write, so the balance read below cannot miss a concurrent collection.
  PERFORM 1 FROM public.tenant_invoice_payments
    WHERE organization_id=p_organization_id AND invoice_id=p_invoice_id FOR UPDATE;
  PERFORM 1 FROM public.owner_collection_confirmations
    WHERE organization_id=p_organization_id AND invoice_id=p_invoice_id FOR UPDATE;
  IF v_invoice.lifecycle <> 'issued' OR v_invoice.voided_at IS NOT NULL
    OR v_invoice.lease_id IS NULL OR v_invoice.total_amount <= 0 THEN
    RAISE EXCEPTION 'rent_bill_route_not_correctable' USING ERRCODE='23514';
  END IF;
  IF v_invoice.collection_route IS DISTINCT FROM p_expected_route THEN
    RAISE EXCEPTION 'rent_bill_route_sources_changed' USING ERRCODE='40001';
  END IF;
  SELECT * INTO STRICT v_balance FROM public.tenant_invoice_balances
    WHERE organization_id=p_organization_id AND id=p_invoice_id;
  IF v_balance.paid_through_ips <> 0 OR v_balance.collected_by_owner <> 0
    OR coalesce(v_balance.deposit_settled_amount,0) <> 0 THEN
    RAISE EXCEPTION 'rent_bill_route_already_collected' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_close_series s
    WHERE s.organization_id=p_organization_id AND s.property_id=v_invoice.property_id
      AND s.currency=v_invoice.currency AND s.current_closed_revision_id IS NOT NULL
      AND s.month_start>=date_trunc('month',v_invoice.billing_period_start)::date) THEN
    RAISE EXCEPTION 'rent_bill_route_month_closed' USING ERRCODE='55000';
  END IF;
  -- The company month lock is not checked by the row triggers and no ledger row
  -- is written here, so check it for the bill's own dates.
  SELECT branch_id INTO v_branch FROM public.properties
    WHERE organization_id=p_organization_id AND id=v_invoice.property_id;
  FOR v_month IN SELECT DISTINCT date_trunc('month',d)::date
    FROM unnest(ARRAY[v_invoice.billing_period_start,v_invoice.issue_date]) d ORDER BY 1
  LOOP
    -- Takes the month gate first, so a lock set at the same time waits or wins.
    IF app_private.is_financial_month_locked(p_organization_id,v_branch,v_month) THEN
      RAISE EXCEPTION 'rent_bill_route_month_closed' USING ERRCODE='55000';
    END IF;
  END LOOP;
  -- The row triggers on tenant_invoices apply the financial write fence.
  UPDATE public.tenant_invoices SET collection_route=p_new_route
    WHERE organization_id=p_organization_id AND id=p_invoice_id;
  v_result := jsonb_build_object('invoice_id',p_invoice_id,'action','collection_route',
    'previous_route',p_expected_route,'collection_route',p_new_route);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
  VALUES(p_organization_id,v_actor,'tenant_invoice',p_invoice_id,'corrected_collection_route',
    jsonb_build_object('collectionRoute',p_expected_route),
    jsonb_build_object('collectionRoute',p_new_route,'reason',btrim(p_reason)));
  PERFORM app_private.complete_financial_idempotency(v_claim.request_id,p_organization_id,v_actor,v_result);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.correct_unpaid_rent_bill_collection_route(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.correct_unpaid_rent_bill_collection_route(uuid,uuid,text,text,text,text) TO authenticated;
