BEGIN;

-- Some legacy deposit references give the context first, followed by
-- "Not clear: <question>". Keep the whole reference for statement review.
-- Match an explicit sentence marker so "the payment did not clear" is ignored.
CREATE FUNCTION app_private.flag_inline_deposit_questions(p_organization_id uuid)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH added AS (
    INSERT INTO public.finance_entry_flags (
      organization_id, source_type, source_id, property_id, unit_id,
      booked_date, day_unknown, note, created_by
    )
    SELECT event.organization_id, 'lease_deposit_event', event.id,
      source.property_id, source.unit_id, source.booked_date, false,
      left(btrim(event.reference), 300), event.created_by
    FROM public.lease_deposit_events AS event
    CROSS JOIN LATERAL app_private.finance_entry_flag_source(
      event.organization_id, 'lease_deposit_event', event.id) AS source
    WHERE (p_organization_id IS NULL OR event.organization_id = p_organization_id)
      AND event.created_by IS NOT NULL
      AND event.reference ~* '[.!?]\s+not\s+clear\s*:\s*\S'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_entry_flags AS flag
        WHERE flag.organization_id = event.organization_id
          AND flag.source_type = 'lease_deposit_event'
          AND flag.source_id = event.id
      )
    ON CONFLICT (organization_id, source_type, source_id) WHERE status = 'open' DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer FROM added;
$$;
REVOKE ALL ON FUNCTION app_private.flag_inline_deposit_questions(uuid) FROM PUBLIC, anon, authenticated;

SELECT app_private.flag_inline_deposit_questions(NULL);

COMMIT;
