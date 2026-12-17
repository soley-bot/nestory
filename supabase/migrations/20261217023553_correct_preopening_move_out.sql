BEGIN;

-- A move-out review can correct a single departed tenant who left before the
-- opening of the books. Original end events and void bill references remain
-- historical evidence. No tenant, deposit or owner settlement is performed.
CREATE FUNCTION public.correct_preopening_move_out(
  p_organization_id uuid, p_flag_id uuid, p_expected_date date, p_new_date date, p_reason text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_reason text := btrim(p_reason);
  v_floor date;
  v_flag public.finance_entry_flags%ROWTYPE;
  v_event public.lease_lifecycle_events%ROWTYPE;
  v_lease public.leases%ROWTYPE;
  v_term public.lease_terms%ROWTYPE;
  v_occ public.lease_occupancies%ROWTYPE;
  v_party public.lease_parties%ROWTYPE;
  v_member public.lease_occupancy_participants%ROWTYPE;
  v_term_id uuid := gen_random_uuid();
  v_occ_id uuid := gen_random_uuid();
  v_party_id uuid := gen_random_uuid();
  v_member_id uuid := gen_random_uuid();
  v_prior_context text := current_setting('app.lease_history_write_context',true);
  v_payload jsonb;
  v_replay jsonb;
  v_claim record;
  v_op constant text := 'correct_preopening_move_out';
BEGIN
  IF v_actor IS NULL OR p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN
    RAISE EXCEPTION 'Pilot operator required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_flag FROM public.finance_entry_flags
    WHERE organization_id=p_organization_id AND id=p_flag_id AND source_type='lease_lifecycle_event';
  IF NOT FOUND OR v_flag.property_id IS NULL OR v_flag.unit_id IS NULL THEN
    RAISE EXCEPTION 'Move-out question not found' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_property_permission(p_organization_id,v_flag.property_id,'leases.close');
  PERFORM app_private.assert_property_permission(p_organization_id,v_flag.property_id,'leases.change_terms');
  PERFORM app_private.assert_property_permission(p_organization_id,v_flag.property_id,'finance.correct_records');
  PERFORM app_private.assert_property_permission(p_organization_id,v_flag.property_id,'finance.view');
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  SELECT financial_start_date INTO v_floor FROM app_private.financial_write_controls
    WHERE organization_id=p_organization_id;
  IF v_floor IS NULL OR p_expected_date IS NULL OR NOT isfinite(p_expected_date)
      OR v_flag.booked_date IS DISTINCT FROM p_expected_date
      OR p_expected_date < v_floor OR p_expected_date > app_private.rent_business_date(p_organization_id,statement_timestamp())
      OR p_new_date IS NULL OR NOT isfinite(p_new_date) OR p_new_date >= v_floor
      OR v_reason IS NULL OR length(v_reason) NOT BETWEEN 8 AND 500 THEN
    RAISE EXCEPTION 'Check the original end, pre-opening move-out date and reason' USING ERRCODE='22023';
  END IF;
  v_payload := jsonb_build_object('flagId',p_flag_id,'sourceId',v_flag.source_id,
    'originalDate',p_expected_date,'newDate',p_new_date,'reason',v_reason);
  v_replay := app_private.get_financial_idempotency_replay(p_organization_id,v_op,p_flag_id::text,v_actor,v_payload);
  IF v_replay IS NOT NULL THEN RETURN (v_replay->>'termId')::uuid; END IF;

  SELECT * INTO v_event FROM public.lease_lifecycle_events
    WHERE organization_id=p_organization_id AND id=v_flag.source_id AND transition='end'
      AND to_status='ended' AND effective_date=p_expected_date;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lease end changed' USING ERRCODE='40001'; END IF;
  SELECT * INTO v_term FROM public.lease_terms
    WHERE organization_id=p_organization_id AND lease_id=v_event.lease_id AND id=v_event.term_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Term changed' USING ERRCODE='40001'; END IF;

  -- Check the original affected periods even though the replacement is wholly
  -- before opening. Concurrent identical submissions share the flag claim.
  PERFORM app_private.lock_open_lease_term_periods(p_organization_id,v_flag.property_id,
    v_term.rent_currency,v_floor,p_expected_date);
  SELECT * INTO STRICT v_claim FROM app_private.claim_financial_idempotency(
    p_organization_id,v_op,p_flag_id::text,v_actor,v_payload);
  IF v_claim.is_replay THEN RETURN (v_claim.result_ids->>'termId')::uuid; END IF;
  PERFORM 1 FROM public.finance_entry_flags f WHERE f.organization_id=p_organization_id
    AND f.id=v_flag.id AND f.status='open' AND NOT f.day_unknown AND f.source_type='lease_lifecycle_event'
    AND f.source_id=v_event.id AND f.property_id=v_flag.property_id AND f.unit_id=v_flag.unit_id
    AND f.booked_date=p_expected_date FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Question changed' USING ERRCODE='40001'; END IF;

  SELECT * INTO v_lease FROM public.leases l WHERE l.organization_id=p_organization_id
    AND l.id=v_event.lease_id AND l.status='ended' AND l.archived_at IS NULL
    AND l.property_id=v_flag.property_id AND l.unit_id=v_flag.unit_id AND l.primary_tenant_person_id IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lease changed' USING ERRCODE='40001'; END IF;
  PERFORM 1 FROM public.lease_lifecycle_events e WHERE e.id=v_event.id AND e=v_event FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'End event changed' USING ERRCODE='40001'; END IF;
  PERFORM 1 FROM public.lease_terms t WHERE t.id=v_term.id AND t=v_term AND t.archived_at IS NULL
    AND t.status='terminated' AND t.authority_kind='authoritative' AND t.end_date=p_expected_date
    AND t.start_date<=p_new_date AND (t.notice_date IS NULL OR t.notice_date<=p_new_date) FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.lease_terms t WHERE t.organization_id=p_organization_id
      AND t.lease_id=v_lease.id AND t.id<>v_term.id
      AND (t.term_sequence>=v_term.term_sequence OR (t.archived_at IS NULL AND t.status<>'superseded'))) THEN
    RAISE EXCEPTION 'Check the terminal lease term' USING ERRCODE='40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods b WHERE b.organization_id=p_organization_id
      AND b.property_id=v_flag.property_id AND b.status='closed' AND b.month_start>=date_trunc('month',v_floor)::date)
    OR EXISTS (SELECT 1 FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
      AND s.property_id=v_flag.property_id AND s.current_closed_revision_id IS NOT NULL
      AND s.month_start>=date_trunc('month',v_floor)::date) THEN
    RAISE EXCEPTION 'Owner period is closed' USING ERRCODE='55000';
  END IF;

  -- Refuse multiple residents, overlapping evidence, and changed dates.
  SELECT * INTO STRICT v_occ FROM public.lease_occupancies o
    WHERE o.organization_id=p_organization_id AND o.lease_id=v_lease.id
      AND o.evidence_state='accepted' AND o.archived_at IS NULL FOR UPDATE;
  SELECT * INTO STRICT v_party FROM public.lease_parties p
    WHERE p.organization_id=p_organization_id AND p.lease_id=v_lease.id
      AND p.evidence_state='accepted' AND p.archived_at IS NULL FOR UPDATE;
  SELECT * INTO STRICT v_member FROM public.lease_occupancy_participants m
    WHERE m.organization_id=p_organization_id AND m.lease_occupancy_id=v_occ.id
      AND m.evidence_state='accepted' FOR UPDATE;
  IF v_occ.id IS DISTINCT FROM v_event.occupancy_id OR v_occ.property_id<>v_flag.property_id OR v_occ.unit_id<>v_flag.unit_id
      OR v_occ.status<>'vacated' OR v_occ.business_lifecycle<>'vacated' OR v_occ.superseded_by_lease_occupancy_id IS NOT NULL
      OR v_occ.actual_move_in_date IS NULL OR v_occ.actual_move_in_date>p_new_date
      OR v_occ.actual_move_out_date IS DISTINCT FROM p_expected_date OR v_occ.notice_date>p_new_date
      OR v_occ.scheduled_move_in_date>p_new_date OR v_occ.scheduled_move_out_date IS NOT NULL
      OR v_party.person_id IS DISTINCT FROM v_lease.primary_tenant_person_id OR v_party.is_primary IS NOT TRUE
      OR v_party.party_role<>'primary_tenant' OR v_party.business_lifecycle<>'ended'
      OR v_party.started_on IS NULL OR v_party.started_on>p_new_date OR v_party.ended_on IS DISTINCT FROM p_expected_date
      OR v_party.superseded_by_lease_party_id IS NOT NULL OR v_member.lease_party_id<>v_party.id
      OR v_member.started_on IS NULL OR v_member.started_on>p_new_date OR v_member.ended_on IS DISTINCT FROM p_expected_date
      OR v_member.business_lifecycle<>'ended' OR v_member.superseded_by_participant_id IS NOT NULL THEN
    RAISE EXCEPTION 'Occupancy evidence does not match the recorded departure' USING ERRCODE='23514';
  END IF;

  -- Lock the old lease's payment parents. A pending deposit with no events,
  -- void bills and fully reversed fees require no new financial entries.
  PERFORM 1 FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id
    AND i.lease_id=v_lease.id ORDER BY i.id FOR UPDATE;
  PERFORM 1 FROM public.lease_deposits d WHERE d.organization_id=p_organization_id
    AND d.lease_id=v_lease.id ORDER BY d.id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id
      AND i.lease_id=v_lease.id AND (i.lifecycle<>'void'
        OR EXISTS (SELECT 1 FROM public.tenant_invoice_payments r WHERE r.invoice_id=i.id)
        OR EXISTS (SELECT 1 FROM public.owner_collection_confirmations c WHERE c.invoice_id=i.id)
        OR EXISTS (SELECT 1 FROM public.deposit_rent_applications a WHERE a.invoice_id=i.id)))
    OR EXISTS (SELECT 1 FROM public.finance_income_items x WHERE x.organization_id=p_organization_id
      AND x.lease_id=v_lease.id AND (x.status<>'void' OR x.amount_received<>0))
    OR EXISTS (SELECT 1 FROM public.lease_deposits d WHERE d.organization_id=p_organization_id AND d.lease_id=v_lease.id
      AND (d.status<>'pending' OR d.received_on IS NOT NULL OR d.returned_on IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.lease_deposit_events e WHERE e.lease_deposit_id=d.id)))
    OR EXISTS (SELECT 1 FROM public.management_fee_occurrences f WHERE f.organization_id=p_organization_id
      AND f.lease_id=v_lease.id AND f.reversal_of_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.management_fee_occurrences r WHERE r.reversal_of_id=f.id
          AND r.organization_id=p_organization_id AND r.lease_id=f.lease_id
          AND r.tenant_invoice_id=f.tenant_invoice_id AND r.currency=f.currency AND r.amount=-f.amount
          AND r.settlement_status='reversed')) THEN
    RAISE EXCEPTION 'Review the existing financial history first' USING ERRCODE='23514';
  END IF;

  -- Never reopen the lease. Only a terminated successor is inserted so the
  -- lease cannot trigger catch-up rent, a new billing rule or a new fee.
  UPDATE public.lease_terms SET status='superseded',updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_term.id;
  INSERT INTO public.lease_terms(
    id,organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
    rent_due_day,payment_frequency,status,notice_date,authority_kind,supersedes_term_id,
    confirmed_at,confirmed_by,created_by,updated_by
  ) VALUES (
    v_term_id,p_organization_id,v_lease.id,v_term.term_sequence+1,v_term.start_date,p_new_date,
    v_term.rent_amount,v_term.rent_currency,v_term.rent_due_day,v_term.payment_frequency,
    'terminated',v_term.notice_date,'authoritative',v_term.id,statement_timestamp(),v_actor,v_actor,v_actor
  );

  PERFORM set_config('app.lease_history_write_context','checked-lease-lifecycle-v1',true);
  UPDATE public.lease_occupancies SET evidence_state='superseded',updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_occ.id;
  INSERT INTO public.lease_occupancies(
    id,organization_id,lease_id,property_id,unit_id,status,scheduled_move_in_date,
    actual_move_in_date,notice_date,actual_move_out_date,evidence_state,business_lifecycle,record_source,
    scheduled_move_in_kind,scheduled_move_in_confidence,scheduled_move_out_kind,scheduled_move_out_confidence,
    actual_move_in_kind,actual_move_in_confidence,actual_move_out_kind,actual_move_out_confidence,
    notice_kind,notice_confidence,supersedes_lease_occupancy_id,correction_reason,
    evidence_recorded_at,evidence_recorded_by,evidence_reason,created_by,updated_by
  ) VALUES (
    v_occ_id,p_organization_id,v_lease.id,v_lease.property_id,v_lease.unit_id,'vacated',v_occ.scheduled_move_in_date,
    v_occ.actual_move_in_date,v_occ.notice_date,p_new_date,'accepted','vacated','operator_confirmed',
    v_occ.scheduled_move_in_kind,v_occ.scheduled_move_in_confidence,v_occ.scheduled_move_out_kind,v_occ.scheduled_move_out_confidence,
    v_occ.actual_move_in_kind,v_occ.actual_move_in_confidence,'known','confirmed',
    v_occ.notice_kind,v_occ.notice_confidence,v_occ.id,v_reason,statement_timestamp(),v_actor,v_reason,v_actor,v_actor
  );
  UPDATE public.lease_occupancies SET superseded_by_lease_occupancy_id=v_occ_id,updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_occ.id;

  UPDATE public.lease_parties SET evidence_state='superseded',updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_party.id;
  INSERT INTO public.lease_parties(
    id,organization_id,lease_id,person_id,party_role,is_primary,started_on,ended_on,
    evidence_state,business_lifecycle,record_source,started_on_kind,started_on_confidence,
    ended_on_kind,ended_on_confidence,supersedes_lease_party_id,correction_reason,
    evidence_recorded_at,evidence_recorded_by,evidence_reason,created_by,updated_by
  ) VALUES (
    v_party_id,p_organization_id,v_lease.id,v_party.person_id,v_party.party_role,true,v_party.started_on,p_new_date,
    'accepted','ended','operator_confirmed',v_party.started_on_kind,v_party.started_on_confidence,
    'known','confirmed',v_party.id,v_reason,statement_timestamp(),v_actor,v_reason,v_actor,v_actor
  );
  UPDATE public.lease_parties SET superseded_by_lease_party_id=v_party_id,updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_party.id;

  UPDATE public.lease_occupancy_participants SET evidence_state='superseded',updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_member.id;
  INSERT INTO public.lease_occupancy_participants(
    id,organization_id,lease_occupancy_id,lease_party_id,started_on,ended_on,
    evidence_state,business_lifecycle,record_source,started_on_kind,started_on_confidence,
    ended_on_kind,ended_on_confidence,supersedes_participant_id,correction_reason,
    evidence_recorded_at,evidence_recorded_by,evidence_reason,created_by,updated_by
  ) VALUES (
    v_member_id,p_organization_id,v_occ_id,v_party_id,v_member.started_on,p_new_date,
    'accepted','ended','operator_confirmed',v_member.started_on_kind,v_member.started_on_confidence,
    'known','confirmed',v_member.id,v_reason,statement_timestamp(),v_actor,v_reason,v_actor,v_actor
  );
  UPDATE public.lease_occupancy_participants SET superseded_by_participant_id=v_member_id,updated_by=v_actor
    WHERE organization_id=p_organization_id AND id=v_member.id;
  PERFORM set_config('app.lease_history_write_context',coalesce(v_prior_context,''),true);

  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
  VALUES (p_organization_id,v_actor,'lease',v_lease.id,'lease_preopening_move_out_corrected',
    jsonb_build_object('eventId',v_event.id,'date',p_expected_date,'termId',v_term.id,
      'occupancyId',v_occ.id,'partyId',v_party.id,'participantId',v_member.id),
    jsonb_build_object('flagId',p_flag_id,'date',p_new_date,'termId',v_term_id,'reason',v_reason,
      'occupancyId',v_occ_id,'partyId',v_party_id,'participantId',v_member_id));
  PERFORM public.clear_finance_entry_flag(p_organization_id,p_flag_id,NULL);
  PERFORM app_private.complete_financial_idempotency(v_claim.request_id,p_organization_id,v_actor,
    jsonb_build_object('termId',v_term_id,'occupancyId',v_occ_id));
  RETURN v_term_id;
END;
$$;
REVOKE ALL ON FUNCTION public.correct_preopening_move_out(uuid,uuid,date,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.correct_preopening_move_out(uuid,uuid,date,date,text) TO authenticated;

COMMIT;
