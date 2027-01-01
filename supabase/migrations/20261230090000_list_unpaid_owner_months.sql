-- "Check old payments to owners" on Balances: every ended month with money for an
-- owner and no owner payment, across the properties this person may pay from.
-- It uses the same rule as the question in Pay owner. It never changes money.
BEGIN;

CREATE FUNCTION public.list_unpaid_owner_months(p_organization_id uuid)
RETURNS TABLE (
  property_id uuid,
  property_label text,
  unit_labels text[],
  owner_person_id uuid,
  owner_label text,
  month_start date,
  answer text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH allowed AS MATERIALIZED (
    SELECT property.id, coalesce(nullif(btrim(property.code), ''), property.name) AS label
    FROM public.properties AS property
    WHERE property.organization_id = p_organization_id
      AND app_private.can_access_property(
        p_organization_id, property.id, 'finance.record_payments'::public.organization_permission_key)
  ), owners AS (
    SELECT movement.property_id, movement.owner_person_id
    FROM public.owner_component_movements AS movement
    WHERE movement.organization_id = p_organization_id AND movement.component = 'ips_held_owner_cash'
    UNION
    SELECT opening.property_id, opening.owner_person_id
    FROM public.owner_opening_balance_entries AS opening
    WHERE opening.organization_id = p_organization_id AND opening.component = 'ips_held_owner_cash'
  )
  SELECT allowed.id, allowed.label,
    ARRAY(SELECT unit.unit_number FROM public.units AS unit
      WHERE unit.organization_id = p_organization_id AND unit.property_id = allowed.id
        AND unit.archived_at IS NULL
      ORDER BY unit.unit_number) AS unit_labels,
    owners.owner_person_id, person.display_name, unpaid.month_start, saved.answer
  FROM owners
  JOIN allowed ON allowed.id = owners.property_id
  JOIN public.people AS person
    ON person.organization_id = p_organization_id AND person.id = owners.owner_person_id
  CROSS JOIN LATERAL app_private.owner_months_without_payment(
    p_organization_id, owners.property_id, owners.owner_person_id) AS unpaid
  LEFT JOIN public.owner_earlier_payment_answers AS saved
    ON saved.organization_id = p_organization_id AND saved.property_id = owners.property_id
    AND saved.owner_person_id = owners.owner_person_id AND saved.month_start = unpaid.month_start
  WHERE saved.answer IS DISTINCT FROM 'not_paid_yet'
  ORDER BY 3, 2, person.display_name, unpaid.month_start;
$$;
REVOKE ALL ON FUNCTION public.list_unpaid_owner_months(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_unpaid_owner_months(uuid) TO authenticated;

COMMIT;
