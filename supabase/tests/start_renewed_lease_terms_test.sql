-- The hourly lease job moves a renewed lease to its new term on the first day,
-- without changing its bills, so staff can change the rent of the new term.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE money AS SELECT gen_random_uuid() AS org, gen_random_uuid() AS admin,
  (date_trunc('month',current_date)-interval '1 month')::date AS m;
-- due: the renewal starts today. later: it starts tomorrow. ended: the lease is over.
CREATE TEMP TABLE home (name text PRIMARY KEY, starts date, lease_status text,
  property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  owner uuid DEFAULT gen_random_uuid(), tenant uuid DEFAULT gen_random_uuid(), lease uuid DEFAULT gen_random_uuid());
INSERT INTO home(name,starts,lease_status) VALUES
  ('due',current_date,'active'),('later',current_date+1,'active'),('ended',current_date,'ended');
GRANT ALL ON money,home TO authenticated;

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT admin,'authenticated','authenticated',admin||'@test.invalid','{}','{}' FROM money;
INSERT INTO public.organizations(id,name,slug,operational_timezone)
SELECT org,'Term start test','term-start-test','UTC' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role) SELECT org,admin,'super_admin' FROM money;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||name,'TERM-START-'||name,'apartment','multi_unit','active' FROM home,money;
INSERT INTO public.units(id,organization_id,property_id,unit_number,status,current_rent_amount,current_rent_currency)
SELECT unit,org,property,'A1','vacant',1000,'USD' FROM home,money;
INSERT INTO public.people(id,organization_id,display_name,party_type)
SELECT person,org,label||' '||name,'individual' FROM home,money
CROSS JOIN LATERAL (VALUES(owner,'Owner'),(tenant,'Tenant')) p(person,label);
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT org,person,kind,'active' FROM home,money
CROSS JOIN LATERAL (VALUES(owner,'owner'),(tenant,'tenant')) p(person,kind);
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property,owner,100,true,m-365 FROM home,money;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,created_by,updated_by)
SELECT lease,org,property,unit,tenant,lease_status,admin,admin FROM home,money;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
  rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,term.n,term.s,term.e,1000,'USD',5,'monthly',term.st,'authoritative',now(),admin,admin,admin FROM home,money
CROSS JOIN LATERAL (VALUES(1,m,starts-1,'active'),(2,starts,(starts+interval '6 months')::date,'upcoming')) term(n,s,e,st);
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,m,(starts+interval '6 months')::date,'through_ips','percentage',10,true,false,'individual',tenant,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin,admin,admin FROM home,money;

CREATE FUNCTION pg_temp.terms(which text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(status,', ' ORDER BY start_date) FROM public.lease_terms t,home WHERE t.lease_id=home.lease AND name=which $$;
CREATE FUNCTION pg_temp.bills() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(concat_ws(' ',i.id,i.billing_period_start,i.billing_period_end,i.total_amount,i.lifecycle),'; ' ORDER BY i.id)
  FROM public.tenant_invoices i JOIN home ON home.lease=i.lease_id $$;
CREATE FUNCTION pg_temp.next_month_price(key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.change_lease_price(org,lease,(m+interval '2 months')::date,900,0,false,key) FROM home,money WHERE name='due' $$;

SELECT app_private.try_current_month_rent(org,lease,'scheduled',now()) FROM home,money WHERE lease_status='active';
CREATE TEMP TABLE bills_before AS SELECT pg_temp.bills() AS bills;
SELECT isnt((SELECT bills FROM bills_before),NULL,'this month is billed before the job runs');

SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.next_month_price('price-before')$$,'22023','lease_price_month_outside_term',
  'before the job the old term refuses a new price for next month');
RESET ROLE;

SELECT is(app_private.run_due_lease_activations(now()),
  '{"failed":0,"processed":0,"termsFailed":0,"termsStarted":1}'::jsonb,'the job starts one renewed term');
SELECT is(pg_temp.terms('due'),'expired, active','the old term is finished and the new one is active');
SELECT is(pg_temp.terms('later'),'active, upcoming','a renewal that starts tomorrow waits');
SELECT is(pg_temp.terms('ended'),'active, upcoming','a lease that is over is not touched');
SELECT is(pg_temp.bills(),(SELECT bills FROM bills_before),'no bill changes');
SELECT is((SELECT string_agg(action,', ' ORDER BY action) FROM public.activity_logs l,money
  WHERE l.organization_id=org AND entity_type='lease_term' AND action IN ('authoritative_lease_term_finished','authoritative_lease_term_started')),
  'authoritative_lease_term_finished, authoritative_lease_term_started','both changes are in the activity log');
SELECT is(app_private.run_due_lease_activations(now())->>'termsStarted','0','running it again changes nothing');
SELECT app_private.try_current_month_rent(org,lease,'scheduled',now()) FROM home,money WHERE name='due';
SELECT is(pg_temp.bills(),(SELECT bills FROM bills_before),'the hourly rent job adds no second bill');

SELECT is(app_private.run_due_lease_activations(now()+interval '1 day')->>'termsStarted','1','tomorrow the waiting renewal starts');
SELECT is(pg_temp.terms('later'),'expired, active','the waiting lease is on its new term');

SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT pg_temp.next_month_price('price-after')$$,'the new term takes a new price for next month');
SELECT throws_ok($$SELECT app_private.start_due_lease_terms((SELECT org FROM money),current_date)$$,'42501',NULL,
  'staff cannot run the job step themselves');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
