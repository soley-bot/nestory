BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT no_plan();

CREATE TEMP TABLE everyday_state (
  admin_id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT gen_random_uuid(),
  house_id uuid NOT NULL DEFAULT gen_random_uuid(),
  first_lease jsonb,
  first_active jsonb,
  next_lease jsonb,
  next_active jsonb,
  house_lease_id uuid,
  house_active jsonb
) ON COMMIT DROP;

INSERT INTO everyday_state DEFAULT VALUES;
GRANT SELECT, UPDATE ON everyday_state TO authenticated;

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, reauthentication_token, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at
)
SELECT
  '00000000-0000-0000-0000-000000000000', admin_id, 'authenticated',
  'authenticated', 'everyday-lease-' || left(admin_id::text, 8) || '@example.test',
  extensions.crypt('everyday-lease', extensions.gen_salt('bf')), now(),
  '', '', '', '', '', '', '{"provider":"email","providers":["email"]}',
  '{}', now(), now()
FROM everyday_state;

INSERT INTO public.organizations(id, name, slug)
SELECT organization_id, 'Everyday lease cancellation organization',
  'everyday-lease-' || left(organization_id::text, 8)
FROM everyday_state;

INSERT INTO public.organization_members(organization_id, user_id, role)
SELECT organization_id, admin_id, 'super_admin'
FROM everyday_state;

INSERT INTO public.properties(id, organization_id, name, code, property_type, status)
SELECT property_id, organization_id, 'Everyday lease property',
  'TA-' || left(property_id::text, 8), 'apartment', 'active'
FROM everyday_state;

INSERT INTO public.units(
  id, organization_id, property_id, unit_number, status,
  current_rent_amount, current_rent_currency
)
SELECT unit_id, organization_id, property_id, 'TA-01', 'vacant', 900, 'USD'
FROM everyday_state;

INSERT INTO public.people(id, organization_id, display_name, party_type)
SELECT tenant_id, organization_id, 'Tenant Archive Resident', 'individual'
FROM everyday_state;

INSERT INTO public.person_roles(organization_id, person_id, role)
SELECT organization_id, tenant_id, 'tenant'
FROM everyday_state;

INSERT INTO public.people(id, organization_id, display_name, party_type)
SELECT company_id, organization_id, 'Everyday Company Tenant', 'company'
FROM everyday_state;
INSERT INTO public.person_roles(organization_id, person_id, role)
SELECT organization_id, company_id, 'tenant' FROM everyday_state;
INSERT INTO public.properties(id, organization_id, name, code, property_type, rental_structure, status)
SELECT house_id, organization_id, 'Everyday house', 'EH-' || left(house_id::text, 8), 'villa', 'single_space', 'active'
FROM everyday_state;

CREATE FUNCTION pg_temp.day(p_day date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN p_day IS NULL
    THEN '{"date":null,"kind":"unknown","confidence":"unknown"}'::jsonb
    ELSE jsonb_build_object('date', p_day, 'kind', 'known', 'confidence', 'confirmed') END;
$$;
CREATE FUNCTION pg_temp.draft_lease(p_property uuid, p_unit uuid, p_tenant uuid, p_start date, p_end date, p_key text)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.create_lease_with_relationships(
    organization_id, p_property, p_unit, p_tenant, p_start, p_end,
    900, 'USD', 1, 'monthly', 'draft', 500, 'USD', 'draft',
    jsonb_build_object(
      'primaryParty', jsonb_build_object('personId', p_tenant, 'lifecycle', 'planned',
        'recordSource', 'operator_confirmed', 'reason', 'explicit_draft_party',
        'startedOn', pg_temp.day(NULL), 'endedOn', pg_temp.day(NULL)),
      'occupancy', jsonb_build_object('lifecycle', 'reserved',
        'recordSource', 'operator_confirmed', 'reason', 'explicit_draft_occupancy',
        'scheduledMoveIn', pg_temp.day(p_start), 'scheduledMoveOut', pg_temp.day(p_end),
        'actualMoveIn', pg_temp.day(NULL), 'actualMoveOut', pg_temp.day(NULL)),
      'participants', '[]'::jsonb),
    p_key)
  FROM everyday_state;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', (SELECT admin_id::text FROM everyday_state), true);

-- A company rents a unit. No billing rules are set yet.
UPDATE everyday_state SET first_lease = pg_temp.draft_lease(
  property_id, unit_id, company_id, current_date - 30, current_date + 335, 'everyday-first');
SELECT lives_ok($test$
  UPDATE everyday_state SET first_active = public.request_lease_activation(
    organization_id, (first_lease->>'leaseId')::uuid, 'draft',
    (first_lease->>'occupancyId')::uuid, current_date - 30, 'everyday-first-start')
$test$, 'a company lease starts before its billing rules are set');
SELECT is((SELECT first_active->>'status' FROM everyday_state), 'active', 'the lease is active');
SELECT is((SELECT count(*)::integer FROM public.lease_occupancy_participants
  WHERE organization_id = (SELECT organization_id FROM everyday_state)), 0,
  'nobody is recorded as living there for a company');
SELECT is((SELECT count(*)::integer FROM public.tenant_invoices
  WHERE organization_id = (SELECT organization_id FROM everyday_state)), 0,
  'no rent is created until the billing rules are set');

-- The first tenant leaves today and the next one moves in today.
SELECT lives_ok($test$
  SELECT public.transition_lease_lifecycle(
    organization_id, (first_lease->>'leaseId')::uuid, 'active',
    (first_active->>'occupancyId')::uuid, 'terminate', current_date, NULL,
    'No reason given', 'everyday-first-end')
  FROM everyday_state
$test$, 'the first lease ends today');
SELECT throws_ok($test$
  SELECT pg_temp.draft_lease(property_id, unit_id, tenant_id, current_date - 1, current_date + 365, 'everyday-overlap')
  FROM everyday_state
$test$, NULL, NULL, 'a lease that overlaps by a day is still refused');
SELECT lives_ok($test$
  UPDATE everyday_state SET next_lease = pg_temp.draft_lease(
    property_id, unit_id, tenant_id, current_date, current_date + 365, 'everyday-next')
$test$, 'the next lease can start on the day the last one ends');
SELECT lives_ok($test$
  UPDATE everyday_state SET next_active = public.request_lease_activation(
    organization_id, (next_lease->>'leaseId')::uuid, 'draft',
    (next_lease->>'occupancyId')::uuid, current_date, 'everyday-next-start')
$test$, 'the next tenant can move in on that same day');
SELECT is((SELECT count(*)::integer FROM public.lease_occupancy_participants
  WHERE organization_id = (SELECT organization_id FROM everyday_state)
    AND business_lifecycle = 'present'), 1,
  'a person who rents is still recorded as living there');

-- A company rents a whole house.
UPDATE everyday_state SET house_lease_id = (public.create_property_lease(
  organization_id, house_id, company_id, current_date - 5, current_date + 360,
  900, 'USD', 1, 'monthly', 'draft', 500, 'USD', 'draft', 'everyday-house')->>'leaseId')::uuid;
SELECT lives_ok($test$
  UPDATE everyday_state SET house_active = public.request_lease_activation(
    organization_id, house_lease_id, 'draft',
    (SELECT id FROM public.lease_occupancies WHERE lease_id = house_lease_id),
    current_date - 5, 'everyday-house-start')
$test$, 'a company can rent a whole house');
SELECT is((SELECT house_active->>'status' FROM everyday_state), 'active', 'the house lease is active');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
