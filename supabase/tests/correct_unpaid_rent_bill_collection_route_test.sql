BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic rent bills, one property per scenario, then the real checked command.
CREATE TEMP TABLE route_scope (
  scenario text PRIMARY KEY, route text NOT NULL,
  org uuid DEFAULT 'c0110000-0000-4000-8000-000000000001',
  property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  person uuid DEFAULT gen_random_uuid(), invoice uuid DEFAULT gen_random_uuid(),
  lease uuid DEFAULT gen_random_uuid(), term uuid DEFAULT gen_random_uuid(),
  month_start date DEFAULT (date_trunc('month',current_date)-interval '2 months')::date
);
INSERT INTO route_scope(scenario,route) VALUES
 ('unpaid','direct_to_owner'),('collected','direct_to_owner'),('void','through_ips'),('closed','through_ips'),('locked','through_ips');
-- The locked bill sits in an earlier month, because the company lock covers every property.
UPDATE route_scope SET month_start=(month_start-interval '2 months')::date WHERE scenario='locked';
GRANT SELECT ON route_scope TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES ('c0110000-0000-4000-8000-000000000011','authenticated','authenticated','route-admin@test.invalid','{}','{}'),
 ('c0110000-0000-4000-8000-000000000012','authenticated','authenticated','route-outsider@test.invalid','{}','{}');
INSERT INTO public.organizations(id,name,slug) VALUES ('c0110000-0000-4000-8000-000000000001','Route fixture','route-fixture');
INSERT INTO public.organization_members(organization_id,user_id,role)
VALUES ('c0110000-0000-4000-8000-000000000001','c0110000-0000-4000-8000-000000000011','super_admin');
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Route fixture','ROUTE-'||property,'apartment' FROM route_scope;
INSERT INTO public.units(id,organization_id,property_id,unit_number) SELECT unit,org,property,'Synthetic 1303' FROM route_scope;
INSERT INTO public.people(id,organization_id,display_name) SELECT person,org,'Synthetic person' FROM route_scope;
-- The bill's lease and billing term must exist: PostgreSQL rechecks the foreign
-- keys of a row that is updated in the transaction that inserted it.
INSERT INTO public.leases(id,organization_id,property_id,primary_tenant_person_id) SELECT lease,org,property,person FROM route_scope;
INSERT INTO public.lease_billing_terms(id,organization_id,lease_id,property_id,effective_from,effective_to,confirmed_by,
 collection_route,management_fee_mode,management_fee_value,billing_recipient_kind,billing_recipient_person_id)
SELECT term,org,lease,property,month_start,(month_start+interval '1 year')::date,'c0110000-0000-4000-8000-000000000011',
 route,'percentage',10,'individual',person FROM route_scope;
INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,
 total_amount,lifecycle,voided_at,voided_by)
SELECT invoice,org,'ROUTE-'||invoice,property,unit,lease,term,
 month_start,(month_start+interval '1 month - 1 day')::date,month_start,month_start,route,'individual',person,'Synthetic tenant',1300,
 CASE WHEN scenario='void' THEN 'void' ELSE 'issued' END,
 CASE WHEN scenario='void' THEN now() END,
 CASE WHEN scenario='void' THEN 'c0110000-0000-4000-8000-000000000011'::uuid END FROM route_scope;
-- The owner already confirmed this rent, so its bill must stay on its route.
INSERT INTO public.owner_collection_confirmation_allocations(organization_id,confirmation_id,invoice_id,invoice_line_id,income_item_id,amount,signed_amount,allocation_order)
SELECT org,gen_random_uuid(),invoice,gen_random_uuid(),gen_random_uuid(),1300,1300,1 FROM route_scope WHERE scenario='collected';
-- The owner month of this bill is closed.
WITH revision AS (SELECT gen_random_uuid() AS id)
INSERT INTO public.owner_close_series(organization_id,property_id,owner_person_id,currency,month_start,state,active_revision_id,current_closed_revision_id,created_by,state_changed_by)
SELECT org,property,person,'USD',month_start,'closed',revision.id,revision.id,
 'c0110000-0000-4000-8000-000000000011','c0110000-0000-4000-8000-000000000011' FROM route_scope,revision WHERE scenario='closed';
