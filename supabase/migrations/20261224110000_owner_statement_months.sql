BEGIN;
-- Which month's statement each money move belongs to. Normally the month it
-- happened. When it was typed after that month was finished, it goes to the next
-- month that was still open, so a statement already sent never changes.
CREATE VIEW public.owner_statement_moves WITH (security_invoker = true) AS
SELECT m.*, s.statement_month, s.statement_month > date_trunc('month',m.happened_on)::date AS carried_forward
FROM public.money_moves m
CROSS JOIN LATERAL (
  WITH finished AS (
    SELECT c.month_start FROM public.owner_close_series c
    JOIN public.owner_close_revisions r ON r.organization_id=c.organization_id AND r.id=c.current_closed_revision_id
    WHERE c.organization_id=m.organization_id AND c.property_id=m.property_id AND c.owner_person_id=m.owner_person_id
      AND c.currency=m.currency AND c.state='closed' AND r.closed_at<m.typed_at
  )
  SELECT min(candidate.month) AS statement_month FROM (
    SELECT date_trunc('month',m.happened_on)::date AS month
    UNION ALL
    SELECT (f.month_start+interval '1 month')::date FROM finished f WHERE f.month_start>=date_trunc('month',m.happened_on)::date
  ) candidate
  WHERE NOT EXISTS (SELECT FROM finished f WHERE f.month_start=candidate.month)
) s;
REVOKE ALL ON public.owner_statement_moves FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.owner_statement_moves TO authenticated, service_role;

-- One row per owner and property for a month: the four lines an owner reads, and
-- the balance before and after. Row access follows the person who asks.
CREATE FUNCTION public.get_owner_statement_months(p_organization_id uuid, p_month date)
RETURNS TABLE (
  property_id uuid, property_label text, unit_label text, owner_person_id uuid, owner_name text,
  opening_balance numeric, rent_collected numeric, rent_paid_to_owner numeric, costs numeric, management_fee numeric,
  paid_to_owner numeric, other_changes numeric, closing_balance numeric,
  entry_count bigint, carried_forward_count bigint, not_clear_count bigint, finished_at timestamptz, published_at timestamptz
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH period AS (
    SELECT pg_catalog.date_trunc('month',p_month)::date AS first_day,
      (pg_catalog.date_trunc('month',p_month)+interval '1 month - 1 day')::date AS last_day
  ), moves AS (
    SELECT m.*, m.statement_month=period.first_day AS this_month
    FROM public.owner_statement_moves m CROSS JOIN period
    WHERE m.organization_id=p_organization_id AND m.currency='USD' AND m.owner_person_id IS NOT NULL
      AND m.statement_month<=period.first_day
  ), totals AS (
    SELECT m.property_id, m.owner_person_id,
      -- A typed starting balance is where the owner started, not something that happened.
      coalesce(sum(m.owner_effect) FILTER (WHERE NOT m.this_month OR m.kind='starting_balance'),0) AS opening,
      coalesce(sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind IN ('rent_received','deposit_used_for_rent')),0) AS rent,
      coalesce(sum(m.amount) FILTER (WHERE m.this_month AND m.kind='rent_paid_to_owner'),0) AS rent_direct,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='cost'),0) AS costs,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='management_fee'),0) AS fees,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='paid_to_owner'),0) AS paid,
      coalesce(sum(m.owner_effect),0) AS closing,
      count(*) FILTER (WHERE m.this_month) AS entries,
      count(*) FILTER (WHERE m.this_month AND m.carried_forward) AS late,
      count(*) FILTER (WHERE m.this_month AND m.not_clear) AS unclear
    FROM moves m GROUP BY m.property_id, m.owner_person_id
  ), accounts AS (
    SELECT t.property_id, t.owner_person_id FROM totals t WHERE t.entries>0 OR t.closing<>0
    UNION
    SELECT o.property_id, o.person_id FROM public.property_owners o CROSS JOIN period
    WHERE o.organization_id=p_organization_id AND o.is_primary AND o.archived_at IS NULL
      AND (o.started_on IS NULL OR o.started_on<=period.last_day) AND (o.ended_on IS NULL OR o.ended_on>=period.first_day)
  )
  SELECT a.property_id, p.name, units.label, a.owner_person_id, person.display_name,
    coalesce(t.opening,0)::numeric(14,2), coalesce(t.rent,0)::numeric(14,2), coalesce(t.rent_direct,0)::numeric(14,2),
    coalesce(t.costs,0)::numeric(14,2), coalesce(t.fees,0)::numeric(14,2), coalesce(t.paid,0)::numeric(14,2),
    (coalesce(t.closing,0)-coalesce(t.opening,0)-coalesce(t.rent,0)+coalesce(t.costs,0)+coalesce(t.fees,0)+coalesce(t.paid,0))::numeric(14,2),
    coalesce(t.closing,0)::numeric(14,2), coalesce(t.entries,0), coalesce(t.late,0), coalesce(t.unclear,0),
    finished.closed_at, finished.generated_at
  FROM accounts a
  CROSS JOIN period
  JOIN public.properties p ON p.organization_id=p_organization_id AND p.id=a.property_id
  LEFT JOIN public.people person ON person.organization_id=p_organization_id AND person.id=a.owner_person_id
  LEFT JOIN totals t ON t.property_id=a.property_id AND t.owner_person_id=a.owner_person_id
  LEFT JOIN LATERAL (
    SELECT pg_catalog.string_agg(u.unit_number,', ' ORDER BY u.unit_number) AS label FROM public.units u
    WHERE u.organization_id=p_organization_id AND u.property_id=a.property_id AND u.archived_at IS NULL
  ) units ON true
  LEFT JOIN LATERAL (
    SELECT r.closed_at, publication.generated_at FROM public.owner_close_series c
    JOIN public.owner_close_revisions r ON r.organization_id=c.organization_id AND r.id=c.current_closed_revision_id
    LEFT JOIN public.owner_statement_publications publication
      ON publication.organization_id=r.organization_id AND publication.owner_close_revision_id=r.id
    WHERE c.organization_id=p_organization_id AND c.property_id=a.property_id AND c.owner_person_id=a.owner_person_id
      AND c.currency='USD' AND c.month_start=period.first_day AND c.state='closed'
  ) finished ON true
  WHERE p.archived_at IS NULL OR t.entries>0
  ORDER BY units.label NULLS LAST, p.name, person.display_name, a.owner_person_id
$$;
REVOKE ALL ON FUNCTION public.get_owner_statement_months(uuid,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_owner_statement_months(uuid,date) TO authenticated;
COMMIT;
