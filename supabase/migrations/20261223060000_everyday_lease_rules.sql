-- Process rules that stopped everyday lease work, now allowed. How money is
-- added up does not change.
-- 1. A company can be the tenant of a lease that starts. Nobody is recorded as
--    living there, because a company does not live in a unit.
-- 2. A lease can start before its billing rules are set. Rent waits for them.
-- 3. A renewal can start any day from the old end date on, so a gap is fine.
--    Billing for the new period starts with the new period.
-- 4. One tenant can move out and the next move in on the same day.

CREATE OR REPLACE FUNCTION public.transition_lease_lifecycle(p_organization_id uuid, p_lease_id uuid, p_expected_status text, p_expected_occupancy_id uuid, p_transition text, p_effective_date date, p_scheduled_move_out_date date, p_reason text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transition text := lower(trim(coalesce(p_transition, '')));
  v_expected_status text := lower(trim(coalesce(p_expected_status, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_idempotency_key text := trim(coalesce(p_idempotency_key, ''));
  v_lease public.leases%ROWTYPE;
  v_old_occupancy public.lease_occupancies%ROWTYPE;
  v_new_occupancy_id uuid := gen_random_uuid();
  v_new_status text;
  v_new_occupancy_status text;
  v_new_occupancy_lifecycle text;
  v_event public.lease_lifecycle_events%ROWTYPE;
  v_current_term public.lease_terms%ROWTYPE;
  v_term_id uuid;
  v_term_end_date date;
  v_party public.lease_parties%ROWTYPE;
  v_new_party_id uuid;
  v_party_id_map jsonb := '{}'::jsonb;
  v_primary_party_id uuid;
  v_participant public.lease_occupancy_participants%ROWTYPE;
  v_new_participant_id uuid;
  v_new_participant_party_id uuid;
  v_primary_participant_present boolean := false;
  v_primary_tenant_is_company boolean := false;
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  PERFORM app_private.assert_lease_permission(
    p_organization_id,
    p_lease_id,
    CASE WHEN v_transition = 'activate'
      THEN 'leases.activate'::public.organization_permission_key
      ELSE 'leases.close'::public.organization_permission_key
    END
  );

  SELECT event.* INTO v_event
  FROM public.lease_lifecycle_events AS event
  WHERE event.organization_id = p_organization_id
    AND event.idempotency_key = v_idempotency_key;

  IF FOUND THEN
    IF v_event.lease_id IS DISTINCT FROM p_lease_id
      OR v_event.from_status IS DISTINCT FROM v_expected_status
      OR v_event.expected_occupancy_id IS DISTINCT FROM p_expected_occupancy_id
      OR v_event.transition IS DISTINCT FROM v_transition
      OR v_event.effective_date IS DISTINCT FROM p_effective_date
      OR v_event.scheduled_move_out_date IS DISTINCT FROM p_scheduled_move_out_date
      OR v_event.reason IS DISTINCT FROM v_reason THEN
      RAISE EXCEPTION 'Conflicting Lease lifecycle idempotency request'
        USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_idempotency_conflict';
    END IF;

    DELETE FROM app_private.lease_lifecycle_authority_tokens AS token
  WHERE token.backend_pid=pg_catalog.pg_backend_pid()
    AND token.transaction_id=pg_catalog.txid_current()
    AND token.organization_id=p_organization_id
    AND token.lease_id=p_lease_id;

  RETURN jsonb_build_object(
      'eventId', v_event.id,
      'leaseId', v_event.lease_id,
      'occupancyId', v_event.occupancy_id,
      'termId', v_event.term_id,
      'status', v_event.to_status
    );
  END IF;

  IF p_effective_date IS NULL THEN
    RAISE EXCEPTION 'Lifecycle effective date is required'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_effective_date_required';
  END IF;

  IF length(v_reason) < 8 THEN
    RAISE EXCEPTION 'Lifecycle evidence reason is required'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_reason_required';
  END IF;

  IF length(v_idempotency_key) = 0 THEN
    RAISE EXCEPTION 'Lifecycle idempotency key is required'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_idempotency_required';
  END IF;

  SELECT lease.* INTO v_lease
  FROM public.leases AS lease
  WHERE lease.organization_id = p_organization_id
    AND lease.id = p_lease_id
  FOR UPDATE;

  IF NOT FOUND OR v_lease.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Lease not found' USING ERRCODE = '23503';
  END IF;

  IF v_lease.status IS DISTINCT FROM v_expected_status THEN
    RAISE EXCEPTION 'Lease lifecycle changed after this form was opened'
      USING ERRCODE = '40001', DETAIL = 'lease_lifecycle_stale_status';
  END IF;

  v_new_status := CASE v_transition
    WHEN 'activate' THEN 'active'
    WHEN 'give_notice' THEN 'notice_given'
    WHEN 'end' THEN 'ended'
    WHEN 'terminate' THEN 'terminated'
    WHEN 'cancel' THEN 'cancelled'
  END;

  IF v_new_status IS NULL
    OR NOT (
      (v_transition = 'activate' AND v_expected_status = 'draft')
      OR (v_transition = 'give_notice' AND v_expected_status = 'active')
      OR (v_transition = 'end' AND v_expected_status IN ('active', 'notice_given'))
      OR (v_transition = 'terminate' AND v_expected_status IN ('active', 'notice_given'))
      OR (v_transition = 'cancel' AND v_expected_status = 'draft')
    ) THEN
    RAISE EXCEPTION 'Unsupported Lease lifecycle transition'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_transition_invalid';
  END IF;

  IF v_transition = 'give_notice'
    AND (
      p_scheduled_move_out_date IS NULL
      OR p_scheduled_move_out_date < p_effective_date
    ) THEN
    RAISE EXCEPTION 'Notice requires a planned move-out on or after the notice date'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_notice_move_out_required';
  END IF;

  SELECT occupancy.* INTO v_old_occupancy
  FROM public.lease_occupancies AS occupancy
  WHERE occupancy.organization_id = p_organization_id
    AND occupancy.lease_id = p_lease_id
    AND occupancy.id = p_expected_occupancy_id
  FOR UPDATE;

  IF NOT FOUND
    OR v_old_occupancy.evidence_state <> 'accepted'
    OR v_old_occupancy.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Occupancy evidence changed after this form was opened'
      USING ERRCODE = '40001', DETAIL = 'lease_lifecycle_stale_occupancy';
  END IF;

  IF v_old_occupancy.property_id IS DISTINCT FROM v_lease.property_id
    OR v_old_occupancy.unit_id IS DISTINCT FROM v_lease.unit_id THEN
    RAISE EXCEPTION 'Occupancy evidence no longer matches the Lease scope'
      USING ERRCODE = '40001', DETAIL = 'lease_lifecycle_scope_changed';
  END IF;

  IF v_transition IN ('end', 'terminate')
    AND v_old_occupancy.actual_move_in_date IS NOT NULL
    AND p_effective_date < v_old_occupancy.actual_move_in_date THEN
    RAISE EXCEPTION 'Move-out cannot be before confirmed move-in'
      USING ERRCODE = '22023', DETAIL = 'lease_lifecycle_move_out_before_move_in';
  END IF;

  SELECT term.* INTO v_current_term
  FROM public.lease_terms AS term
  WHERE term.organization_id = p_organization_id
    AND term.lease_id = p_lease_id
    AND term.authority_kind = 'authoritative'
    AND term.status NOT IN ('superseded', 'terminated')
    AND term.archived_at IS NULL
  ORDER BY term.term_sequence DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authoritative Lease term not found'
      USING ERRCODE = '23503', DETAIL = 'lease_lifecycle_term_required';
  END IF;

  INSERT INTO app_private.lease_lifecycle_authority_tokens(
    backend_pid,transaction_id,organization_id,lease_id
  ) VALUES (
    pg_catalog.pg_backend_pid(),pg_catalog.txid_current(),
    p_organization_id,p_lease_id
  ) ON CONFLICT DO NOTHING;

  IF v_transition = 'activate' THEN
    v_term_id := public.create_authoritative_lease_term(
      p_organization_id,
      p_lease_id,
      v_current_term.start_date,
      v_current_term.end_date,
      v_current_term.rent_amount,
      v_current_term.rent_currency,
      v_current_term.rent_due_day,
      v_current_term.payment_frequency,
      'active',
      v_current_term.id,
      v_idempotency_key || ':term'
    );
  ELSIF v_transition IN ('end', 'terminate', 'cancel') THEN
    v_term_end_date := CASE
      WHEN v_transition = 'cancel' THEN v_current_term.end_date
      ELSE greatest(
        v_current_term.start_date,
        least(v_current_term.end_date, p_effective_date)
      )
    END;
    INSERT INTO app_private.lease_scope_terminal_recovery_tokens (
      backend_pid,
      transaction_id,
      organization_id,
      lease_id
    )
    VALUES (
      pg_catalog.pg_backend_pid(),
      pg_catalog.txid_current(),
      p_organization_id,
      p_lease_id
    );

    v_term_id := public.create_authoritative_lease_term(
      p_organization_id,
      p_lease_id,
      v_current_term.start_date,
      v_term_end_date,
      v_current_term.rent_amount,
      v_current_term.rent_currency,
      v_current_term.rent_due_day,
      v_current_term.payment_frequency,
      'terminated',
      v_current_term.id,
      v_idempotency_key || ':term'
    );

    DELETE FROM app_private.lease_scope_terminal_recovery_tokens AS recovery
    WHERE recovery.backend_pid = pg_catalog.pg_backend_pid()
      AND recovery.transaction_id = pg_catalog.txid_current()
      AND recovery.organization_id = p_organization_id
      AND recovery.lease_id = p_lease_id;
  ELSE
    v_term_id := v_current_term.id;
  END IF;

  IF v_transition IN ('end', 'terminate', 'cancel') THEN
    UPDATE public.lease_terms AS term
    SET status = 'superseded',
        updated_at = statement_timestamp(),
        updated_by = v_actor_id
    WHERE term.organization_id = p_organization_id
      AND term.lease_id = p_lease_id
      AND term.id <> v_term_id
      AND term.authority_kind = 'authoritative'
      AND term.status NOT IN ('superseded', 'terminated')
      AND term.archived_at IS NULL;
  END IF;

  v_new_occupancy_status := CASE v_transition
    WHEN 'activate' THEN 'occupied'
    WHEN 'give_notice' THEN 'notice_given'
    WHEN 'end' THEN 'vacated'
    WHEN 'terminate' THEN 'vacated'
    WHEN 'cancel' THEN 'cancelled'
  END;
  v_new_occupancy_lifecycle := CASE
    WHEN v_transition = 'cancel' THEN 'cancelled_before_effective'
    ELSE v_new_occupancy_status
  END;

  PERFORM set_config(
    'app.lease_history_write_context',
    'checked-lease-lifecycle-v1',
    true
  );

  UPDATE public.lease_occupancies
  SET
    evidence_state = 'superseded',
    updated_at = statement_timestamp(),
    updated_by = v_actor_id
  WHERE organization_id = p_organization_id
    AND id = v_old_occupancy.id;

  INSERT INTO public.lease_occupancies (
    id, organization_id, lease_id, property_id, unit_id, status,
    scheduled_move_in_date, actual_move_in_date, notice_date,
    scheduled_move_out_date, actual_move_out_date,
    evidence_state, business_lifecycle, record_source,
    scheduled_move_in_kind, scheduled_move_in_confidence,
    scheduled_move_out_kind, scheduled_move_out_confidence,
    actual_move_in_kind, actual_move_in_confidence,
    actual_move_out_kind, actual_move_out_confidence,
    notice_kind, notice_confidence,
    supersedes_lease_occupancy_id, correction_reason,
    evidence_recorded_at, evidence_recorded_by, evidence_reason,
    created_by, updated_by
  ) VALUES (
    v_new_occupancy_id,
    p_organization_id,
    p_lease_id,
    v_lease.property_id,
    v_lease.unit_id,
    v_new_occupancy_status,
    v_old_occupancy.scheduled_move_in_date,
    CASE
      WHEN v_transition = 'activate' THEN p_effective_date
      WHEN v_transition = 'cancel' THEN NULL
      ELSE v_old_occupancy.actual_move_in_date
    END,
    CASE
      WHEN v_transition = 'give_notice' THEN p_effective_date
      WHEN v_transition = 'cancel' THEN NULL
      ELSE v_old_occupancy.notice_date
    END,
    CASE
      WHEN v_transition = 'give_notice' THEN p_scheduled_move_out_date
      ELSE v_old_occupancy.scheduled_move_out_date
    END,
    CASE
      WHEN v_transition IN ('end', 'terminate') THEN p_effective_date
      ELSE NULL
    END,
    'accepted',
    v_new_occupancy_lifecycle,
    'operator_confirmed',
    v_old_occupancy.scheduled_move_in_kind,
    v_old_occupancy.scheduled_move_in_confidence,
    CASE
      WHEN v_transition = 'give_notice' THEN 'known'
      ELSE v_old_occupancy.scheduled_move_out_kind
    END,
    CASE
      WHEN v_transition = 'give_notice' THEN 'confirmed'
      ELSE v_old_occupancy.scheduled_move_out_confidence
    END,
    CASE
      WHEN v_transition = 'activate' THEN 'known'
      WHEN v_transition = 'cancel' THEN 'unknown'
      ELSE v_old_occupancy.actual_move_in_kind
    END,
    CASE
      WHEN v_transition = 'activate' THEN 'confirmed'
      WHEN v_transition = 'cancel' THEN 'unknown'
      ELSE v_old_occupancy.actual_move_in_confidence
    END,
    CASE
      WHEN v_transition IN ('end', 'terminate') THEN 'known'
      WHEN v_transition IN ('activate', 'give_notice') THEN 'open_current'
      ELSE 'unknown'
    END,
    CASE
      WHEN v_transition IN ('activate', 'give_notice', 'end', 'terminate')
        THEN 'confirmed'
      ELSE 'unknown'
    END,
    CASE
      WHEN v_transition = 'give_notice' THEN 'known'
      WHEN v_transition = 'cancel' THEN 'unknown'
      ELSE v_old_occupancy.notice_kind
    END,
    CASE
      WHEN v_transition = 'give_notice' THEN 'confirmed'
      WHEN v_transition = 'cancel' THEN 'unknown'
      ELSE v_old_occupancy.notice_confidence
    END,
    v_old_occupancy.id,
    v_reason,
    statement_timestamp(),
    v_actor_id,
    v_reason,
    v_actor_id,
    v_actor_id
  );

  UPDATE public.lease_occupancies
  SET
    superseded_by_lease_occupancy_id = v_new_occupancy_id,
    updated_at = statement_timestamp(),
    updated_by = v_actor_id
  WHERE organization_id = p_organization_id
    AND id = v_old_occupancy.id;

  IF v_transition <> 'give_notice' THEN
    FOR v_party IN
      SELECT party.*
      FROM public.lease_parties AS party
      WHERE party.organization_id = p_organization_id
        AND party.lease_id = p_lease_id
        AND party.evidence_state = 'accepted'
        AND party.archived_at IS NULL
      ORDER BY party.id
      FOR UPDATE
    LOOP
      v_new_party_id := gen_random_uuid();

      UPDATE public.lease_parties
      SET
        evidence_state = 'superseded',
        updated_at = statement_timestamp(),
        updated_by = v_actor_id
      WHERE organization_id = p_organization_id
        AND id = v_party.id;

      INSERT INTO public.lease_parties (
        id, organization_id, lease_id, person_id, party_role, is_primary,
        started_on, ended_on, evidence_state, business_lifecycle,
        record_source, started_on_kind, started_on_confidence,
        ended_on_kind, ended_on_confidence,
        supersedes_lease_party_id, correction_reason,
        evidence_recorded_at, evidence_recorded_by, evidence_reason,
        created_by, updated_by
      ) VALUES (
        v_new_party_id,
        p_organization_id,
        p_lease_id,
        v_party.person_id,
        v_party.party_role,
        v_party.is_primary,
        CASE
          WHEN v_transition = 'activate' THEN p_effective_date
          WHEN v_transition = 'cancel' THEN NULL
          ELSE v_party.started_on
        END,
        CASE
          WHEN v_transition IN ('end', 'terminate') THEN p_effective_date
          ELSE NULL
        END,
        'accepted',
        CASE
          WHEN v_transition = 'activate' THEN 'effective'
          WHEN v_transition = 'cancel' THEN 'cancelled_before_effective'
          ELSE 'ended'
        END,
        'operator_confirmed',
        CASE
          WHEN v_transition = 'activate' THEN 'known'
          WHEN v_transition = 'cancel' THEN 'unknown'
          ELSE v_party.started_on_kind
        END,
        CASE
          WHEN v_transition = 'activate' THEN 'confirmed'
          WHEN v_transition = 'cancel' THEN 'unknown'
          ELSE v_party.started_on_confidence
        END,
        CASE
          WHEN v_transition IN ('end', 'terminate') THEN 'known'
          WHEN v_transition = 'activate' THEN 'open_current'
          ELSE 'unknown'
        END,
        CASE
          WHEN v_transition IN ('activate', 'end', 'terminate') THEN 'confirmed'
          ELSE 'unknown'
        END,
        v_party.id,
        v_reason,
        statement_timestamp(),
        v_actor_id,
        v_reason,
        v_actor_id,
        v_actor_id
      );

      UPDATE public.lease_parties
      SET
        superseded_by_lease_party_id = v_new_party_id,
        updated_at = statement_timestamp(),
        updated_by = v_actor_id
      WHERE organization_id = p_organization_id
        AND id = v_party.id;

      v_party_id_map := v_party_id_map || jsonb_build_object(
        v_party.id::text,
        v_new_party_id::text
      );

      IF v_party.is_primary AND v_party.party_role = 'primary_tenant' THEN
        v_primary_party_id := v_new_party_id;
      END IF;
    END LOOP;
  ELSE
    SELECT party.id INTO v_primary_party_id
    FROM public.lease_parties AS party
    WHERE party.organization_id = p_organization_id
      AND party.lease_id = p_lease_id
      AND party.evidence_state = 'accepted'
      AND party.is_primary
      AND party.party_role = 'primary_tenant'
    ORDER BY party.created_at DESC
    LIMIT 1;
  END IF;

  FOR v_participant IN
    SELECT participant.*
    FROM public.lease_occupancy_participants AS participant
    WHERE participant.organization_id = p_organization_id
      AND participant.lease_occupancy_id = v_old_occupancy.id
      AND participant.evidence_state = 'accepted'
    ORDER BY participant.id
    FOR UPDATE
  LOOP
    v_new_participant_id := gen_random_uuid();
    v_new_participant_party_id := coalesce(
      (v_party_id_map ->> v_participant.lease_party_id::text)::uuid,
      v_participant.lease_party_id
    );
    v_primary_participant_present :=
      v_primary_participant_present
      OR v_new_participant_party_id = v_primary_party_id;

    UPDATE public.lease_occupancy_participants
    SET
      evidence_state = 'superseded',
      updated_at = statement_timestamp(),
      updated_by = v_actor_id
    WHERE organization_id = p_organization_id
      AND id = v_participant.id;

    INSERT INTO public.lease_occupancy_participants (
      id, organization_id, lease_occupancy_id, lease_party_id,
      started_on, ended_on, evidence_state, business_lifecycle,
      record_source, started_on_kind, started_on_confidence,
      ended_on_kind, ended_on_confidence,
      supersedes_participant_id, correction_reason,
      evidence_recorded_at, evidence_recorded_by, evidence_reason,
      created_by, updated_by
    ) VALUES (
      v_new_participant_id,
      p_organization_id,
      v_new_occupancy_id,
      v_new_participant_party_id,
      CASE
        WHEN v_transition = 'activate' THEN p_effective_date
        ELSE v_participant.started_on
      END,
      CASE
        WHEN v_transition IN ('end', 'terminate') THEN p_effective_date
        ELSE NULL
      END,
      'accepted',
      CASE
        WHEN v_transition IN ('end', 'terminate') THEN 'ended'
        ELSE 'present'
      END,
      'operator_confirmed',
      CASE
        WHEN v_transition = 'activate' THEN 'known'
        ELSE v_participant.started_on_kind
      END,
      CASE
        WHEN v_transition = 'activate' THEN 'confirmed'
        ELSE v_participant.started_on_confidence
      END,
      CASE
        WHEN v_transition IN ('end', 'terminate') THEN 'known'
        ELSE 'open_current'
      END,
      'confirmed',
      v_participant.id,
      v_reason,
      statement_timestamp(),
      v_actor_id,
      v_reason,
      v_actor_id,
      v_actor_id
    );

    UPDATE public.lease_occupancy_participants
    SET
      superseded_by_participant_id = v_new_participant_id,
      updated_at = statement_timestamp(),
      updated_by = v_actor_id
    WHERE organization_id = p_organization_id
      AND id = v_participant.id;
  END LOOP;

  IF v_transition = 'activate' AND NOT v_primary_participant_present THEN
    IF v_primary_party_id IS NULL THEN
      RAISE EXCEPTION 'Accepted primary Tenant relationship not found'
        USING ERRCODE = '23503';
    END IF;

    v_primary_tenant_is_company := EXISTS (
      SELECT 1
      FROM public.lease_parties AS party
      JOIN public.people AS person
        ON person.organization_id = party.organization_id
        AND person.id = party.person_id
      WHERE party.organization_id = p_organization_id
        AND party.id = v_primary_party_id
        AND person.party_type = 'company'
    );

    IF NOT v_primary_tenant_is_company THEN
    INSERT INTO public.lease_occupancy_participants (
      organization_id, lease_occupancy_id, lease_party_id,
      started_on, ended_on, evidence_state, business_lifecycle,
      record_source, started_on_kind, started_on_confidence,
      ended_on_kind, ended_on_confidence,
      correction_reason, evidence_recorded_at, evidence_recorded_by,
      evidence_reason, created_by, updated_by
    ) VALUES (
      p_organization_id,
      v_new_occupancy_id,
      v_primary_party_id,
      p_effective_date,
      NULL,
      'accepted',
      'present',
      'operator_confirmed',
      'known',
      'confirmed',
      'open_current',
      'confirmed',
      v_reason,
      statement_timestamp(),
      v_actor_id,
      v_reason,
      v_actor_id,
      v_actor_id
    );
    END IF;
  END IF;

  PERFORM set_config(
    'app.lease_lifecycle_write_context',
    'checked-lease-lifecycle-v1',
    true
  );

  UPDATE public.leases
  SET
    status = v_new_status,
    updated_at = statement_timestamp(),
    updated_by = v_actor_id
  WHERE organization_id = p_organization_id
    AND id = p_lease_id;

  PERFORM set_config('app.lease_lifecycle_write_context', 'off', true);
  PERFORM set_config('app.lease_history_write_context', 'off', true);

  INSERT INTO public.lease_lifecycle_events (
    organization_id, lease_id, transition, from_status, to_status,
    expected_occupancy_id, occupancy_id, term_id, effective_date,
    scheduled_move_out_date, reason, idempotency_key, created_by
  ) VALUES (
    p_organization_id, p_lease_id, v_transition, v_expected_status,
    v_new_status, p_expected_occupancy_id, v_new_occupancy_id, v_term_id,
    p_effective_date, p_scheduled_move_out_date, v_reason,
    v_idempotency_key, v_actor_id
  )
  RETURNING * INTO v_event;

  INSERT INTO public.activity_logs (
    organization_id, actor_id, entity_type, entity_id, action,
    previous_values, new_values
  ) VALUES (
    p_organization_id,
    v_actor_id,
    'lease',
    p_lease_id,
    'lease_lifecycle_' || v_transition,
    jsonb_build_object(
      'status', v_expected_status,
      'occupancyId', p_expected_occupancy_id
    ),
    jsonb_build_object(
      'status', v_new_status,
      'occupancyId', v_new_occupancy_id,
      'effectiveDate', p_effective_date,
      'scheduledMoveOutDate', p_scheduled_move_out_date,
      'reason', v_reason
    )
  );

  DELETE FROM app_private.lease_lifecycle_authority_tokens AS token
  WHERE token.backend_pid=pg_catalog.pg_backend_pid()
    AND token.transaction_id=pg_catalog.txid_current()
    AND token.organization_id=p_organization_id
    AND token.lease_id=p_lease_id;

  RETURN jsonb_build_object(
    'eventId', v_event.id,
    'leaseId', p_lease_id,
    'occupancyId', v_new_occupancy_id,
    'termId', v_term_id,
    'status', v_new_status
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_lease_activation(p_organization_id uuid, p_lease_id uuid, p_expected_status text, p_expected_occupancy_id uuid, p_activation_date date, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_business_date date;
  v_existing public.lease_activation_schedules%ROWTYPE;
  v_lease public.leases%ROWTYPE;
  v_schedule public.lease_activation_schedules%ROWTYPE;
  v_term public.lease_terms%ROWTYPE;
  v_transition jsonb;
  v_timezone text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  PERFORM app_private.assert_lease_permission(
    p_organization_id,
    p_lease_id,
    'leases.activate'::public.organization_permission_key
  );

  IF length(btrim(coalesce(p_idempotency_key, ''))) = 0 THEN
    RAISE EXCEPTION 'Activation idempotency key is required'
      USING ERRCODE = '22023', DETAIL = 'lease_activation_idempotency_required';
  END IF;

  SELECT schedule.* INTO v_existing
  FROM public.lease_activation_schedules AS schedule
  WHERE schedule.organization_id = p_organization_id
    AND schedule.idempotency_key = btrim(p_idempotency_key);

  IF FOUND THEN
    IF v_existing.lease_id IS DISTINCT FROM p_lease_id
      OR v_existing.expected_occupancy_id IS DISTINCT FROM p_expected_occupancy_id
      OR v_existing.activation_date IS DISTINCT FROM p_activation_date THEN
      RAISE EXCEPTION 'Conflicting Lease activation idempotency request'
        USING ERRCODE = '22023', DETAIL = 'lease_activation_idempotency_conflict';
    END IF;

    RETURN jsonb_build_object(
      'activationDate', v_existing.activation_date,
      'leaseId', v_existing.lease_id,
      'scheduleId', v_existing.id,
      'status', CASE WHEN v_existing.status = 'processed' THEN 'active' ELSE v_existing.status END
    );
  END IF;

  IF lower(btrim(coalesce(p_expected_status, ''))) <> 'draft' THEN
    RAISE EXCEPTION 'Only a Draft Lease can be activated'
      USING ERRCODE = '22023', DETAIL = 'lease_activation_draft_required';
  END IF;

  SELECT organization.operational_timezone INTO STRICT v_timezone
  FROM public.organizations AS organization
  WHERE organization.id = p_organization_id;
  v_business_date := (statement_timestamp() AT TIME ZONE v_timezone)::date;

  IF p_activation_date IS NULL THEN
    RAISE EXCEPTION 'Choose an activation date'
      USING ERRCODE = '22023', DETAIL = 'lease_activation_date_required';
  END IF;

  SELECT lease.* INTO v_lease
  FROM public.leases AS lease
  WHERE lease.organization_id = p_organization_id
    AND lease.id = p_lease_id
  FOR UPDATE;

  IF NOT FOUND OR v_lease.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Lease not found' USING ERRCODE = '23503';
  END IF;

  IF v_lease.status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Lease lifecycle changed after this form was opened'
      USING ERRCODE = '40001', DETAIL = 'lease_activation_stale_status';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.lease_occupancies AS occupancy
    WHERE occupancy.organization_id = p_organization_id
      AND occupancy.lease_id = p_lease_id
      AND occupancy.id = p_expected_occupancy_id
      AND occupancy.evidence_state = 'accepted'
      AND occupancy.archived_at IS NULL
      AND occupancy.property_id = v_lease.property_id
      AND occupancy.unit_id IS NOT DISTINCT FROM v_lease.unit_id
  ) THEN
    RAISE EXCEPTION 'Occupancy evidence changed after this form was opened'
      USING ERRCODE = '40001', DETAIL = 'lease_activation_stale_occupancy';
  END IF;

  SELECT term.* INTO v_term
  FROM public.lease_terms AS term
  WHERE term.organization_id = p_organization_id
    AND term.lease_id = p_lease_id
    AND term.authority_kind = 'authoritative'
    AND term.status NOT IN ('superseded', 'terminated')
    AND term.archived_at IS NULL
  ORDER BY term.term_sequence DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR p_activation_date < v_term.start_date OR p_activation_date > v_term.end_date THEN
    RAISE EXCEPTION 'Activation date must be within the Lease term'
      USING ERRCODE = '22023', DETAIL = 'lease_activation_outside_term';
  END IF;

  INSERT INTO public.lease_activation_schedules (
    organization_id, lease_id, expected_occupancy_id, activation_date,
    idempotency_key, created_by, updated_by
  ) VALUES (
    p_organization_id, p_lease_id, p_expected_occupancy_id, p_activation_date,
    btrim(p_idempotency_key), v_actor_id, v_actor_id
  ) RETURNING * INTO v_schedule;

  IF p_activation_date > v_business_date THEN
    RETURN jsonb_build_object(
      'activationDate', v_schedule.activation_date,
      'leaseId', p_lease_id,
      'scheduleId', v_schedule.id,
      'status', 'scheduled'
    );
  END IF;

  v_transition := public.transition_lease_lifecycle(
    p_organization_id,
    p_lease_id,
    'draft',
    p_expected_occupancy_id,
    'activate',
    p_activation_date,
    NULL,
    'Lease activated by operator request',
    btrim(p_idempotency_key) || ':execute'
  );

  UPDATE public.lease_activation_schedules
  SET status = 'processed', processed_at = statement_timestamp(), updated_by = v_actor_id
  WHERE organization_id = p_organization_id AND id = v_schedule.id;

  RETURN v_transition || jsonb_build_object(
    'activationDate', p_activation_date,
    'scheduleId', v_schedule.id,
    'status', 'active'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.renew_lease_with_billing(p_organization_id uuid, p_lease_id uuid, p_start_date date, p_end_date date, p_rent_amount numeric, p_rent_currency currency_code, p_rent_due_day integer, p_payment_frequency text, p_supersedes_term_id uuid, p_expected_billing_rule_id uuid, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid()); v_claim record; v_previous public.lease_terms%ROWTYPE;
  v_term_id uuid; v_billing_id uuid; v_old_batch text := current_setting('app.renewal_billing_lease_id',true);
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  PERFORM app_private.assert_lease_permission(p_organization_id,p_lease_id,'leases.change_terms'::public.organization_permission_key);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lease_rent_correction:'||p_organization_id::text||':'||p_lease_id::text,0));
  SELECT * INTO v_claim FROM app_private.claim_financial_idempotency(p_organization_id,'renew_lease_with_billing',p_idempotency_key,v_actor,
    jsonb_build_object('leaseId',p_lease_id,'startDate',p_start_date,'endDate',p_end_date,'rentAmount',p_rent_amount,
      'currency',p_rent_currency,'rentDueDay',p_rent_due_day,'frequency',p_payment_frequency,
      'previousTermId',p_supersedes_term_id,'billingRuleId',p_expected_billing_rule_id));
  IF v_claim.is_replay THEN RETURN (v_claim.result_ids->>'termId')::uuid; END IF;
  PERFORM 1 FROM public.leases WHERE organization_id=p_organization_id AND id=p_lease_id AND archived_at IS NULL AND status IN ('active','notice_given') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'renewal_active_lease_required' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_previous FROM public.lease_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND id=p_supersedes_term_id AND archived_at IS NULL AND authority_kind='authoritative' AND status='active' FOR UPDATE;
  IF NOT FOUND OR NOT pg_catalog.isfinite(v_previous.end_date) THEN RAISE EXCEPTION 'renewal_term_changed' USING ERRCODE='40001'; END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR NOT pg_catalog.isfinite(p_end_date)
    OR p_start_date<v_previous.end_date OR p_end_date<=p_start_date THEN
    RAISE EXCEPTION 'renewal_dates_must_follow_term' USING ERRCODE='22023';
  END IF;
  PERFORM set_config('app.renewal_billing_lease_id',p_lease_id::text,true);
  v_term_id := public.schedule_authoritative_lease_term(p_organization_id,p_lease_id,p_start_date,p_end_date,
    p_rent_amount,p_rent_currency,p_rent_due_day,p_payment_frequency,p_supersedes_term_id,'renewal-term:'||v_claim.request_id::text);
  PERFORM set_config('app.renewal_billing_lease_id',coalesce(v_old_batch,''),true);
  v_billing_id := public.carry_forward_lease_renewal_billing(p_organization_id,p_lease_id,v_term_id,p_expected_billing_rule_id,'renewal-billing:'||v_claim.request_id::text);
  PERFORM app_private.complete_financial_idempotency(v_claim.request_id,p_organization_id,v_actor,jsonb_build_object('termId',v_term_id,'billingRuleId',v_billing_id));
  RETURN v_term_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.carry_forward_lease_renewal_billing(p_organization_id uuid, p_lease_id uuid, p_term_id uuid, p_expected_billing_rule_id uuid, p_idempotency_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid()); v_claim record;
  v_lease public.leases%ROWTYPE; v_term public.lease_terms%ROWTYPE;
  v_previous public.lease_terms%ROWTYPE; v_rule public.lease_billing_terms%ROWTYPE;
  v_start date; v_rule_id uuid := gen_random_uuid();
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  PERFORM app_private.assert_lease_permission(p_organization_id,p_lease_id,'leases.change_terms'::public.organization_permission_key);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lease_rent_correction:'||p_organization_id::text||':'||p_lease_id::text,0));
  SELECT * INTO v_claim FROM app_private.claim_financial_idempotency(p_organization_id,'carry_forward_lease_renewal_billing',p_idempotency_key,v_actor,
    jsonb_build_object('leaseId',p_lease_id,'termId',p_term_id,'billingRuleId',p_expected_billing_rule_id));
  IF v_claim.is_replay THEN RETURN (v_claim.result_ids->>'billingRuleId')::uuid; END IF;
  SELECT * INTO v_lease FROM public.leases WHERE organization_id=p_organization_id AND id=p_lease_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_lease.status NOT IN ('active','notice_given') THEN
    RAISE EXCEPTION 'renewal_active_lease_required' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','lease_term_v1',p_organization_id,p_lease_id),0));
  SELECT * INTO v_term FROM public.lease_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id AND id=p_term_id
    AND archived_at IS NULL AND authority_kind='authoritative' AND status IN ('active','upcoming') FOR UPDATE;
  IF NOT FOUND OR NOT pg_catalog.isfinite(v_term.end_date) OR v_term.supersedes_term_id IS NULL THEN
    RAISE EXCEPTION 'renewal_term_changed' USING ERRCODE='40001';
  END IF;
  SELECT * INTO v_previous FROM public.lease_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND id=v_term.supersedes_term_id AND archived_at IS NULL AND authority_kind='authoritative' FOR UPDATE;
  IF NOT FOUND OR v_previous.start_date>=v_term.start_date OR v_previous.end_date>=v_term.start_date
    OR EXISTS (SELECT 1 FROM public.lease_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id
      AND archived_at IS NULL AND authority_kind='authoritative' AND status IN ('active','upcoming') AND term_sequence>v_term.term_sequence) THEN
    RAISE EXCEPTION 'renewal_term_changed' USING ERRCODE='40001';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','lease_billing_rule_v2',p_organization_id,p_lease_id),0));
  SELECT * INTO v_rule FROM public.lease_billing_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND id=p_expected_billing_rule_id AND archived_at IS NULL AND superseded_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_rule.rule_source<>'lease_default_v1'
    OR v_rule.effective_from>v_previous.end_date OR v_rule.effective_to NOT BETWEEN v_previous.end_date AND greatest(v_term.start_date,v_previous.end_date+1)
    OR v_rule.effective_to>=v_term.end_date OR v_rule.collection_route IS NULL
    OR v_rule.management_fee_mode IS NULL OR v_rule.management_fee_value IS NULL
    OR v_rule.billing_recipient_kind IS NULL OR v_rule.billing_recipient_person_id IS NULL
    OR v_rule.rent_calculation_timezone IS NULL OR v_rule.short_month_due_day_rule IS NULL
    OR v_rule.lease_start_proration_rule IS NULL OR v_rule.lease_end_proration_rule IS NULL
    OR v_rule.mid_period_rent_change_rule IS NULL OR v_rule.charge_through_lease_end IS NULL THEN
    RAISE EXCEPTION 'renewal_billing_changed_or_incomplete' USING ERRCODE='40001';
  END IF;
  v_start := greatest(v_rule.effective_to+1,v_term.start_date);
  IF EXISTS (SELECT 1 FROM public.lease_billing_terms WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND id<>v_rule.id AND archived_at IS NULL AND superseded_at IS NULL AND effective_to>=v_start) THEN
    RAISE EXCEPTION 'renewal_future_billing_exists' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenant_invoices WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND lifecycle='issued' AND billing_period_end>=v_start AND billing_period_start<=v_term.end_date) THEN
    RAISE EXCEPTION 'renewal_billing_has_issued_rent' USING ERRCODE='55000';
  END IF;
  PERFORM app_private.lock_open_lease_term_periods(p_organization_id,v_lease.property_id,v_term.rent_currency,v_start,v_term.end_date);
  PERFORM app_private.assert_lease_billing_destination(p_organization_id,v_lease.property_id,v_lease.unit_id,v_start,
    jsonb_build_object('billingRecipientKind',v_rule.billing_recipient_kind,'billingRecipientPersonId',v_rule.billing_recipient_person_id,'collectionRoute',v_rule.collection_route));
  INSERT INTO public.lease_billing_terms (id,organization_id,lease_id,property_id,effective_from,effective_to,
    collection_route,management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
    billing_recipient_kind,billing_recipient_person_id,first_period_prorated_amount,final_period_prorated_amount,
    rent_calculation_timezone,short_month_due_day_rule,lease_start_proration_rule,lease_end_proration_rule,
    mid_period_rent_change_rule,charge_through_lease_end,rule_source,confirmed_at,confirmed_by,created_by,updated_by,renewed_from_billing_term_id)
  VALUES (v_rule_id,p_organization_id,p_lease_id,v_lease.property_id,v_start,v_term.end_date,
    v_rule.collection_route,v_rule.management_fee_mode,v_rule.management_fee_value,v_rule.charge_management_fee_when_active,v_rule.full_management_fee_during_proration,
    v_rule.billing_recipient_kind,v_rule.billing_recipient_person_id,NULL,NULL,v_rule.rent_calculation_timezone,
    v_rule.short_month_due_day_rule,v_rule.lease_start_proration_rule,v_rule.lease_end_proration_rule,
    v_rule.mid_period_rent_change_rule,v_rule.charge_through_lease_end,v_rule.rule_source,statement_timestamp(),v_actor,v_actor,v_actor,v_rule.id);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
  VALUES(p_organization_id,v_actor,'lease_billing_term',v_rule_id,'lease_renewal_billing_carried_forward',
    jsonb_build_object('sourceBillingRuleId',v_rule.id),jsonb_build_object('termId',v_term.id,'effectiveFrom',v_start,'effectiveTo',v_term.end_date));
  PERFORM app_private.complete_financial_idempotency(v_claim.request_id,p_organization_id,v_actor,jsonb_build_object('billingRuleId',v_rule_id));
  RETURN v_rule_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.enforce_lease_unit_term_availability()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_unit_id uuid;
BEGIN
  IF NEW.archived_at IS NOT NULL
    OR NEW.status NOT IN ('active', 'draft', 'upcoming') THEN
    RETURN NEW;
  END IF;

  SELECT leases.unit_id
  INTO v_unit_id
  FROM public.leases AS leases
  WHERE leases.organization_id = NEW.organization_id
    AND leases.id = NEW.lease_id
    AND leases.archived_at IS NULL;

  IF v_unit_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Every term write for a Unit takes the same row lock. This serializes the
  -- check with Lease creation and closes the gap between picker refresh and
  -- save without relying on occupancy evidence being present.
  PERFORM 1
  FROM public.units AS units
  WHERE units.organization_id = NEW.organization_id
    AND units.id = v_unit_id
    AND units.archived_at IS NULL
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.lease_terms AS terms
    JOIN public.leases AS leases
      ON leases.organization_id = terms.organization_id
      AND leases.id = terms.lease_id
    WHERE terms.organization_id = NEW.organization_id
      AND terms.lease_id <> NEW.lease_id
      AND terms.archived_at IS NULL
      AND terms.status IN ('active', 'draft', 'upcoming')
      AND leases.archived_at IS NULL
      AND leases.unit_id = v_unit_id
      -- The last day of one lease may be the first day of the next.
      AND daterange(terms.start_date, terms.end_date, '[)')
        && daterange(NEW.start_date, NEW.end_date, '[)')
  ) THEN
    RAISE EXCEPTION
      'Unit is already reserved for the selected Lease dates'
      USING
        ERRCODE = '23P01',
        DETAIL = 'lease_unit_term_conflict';
  END IF;

  RETURN NEW;
END;
$function$;

-- The move-out day no longer blocks the next move-in on that same day.
ALTER TABLE public.lease_occupancies
  ALTER COLUMN protected_occupancy_range SET EXPRESSION AS (
CASE
    WHEN ((evidence_state = 'accepted'::text) AND (business_lifecycle = ANY (ARRAY['occupied'::text, 'notice_given'::text, 'vacated'::text])) AND (actual_move_in_kind = 'known'::text) AND (actual_move_in_date IS NOT NULL) AND (actual_move_out_kind = ANY (ARRAY['known'::text, 'open_current'::text])) AND (((actual_move_out_kind = 'known'::text) AND (actual_move_out_date IS NOT NULL)) OR ((actual_move_out_kind = 'open_current'::text) AND (actual_move_out_date IS NULL)))) THEN daterange(actual_move_in_date, actual_move_out_date, '[)'::text)
    WHEN ((evidence_state = 'accepted'::text) AND (business_lifecycle <> 'cancelled_before_effective'::text) AND (scheduled_move_in_kind = 'known'::text) AND (scheduled_move_in_date IS NOT NULL) AND (scheduled_move_out_kind = ANY (ARRAY['known'::text, 'open_current'::text])) AND (((scheduled_move_out_kind = 'known'::text) AND (scheduled_move_out_date IS NOT NULL)) OR ((scheduled_move_out_kind = 'open_current'::text) AND (scheduled_move_out_date IS NULL)))) THEN daterange(scheduled_move_in_date, scheduled_move_out_date, '[)'::text)
    ELSE NULL::daterange
END
  );
