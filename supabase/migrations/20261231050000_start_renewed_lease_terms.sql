-- A renewal saved before its first day is stored as 'upcoming'. Nothing moved it to
-- 'active' when that day came, so the lease page and "Change rent or parking" kept
-- using the old, finished term. The hourly lease job now starts these terms.
CREATE FUNCTION app_private.start_due_lease_terms(
  p_organization_id uuid,
  p_business_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_due record;
  v_term public.lease_terms%ROWTYPE;
  v_previous public.lease_terms%ROWTYPE;
  v_started integer := 0;
  v_failed integer := 0;
BEGIN
  FOR v_due IN
    SELECT DISTINCT term.lease_id
    FROM public.lease_terms AS term
    JOIN public.leases AS lease
      ON lease.organization_id = term.organization_id AND lease.id = term.lease_id
    WHERE term.organization_id = p_organization_id
      AND term.authority_kind = 'authoritative'
      AND term.archived_at IS NULL
      AND term.status = 'upcoming'
      AND p_business_date BETWEEN term.start_date AND term.end_date
      AND lease.archived_at IS NULL
      AND lease.status IN ('active', 'notice_given')
    ORDER BY term.lease_id
  LOOP
    BEGIN
      -- Same lock order as schedule_authoritative_lease_term.
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'lease_rent_correction:' || p_organization_id::text || ':' || v_due.lease_id::text, 0));
      PERFORM 1 FROM public.leases AS lease
      WHERE lease.organization_id = p_organization_id AND lease.id = v_due.lease_id
        AND lease.archived_at IS NULL AND lease.status IN ('active', 'notice_given')
      FOR UPDATE;
      IF NOT FOUND THEN CONTINUE; END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        pg_catalog.concat_ws(':', 'lease_term_v1', p_organization_id, v_due.lease_id), 0));

      -- Authoritative active and upcoming terms cannot overlap, so there is at most one.
      SELECT term.* INTO v_term FROM public.lease_terms AS term
      WHERE term.organization_id = p_organization_id AND term.lease_id = v_due.lease_id
        AND term.authority_kind = 'authoritative' AND term.archived_at IS NULL
        AND term.status = 'upcoming'
        AND p_business_date BETWEEN term.start_date AND term.end_date
      FOR UPDATE;
      IF NOT FOUND THEN CONTINUE; END IF;

      -- Finish the old term first: starting the new one can generate this month's rent.
      FOR v_previous IN
        SELECT term.* FROM public.lease_terms AS term
        WHERE term.organization_id = p_organization_id AND term.lease_id = v_due.lease_id
          AND term.authority_kind = 'authoritative' AND term.archived_at IS NULL
          AND term.status = 'active' AND term.end_date < v_term.start_date
        FOR UPDATE
      LOOP
        UPDATE public.lease_terms SET status = 'expired', updated_at = pg_catalog.now()
        WHERE id = v_previous.id;
        INSERT INTO public.activity_logs(
          organization_id, actor_id, entity_type, entity_id, action, previous_values, new_values)
        SELECT p_organization_id, NULL, 'lease_term', term.id, 'authoritative_lease_term_finished',
          pg_catalog.to_jsonb(v_previous), pg_catalog.to_jsonb(term)
        FROM public.lease_terms AS term WHERE term.id = v_previous.id;
      END LOOP;

      UPDATE public.lease_terms SET status = 'active', updated_at = pg_catalog.now()
      WHERE id = v_term.id;
      INSERT INTO public.activity_logs(
        organization_id, actor_id, entity_type, entity_id, action, previous_values, new_values)
      SELECT p_organization_id, NULL, 'lease_term', term.id, 'authoritative_lease_term_started',
        pg_catalog.to_jsonb(v_term), pg_catalog.to_jsonb(term)
      FROM public.lease_terms AS term WHERE term.id = v_term.id;
      v_started := v_started + 1;
    EXCEPTION WHEN OTHERS THEN
      -- One lease must not stop the others. It is tried again next hour.
      v_failed := v_failed + 1;
      RAISE WARNING 'lease_term_start_failed lease=% state=% message=%', v_due.lease_id, SQLSTATE, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('started', v_started, 'failed', v_failed);
END;
$$;

REVOKE ALL ON FUNCTION app_private.start_due_lease_terms(uuid, date) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.run_due_lease_activations(
  p_clock timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_failed integer := 0;
  v_organization record;
  v_processed integer := 0;
  v_result jsonb;
  v_terms_failed integer := 0;
  v_terms_started integer := 0;
BEGIN
  FOR v_organization IN
    SELECT organization.id,
      (p_clock AT TIME ZONE organization.operational_timezone)::date AS business_date
    FROM public.organizations AS organization
    WHERE EXISTS (
      SELECT 1
      FROM public.lease_activation_schedules AS schedule
      WHERE schedule.organization_id = organization.id
        AND schedule.status = 'pending'
        AND schedule.activation_date <= (p_clock AT TIME ZONE organization.operational_timezone)::date
    ) OR EXISTS (
      SELECT 1
      FROM public.lease_terms AS term
      WHERE term.organization_id = organization.id
        AND term.status = 'upcoming'
        AND term.archived_at IS NULL
        AND term.start_date <= (p_clock AT TIME ZONE organization.operational_timezone)::date
    )
  LOOP
    IF NOT app_private.begin_financial_scheduled_scope(v_organization.id) THEN CONTINUE; END IF;
    v_result := public.process_due_lease_activations(
      v_organization.id, v_organization.business_date, 500
    );
    v_processed := v_processed + coalesce((v_result ->> 'processed')::integer, 0);
    v_failed := v_failed + coalesce((v_result ->> 'failed')::integer, 0);
    v_result := app_private.start_due_lease_terms(v_organization.id, v_organization.business_date);
    v_terms_started := v_terms_started + (v_result ->> 'started')::integer;
    v_terms_failed := v_terms_failed + (v_result ->> 'failed')::integer;
  END LOOP;

  RETURN jsonb_build_object(
    'failed', v_failed, 'processed', v_processed,
    'termsStarted', v_terms_started, 'termsFailed', v_terms_failed
  );
END;
$$;

COMMENT ON FUNCTION app_private.run_due_lease_activations(timestamptz) IS
  'Processes due Lease activation schedules and starts renewed Lease terms for every workspace using each workspace operational date.';