-- The company locked the month of this bill.
INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,month_start,true,'Route fixture lock','c0110000-0000-4000-8000-000000000011' FROM route_scope WHERE scenario='locked';
SET LOCAL session_replication_role=origin;

SELECT ok(NOT has_function_privilege('anon','public.correct_unpaid_rent_bill_collection_route(uuid,uuid,text,text,text,text)','EXECUTE'),
 'signed-out callers cannot run the correction');
SELECT ok(NOT has_function_privilege('service_role','public.correct_unpaid_rent_bill_collection_route(uuid,uuid,text,text,text,text)','EXECUTE'),
 'the service role cannot run the correction');

SELECT set_config('request.jwt.claim.sub','c0110000-0000-4000-8000-000000000012',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','IPS collects this rent','route-outsider-1') FROM route_scope WHERE scenario='unpaid'$$,
 '42501',NULL,'a user outside the organization is refused');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub','c0110000-0000-4000-8000-000000000011',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','short','route-invalid-1') FROM route_scope WHERE scenario='unpaid'$$,
 '22023','rent_bill_route_correction_invalid','a short reason is refused');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','through_ips','IPS collects this rent','route-invalid-2') FROM route_scope WHERE scenario='unpaid'$$,
 '22023','rent_bill_route_correction_invalid','the new collector must differ');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','direct_to_owner','Owner collects this rent','route-stale-1') FROM route_scope WHERE scenario='unpaid'$$,
 '40001','rent_bill_route_sources_changed','a bill that changed since the screen loaded is refused');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','IPS collects this rent','route-collected-1') FROM route_scope WHERE scenario='collected'$$,
 '23514','rent_bill_route_already_collected','a bill with collected money keeps its route');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','direct_to_owner','Owner collects this rent','route-void-1') FROM route_scope WHERE scenario='void'$$,
 '23514','rent_bill_route_not_correctable','a void bill is refused');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','direct_to_owner','Owner collects this rent','route-closed-1') FROM route_scope WHERE scenario='closed'$$,
 '55000','rent_bill_route_month_closed','a bill in a closed owner month is refused');

SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','direct_to_owner','Owner collects this rent','route-locked-1') FROM route_scope WHERE scenario='locked'$$,
 '55000','rent_bill_route_month_closed','a bill in a locked company month is refused');

SELECT is((SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','IPS collects this rent','route-success-1')->>'collection_route'
 FROM route_scope WHERE scenario='unpaid'),'through_ips','an unpaid bill moves to the company route');
SELECT is((SELECT i.collection_route FROM route_scope s JOIN public.tenant_invoices i ON i.id=s.invoice WHERE s.scenario='unpaid'),
 'through_ips','the bill now carries the new route');
SELECT is((SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','IPS collects this rent','route-success-1')->>'previous_route'
 FROM route_scope WHERE scenario='unpaid'),'direct_to_owner','the same request replays its first answer');
SELECT throws_ok($$SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'direct_to_owner','through_ips','A different reason','route-success-1') FROM route_scope WHERE scenario='unpaid'$$,
 '22023',NULL,'a different request cannot reuse the key');
SELECT is((SELECT public.correct_unpaid_rent_bill_collection_route(org,invoice,'through_ips','direct_to_owner','Owner collects this rent','route-success-2')->>'collection_route'
 FROM route_scope WHERE scenario='unpaid'),'direct_to_owner','the bill can move back to the owner route');
RESET ROLE;

SELECT is((SELECT count(*) FROM route_scope s JOIN public.activity_logs l ON l.entity_id=s.invoice
 WHERE s.scenario='unpaid' AND l.entity_type='tenant_invoice' AND l.action='corrected_collection_route'
   AND l.actor_id='c0110000-0000-4000-8000-000000000011'),2::bigint,'each change is written to the activity log once');
SELECT is((SELECT count(*) FROM route_scope s JOIN public.tenant_invoices i ON i.id=s.invoice
 WHERE s.scenario<>'unpaid' AND i.collection_route<>s.route),0::bigint,'refused bills keep their route');
SELECT is((SELECT i.total_amount FROM route_scope s JOIN public.tenant_invoices i ON i.id=s.invoice WHERE s.scenario='unpaid'),
 1300::numeric,'the amount of the bill is unchanged');

SELECT * FROM finish();
ROLLBACK;
