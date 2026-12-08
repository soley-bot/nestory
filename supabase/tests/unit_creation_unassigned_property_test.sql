BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;
SELECT no_plan();

-- An organization with no branches: its properties have no branch_id.
INSERT INTO auth.users(id,email) VALUES
 ('fa920000-0000-4000-8000-000000000001','unit-nobranch-a@example.test'),
 ('fa920000-0000-4000-8000-000000000002','unit-nobranch-b@example.test');
INSERT INTO public.organizations(id,name,slug) VALUES
 ('fa920000-0000-4000-8000-000000000010','Unit no branch','unit-creation-no-branch-test');
INSERT INTO public.organization_members(organization_id,user_id,role) VALUES
 ('fa920000-0000-4000-8000-000000000010','fa920000-0000-4000-8000-000000000001','super_admin');
INSERT INTO public.properties(id,organization_id,name,code,property_type,status) VALUES
 ('fa920000-0000-4000-8000-000000000030','fa920000-0000-4000-8000-000000000010','No branch','UNB1','apartment','active');

SELECT is((SELECT branch_id FROM public.properties WHERE id='fa920000-0000-4000-8000-000000000030'),
 NULL::uuid,'fixture property has no branch');

CREATE TEMP TABLE unit_nobranch_state(id uuid);
GRANT ALL ON unit_nobranch_state TO authenticated;
CREATE FUNCTION pg_temp.nobranch_unit(p_key text DEFAULT 'unit-nobranch-original')
RETURNS uuid LANGUAGE sql AS $$
 SELECT public.create_unit('fa920000-0000-4000-8000-000000000010',
   'fa920000-0000-4000-8000-000000000030','F2',NULL,NULL,NULL,NULL,'vacant',p_key);
$$;

SELECT set_config('request.jwt.claim.sub','fa920000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$INSERT INTO unit_nobranch_state SELECT pg_temp.nobranch_unit()$$,
 'a member with properties.write can add a unit to a property without a branch');
SELECT is((SELECT pg_temp.nobranch_unit()),(SELECT id FROM unit_nobranch_state),
 'same-key retry returns the same unit');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.units WHERE property_id='fa920000-0000-4000-8000-000000000030'),
 1::bigint,'exactly one unit exists');
SELECT is((SELECT count(*) FROM app_private.unit_creation_requests
  WHERE organization_id='fa920000-0000-4000-8000-000000000010' AND branch_id IS NULL),
 1::bigint,'one receipt is kept with no branch');

-- A user who is not a member of the organization is still refused.
SELECT set_config('request.jwt.claim.sub','fa920000-0000-4000-8000-000000000002',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.nobranch_unit('unit-nobranch-outsider')$$,'42501','Not authorized',
 'a non-member cannot add a unit to a property without a branch');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.units WHERE property_id='fa920000-0000-4000-8000-000000000030'),
 1::bigint,'the refused request created nothing');

SELECT * FROM finish();
ROLLBACK;
