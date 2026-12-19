-- Atomic receipt corrections during statement review, without posting unrelated pending sources.
CREATE FUNCTION public.correct_owner_contribution_for_review(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_cash_event_id uuid, p_event_date date,
  p_amount numeric, p_expected_amount numeric, p_expected_event_date date,
  p_reason text, p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_original public.owner_cash_events%ROWTYPE;
  v_payload jsonb;
  v_replay jsonb;
  v_claim record;
  v_result jsonb;
  v_reversal jsonb;
  v_replacement jsonb;
  v_month date;
  v_owner uuid;
  v_cash_before numeric;
  v_key text := pg_catalog.btrim(p_idempotency_key);
  v_reason text := pg_catalog.btrim(p_reason);
  v_reference text;
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  SELECT * INTO v_original FROM public.owner_cash_events
    WHERE organization_id = p_organization_id AND id = p_cash_event_id;
  IF v_actor IS NULL OR p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR v_original.id IS NULL
    OR v_original.property_id IS DISTINCT FROM p_property_id
    OR v_original.owner_person_id IS DISTINCT FROM p_owner_person_id
    OR v_original.currency <> 'USD'
    OR v_original.event_type <> 'owner_contribution'
    OR app_private.can_access_property(p_organization_id, v_original.property_id, 'finance.correct_records') IS NOT TRUE
    OR app_private.can_access_property(p_organization_id, v_original.property_id, 'finance.record_payments') IS NOT TRUE THEN
    RAISE EXCEPTION 'owner_contribution_correction_forbidden' USING ERRCODE = '42501';
  END IF;
  IF app_private.current_privileged_email_step_up_satisfied(p_organization_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'privileged_email_step_up_required' USING ERRCODE='42501';
  END IF;
  -- Legacy receipts stored the visible reference in reason. Retain the full
  -- note in reason even when it exceeds the reference column's 240 characters.
  v_reference := CASE WHEN v_original.corrects_event_id IS NULL
    AND length(coalesce(v_original.reference,v_original.reason))<=240
    THEN coalesce(v_original.reference,v_original.reason) ELSE v_original.reference END;
  IF p_expected_amount IS NULL OR p_expected_event_date IS NULL
    OR p_event_date IS NULL OR v_key IS NULL OR length(v_key) NOT BETWEEN 8 AND 120
    OR v_reason IS NULL OR length(v_reason) NOT BETWEEN 8 AND 500
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999.99
    OR p_amount <> round(p_amount,2) OR p_amount::text IN ('NaN','Infinity','-Infinity')
    OR length(v_reference) > 240 THEN
    RAISE EXCEPTION 'owner_contribution_correction_inputs_invalid' USING ERRCODE = '22023';
  END IF;
  v_payload := jsonb_build_object('cashEventId', p_cash_event_id,
    'newDate', p_event_date, 'amount', p_amount, 'reference', v_reference, 'reason', v_reason,
    'propertyId',p_property_id,'ownerId',p_owner_person_id,'expectedAmount',p_expected_amount,'expectedDate',p_expected_event_date);
  v_replay := app_private.get_financial_idempotency_replay(
    p_organization_id, 'correct_owner_contribution_for_review', v_key, v_actor, v_payload);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  IF v_original.amount IS DISTINCT FROM p_expected_amount
    OR v_original.event_date IS DISTINCT FROM p_expected_event_date THEN
    RAISE EXCEPTION 'owner_contribution_changed' USING ERRCODE='40001';
  END IF;
  IF p_event_date = v_original.event_date AND p_amount = v_original.amount THEN
    RAISE EXCEPTION 'owner_contribution_unchanged' USING ERRCODE = '22023';
  END IF;
  IF greatest(p_event_date, v_original.event_date) > app_private.rent_business_date(p_organization_id) THEN
    RAISE EXCEPTION 'owner_contribution_date_in_future' USING ERRCODE = '22023';
  END IF;
  -- Take both month locks before any lifecycle or source-row lock.
  FOR v_month IN SELECT DISTINCT date_trunc('month', d)::date
    FROM (VALUES (p_event_date),(v_original.event_date)) dates(d) ORDER BY 1 LOOP
    PERFORM app_private.lock_property_financial_month(
      p_organization_id,v_original.property_id,v_original.currency,v_month);
  END LOOP;
  FOR v_owner IN SELECT person_id FROM (
    SELECT v_original.owner_person_id person_id
    UNION SELECT person_id FROM public.property_owners WHERE organization_id=p_organization_id AND property_id=v_original.property_id
    UNION SELECT owner_person_id FROM public.owner_component_movements WHERE organization_id=p_organization_id AND property_id=v_original.property_id
    UNION SELECT owner_person_id FROM public.owner_cash_events WHERE organization_id=p_organization_id AND property_id=v_original.property_id
    UNION SELECT owner_person_id FROM public.property_withdrawals WHERE organization_id=p_organization_id AND property_id=v_original.property_id
    UNION SELECT from_owner_person_id FROM public.owner_component_transfer_instructions WHERE organization_id=p_organization_id AND property_id=v_original.property_id
    UNION SELECT to_owner_person_id FROM public.owner_component_transfer_instructions WHERE organization_id=p_organization_id AND property_id=v_original.property_id
  ) owners WHERE person_id IS NOT NULL ORDER BY person_id LOOP
    PERFORM app_private.lock_owner_balance_lifecycle(p_organization_id,v_original.property_id,v_owner,v_original.currency);
  END LOOP;
  SELECT * INTO STRICT v_claim FROM app_private.claim_financial_idempotency(
    p_organization_id,'correct_owner_contribution_for_review',v_key,v_actor,v_payload);
  IF v_claim.is_replay THEN RETURN v_claim.result_ids; END IF;
  SELECT * INTO STRICT v_original FROM public.owner_cash_events
    WHERE organization_id=p_organization_id AND id=p_cash_event_id FOR UPDATE;
  IF v_original.reversal_of_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.owner_cash_events WHERE organization_id=p_organization_id AND reversal_of_id=p_cash_event_id
  ) THEN RAISE EXCEPTION 'owner_contribution_already_reversed' USING ERRCODE='23514'; END IF;
  IF v_original.amount IS DISTINCT FROM p_expected_amount
    OR v_original.event_date IS DISTINCT FROM p_expected_event_date THEN
    RAISE EXCEPTION 'owner_contribution_changed' USING ERRCODE='40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_cash_events e
    WHERE e.organization_id=p_organization_id AND e.property_id=v_original.property_id
      AND e.owner_person_id=v_original.owner_person_id AND e.currency=v_original.currency
      AND e.event_type='owner_contribution' AND e.reversal_of_id IS NULL
      AND e.event_date=p_event_date AND e.amount=p_amount AND e.id<>p_cash_event_id
      AND (e.unit_id IS NULL OR v_original.unit_id IS NULL OR e.unit_id=v_original.unit_id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_cash_events r
        WHERE r.organization_id=e.organization_id AND r.reversal_of_id=e.id)
  ) THEN RAISE EXCEPTION 'owner_contribution_duplicate' USING ERRCODE='23505'; END IF;
  PERFORM app_private.lock_open_property_financial_month(
    p_organization_id,v_original.property_id,v_original.currency,v_original.event_date);
  PERFORM app_private.lock_open_property_financial_month(
    p_organization_id,v_original.property_id,v_original.currency,p_event_date);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods WHERE organization_id=p_organization_id
    AND property_id=v_original.property_id AND owner_person_id=v_original.owner_person_id
    AND currency=v_original.currency AND status='closed'
    AND month_start>=date_trunc('month',least(p_event_date,v_original.event_date))::date
  ) THEN RAISE EXCEPTION 'owner_contribution_owner_period_closed' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app_private.validate_owner_roster_on_date(
    p_organization_id,v_original.property_id,p_event_date) WHERE owner_person_id=v_original.owner_person_id
  ) THEN RAISE EXCEPTION 'owner_contribution_owner_mismatch' USING ERRCODE='23514'; END IF;
  -- Statement review changes only this receipt. Pending fees and distributions
  -- remain pending; allocation of the reversal still enforces source consumption.
  SELECT coalesce(sum(signed_amount),0) INTO v_cash_before FROM public.owner_component_movements
    WHERE organization_id=p_organization_id AND property_id=v_original.property_id
      AND owner_person_id=v_original.owner_person_id AND currency=v_original.currency AND component='ips_held_owner_cash';
  -- allocate_owner_event rejects any active consumer of the original source.
  -- Do not release, replace or reassign those consumers' reservations.
  PERFORM set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
  INSERT INTO public.owner_cash_events(organization_id,property_id,owner_person_id,currency,event_type,
    event_date,amount,reason,reference,idempotency_key,payload_hash,created_by,reversal_of_id)
  VALUES(p_organization_id,v_original.property_id,v_original.owner_person_id,v_original.currency,'owner_contribution',
    v_original.event_date,-v_original.amount,v_original.reason,v_original.reference,
    'contribution-reversal:'||v_claim.request_id::text,app_private.canonical_financial_payload_hash(v_payload),v_actor,p_cash_event_id)
  RETURNING jsonb_build_object('id',id) INTO v_reversal;
  PERFORM public.allocate_owner_event(p_organization_id,'reversal',(v_reversal->>'id')::uuid,
    'contribution-reversal:'||v_claim.request_id::text);
  v_replacement:=app_private.record_corrected_owner_contribution(p_organization_id,v_original.property_id,
    v_original.owner_person_id,v_original.currency,'owner_contribution',p_event_date,p_amount,
    v_original.reason,'contribution-replacement:'||v_claim.request_id::text,v_reference,p_cash_event_id);
  IF (SELECT coalesce(sum(signed_amount),0) FROM public.owner_component_movements
    WHERE organization_id=p_organization_id AND property_id=v_original.property_id
      AND owner_person_id=v_original.owner_person_id AND currency=v_original.currency AND component='ips_held_owner_cash'
  ) IS DISTINCT FROM (v_cash_before - v_original.amount + p_amount) THEN
    RAISE EXCEPTION 'owner_contribution_correction_cash_changed' USING ERRCODE='23514';
  END IF;
  IF EXISTS (WITH daily AS (
    SELECT effective_date d,signed_amount amount FROM public.owner_opening_balance_entries
      WHERE organization_id=p_organization_id AND property_id=v_original.property_id
        AND owner_person_id=v_original.owner_person_id AND currency=v_original.currency AND component='ips_held_owner_cash'
    UNION ALL SELECT event_date,signed_amount FROM public.owner_component_movements
      WHERE organization_id=p_organization_id AND property_id=v_original.property_id
        AND owner_person_id=v_original.owner_person_id AND currency=v_original.currency AND component='ips_held_owner_cash'
  ), totals AS (SELECT d,sum(amount) amount FROM daily GROUP BY d), running AS (
    SELECT d,sum(amount) OVER (ORDER BY d) balance FROM totals
  ) SELECT 1 FROM running WHERE d>=least(p_event_date,v_original.event_date) AND balance<0) THEN
    RAISE EXCEPTION 'owner_contribution_date_would_underfund_owner_cash' USING ERRCODE='23514';
  END IF;
  v_result:=jsonb_build_object('originalId',p_cash_event_id,'replacementId',v_replacement->>'owner_cash_event_id',
    'reversalId',v_reversal->>'id','oldDate',v_original.event_date,'newDate',p_event_date,
    'oldAmount',v_original.amount,'newAmount',p_amount,
    'oldReference',CASE WHEN v_original.corrects_event_id IS NOT NULL THEN v_original.reference ELSE coalesce(v_original.reference,v_original.reason) END,
    'reference',v_reference);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)
  VALUES(p_organization_id,v_actor,'owner_contribution_correction',p_cash_event_id,'corrected',v_result||jsonb_build_object('reason',v_reason));
  PERFORM app_private.complete_financial_idempotency(v_claim.request_id,p_organization_id,v_actor,v_result);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.correct_owner_contribution_for_review(uuid,uuid,uuid,uuid,date,numeric,numeric,date,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.correct_owner_contribution_for_review(uuid,uuid,uuid,uuid,date,numeric,numeric,date,text,text) TO authenticated;


-- Serialize the duplicate check with the canonical recorder and corrections.
-- Distinct, explicitly attributed units can receive equal payments on one day.
CREATE FUNCTION public.record_owner_contribution_checked(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_event_date date, p_amount numeric,
  p_reason text, p_idempotency_key text, p_unit_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF (SELECT auth.uid()) IS NULL
    OR p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR app_private.can_access_property(
    p_organization_id,p_property_id,'finance.record_payments') IS NOT TRUE THEN
    RAISE EXCEPTION 'owner_contribution_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_currency IS DISTINCT FROM 'USD'::public.currency_code
    OR p_event_date IS NULL OR p_amount IS NULL OR p_amount<=0
    OR p_amount>999999999999.99 OR p_amount<>round(p_amount,2)
    OR p_amount::text IN ('NaN','Infinity','-Infinity')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
    OR p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'owner_contribution_inputs_invalid' USING ERRCODE='22023';
  END IF;
  -- Preserve the canonical command's payload/key verification on a retry,
  -- including retries after a close or later correction of the original.
  IF EXISTS (SELECT 1 FROM public.owner_cash_events e
    WHERE e.organization_id=p_organization_id AND e.idempotency_key=btrim(p_idempotency_key)) THEN
    RETURN public.record_owner_contribution(p_organization_id,p_property_id,p_owner_person_id,
      p_currency,p_event_date,p_amount,p_reason,p_idempotency_key,p_unit_id);
  END IF;
  IF p_event_date>app_private.rent_business_date(p_organization_id) THEN
    RAISE EXCEPTION 'owner_contribution_date_in_future' USING ERRCODE='22023';
  END IF;
  PERFORM app_private.lock_owner_balance_mutation(
    p_organization_id,p_property_id,p_owner_person_id,p_currency,p_event_date);
  IF EXISTS (SELECT 1 FROM public.owner_cash_events e
    WHERE e.organization_id=p_organization_id AND e.property_id=p_property_id
      AND e.owner_person_id=p_owner_person_id AND e.currency=p_currency
      AND e.event_type='owner_contribution' AND e.reversal_of_id IS NULL
      AND e.event_date=p_event_date AND e.amount=p_amount
      AND e.idempotency_key<>btrim(p_idempotency_key)
      AND (e.unit_id IS NULL OR p_unit_id IS NULL OR e.unit_id=p_unit_id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_cash_events r
        WHERE r.organization_id=e.organization_id AND r.reversal_of_id=e.id)
  ) THEN RAISE EXCEPTION 'owner_contribution_duplicate' USING ERRCODE='23505'; END IF;
  RETURN public.record_owner_contribution(p_organization_id,p_property_id,p_owner_person_id,
    p_currency,p_event_date,p_amount,p_reason,p_idempotency_key,p_unit_id);
END;
$$;
REVOKE ALL ON FUNCTION public.record_owner_contribution_checked(uuid,uuid,uuid,public.currency_code,date,numeric,text,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_owner_contribution_checked(uuid,uuid,uuid,public.currency_code,date,numeric,text,text,uuid)
  TO authenticated;

-- Use the existing deferred refresh: it rebuilds only existing open snapshots,
-- keeps pending sources pending and retains stale state when review is needed.
CREATE OR REPLACE TRIGGER request_owner_draft_refresh
AFTER INSERT ON public.owner_event_allocation_sets
FOR EACH ROW WHEN (NEW.source_type IN ('tenant_rent_receipt','owner_direct_rent_receipt',
  'management_fee_occurrence','owner_paid_cost','owner_invoice_payment','reversal','owner_contribution'))
EXECUTE FUNCTION app_private.request_owner_draft_refresh();
