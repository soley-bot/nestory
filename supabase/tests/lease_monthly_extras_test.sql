-- Runs in an empty local schema clone. Only the lease and membership in this fixture are used.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE rent_setting AS SELECT
  '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AS org, gen_random_uuid() AS other_org,
  gen_random_uuid() AS admin_id, gen_random_uuid() AS finance_id, gen_random_uuid() AS foreign_admin_id,
  gen_random_uuid() AS property_id, gen_random_uuid() AS unit_id, gen_random_uuid() AS tenant_id,
  gen_random_uuid() AS lease_id, gen_random_uuid() AS owner_id, NULL::timestamptz AS original_version, NULL::timestamptz AS manual_version;
GRANT SELECT, UPDATE ON rent_setting TO authenticated;

INSERT INTO public.organizations(id,name,slug,operational_timezone)
SELECT org,'Pilot fixture','pilot','UTC' FROM rent_setting UNION ALL
SELECT other_org,'Other fixture','other-rent-setting','UTC' FROM rent_setting;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,is_anonymous)
SELECT actor,'authenticated','authenticated',actor::text||'@test.invalid','{}','{}',false
FROM rent_setting CROSS JOIN LATERAL unnest(ARRAY[admin_id,finance_id,foreign_admin_id]) actor;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at,aal)
SELECT gen_random_uuid(),id,now(),now(),'aal1' FROM auth.users;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,admin_id,'super_admin' FROM rent_setting UNION ALL
SELECT org,finance_id,'finance_manager' FROM rent_setting UNION ALL
SELECT other_org,foreign_admin_id,'super_admin' FROM rent_setting;

CREATE FUNCTION pg_temp.sign_in(actor uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated',
    'aud','authenticated','is_anonymous',false,'session_id',id,
    'exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,true)
  FROM auth.sessions WHERE user_id=actor;
$$;
INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
SELECT org,1,'frozen',(date_trunc('month',current_date)-interval '1 month')::date FROM rent_setting;
UPDATE app_private.financial_write_controls SET status='open' WHERE organization_id=(SELECT org FROM rent_setting);
SELECT pg_temp.sign_in(admin_id) FROM rent_setting;
SELECT set_config('request.headers','{"x-nestory-financial-generation":"1"}',true);
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property_id,org,'Rent setting unit','RENT-1','apartment','multi_unit','active' FROM rent_setting;
INSERT INTO public.units(id,organization_id,property_id,unit_number,status,current_rent_amount,current_rent_currency)
SELECT unit_id,org,property_id,'A1','vacant',450,'USD' FROM rent_setting;
INSERT INTO public.people(id,organization_id,display_name,party_type)
SELECT tenant_id,org,'Synthetic tenant','individual' FROM rent_setting;
INSERT INTO public.person_roles(organization_id,person_id,role) SELECT org,tenant_id,'tenant' FROM rent_setting;
INSERT INTO public.people(id,organization_id,display_name,party_type)
SELECT owner_id,org,'Synthetic owner','individual' FROM rent_setting;
INSERT INTO public.person_roles(organization_id,person_id,role) SELECT org,owner_id,'owner' FROM rent_setting;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_label,ownership_percent,is_primary,started_on,created_by,updated_by)
SELECT org,property_id,owner_id,'Primary owner',100,true,(date_trunc('month',current_date)-interval '2 months')::date,admin_id,admin_id FROM rent_setting;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,created_by,updated_by)
SELECT lease_id,org,property_id,unit_id,tenant_id,'active',admin_id,admin_id FROM rent_setting;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
  rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease_id,1,(date_trunc('month',current_date)-interval '1 month')::date,current_date+interval '1 year',
  450,'USD',7,'monthly','active','authoritative',now(),admin_id,admin_id,admin_id FROM rent_setting;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease_id,property_id,(date_trunc('month',current_date)-interval '1 month')::date,current_date+interval '1 year',
  'through_ips','percentage',10,true,false,'individual',tenant_id,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin_id,admin_id,admin_id FROM rent_setting;

SELECT ok(NOT has_function_privilege('anon','public.set_lease_monthly_extras(uuid,uuid,numeric,numeric)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.set_lease_monthly_extras(uuid,uuid,numeric,numeric)','EXECUTE'),
  'only signed-in callers can enter the command');
SELECT is(app_private.lease_month_parking(25,450,900),12.50::numeric,'parking follows a part month');
SELECT is(app_private.lease_month_parking(NULL,450,450),0::numeric,'no parking means nothing to add');

CREATE TEMP TABLE bulk AS SELECT (date_trunc('month',current_date)-interval '1 month')::date AS month, NULL::jsonb AS row_data, NULL::jsonb AS posted;
GRANT SELECT,UPDATE ON bulk TO authenticated;

SELECT pg_temp.sign_in(foreign_admin_id) FROM rent_setting;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.set_lease_monthly_extras(org,lease_id,25,50) FROM rent_setting$$,'42501',NULL,
  'someone from another organization cannot change the lease');
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.sign_in(admin_id) FROM rent_setting;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.set_lease_monthly_extras(org,lease_id,-1,50) FROM rent_setting$$,'22023','lease_monthly_extras_invalid',
  'a negative amount is refused');
SELECT is(public.set_lease_monthly_extras(org,lease_id,25,50),lease_id,'parking and the lowest fee are saved') FROM rent_setting;
UPDATE bulk SET row_data=(SELECT row FROM rent_setting s CROSS JOIN LATERAL jsonb_array_elements(
  to_jsonb(public.preview_pilot_bulk_rent(s.org,bulk.month,p_property => s.property_id))) row WHERE row->>'leaseId'=s.lease_id::text);
SELECT is(row_data-'token' @> '{"status":"ready","rent":450,"fee":50,"parking":25}'::jsonb,true,'the preview shows rent, parking and the lowest fee') FROM bulk;
UPDATE bulk SET posted=public.post_pilot_bulk_rent((SELECT org FROM rent_setting),month,
  jsonb_build_array(jsonb_build_object('id',row_data->>'leaseId','token',row_data->>'token')),(SELECT property_id FROM rent_setting));
SELECT is(posted->0->>'status','generated','the past month is billed with the previewed amounts') FROM bulk;
SELECT is(public.set_lease_monthly_extras(org,lease_id,0,0),lease_id,'zero clears both amounts') FROM rent_setting;
RESET ROLE;
RESET SESSION AUTHORIZATION;

SELECT is((SELECT total_amount FROM public.tenant_invoices WHERE lease_id=(SELECT lease_id FROM rent_setting) AND billing_period_start=(SELECT month FROM bulk)),475.00::numeric,'the bill asks for rent and parking together');
SELECT is((SELECT string_agg(line_type||':'||customer_label||':'||amount,',' ORDER BY sort_order) FROM public.tenant_invoice_lines WHERE invoice_id=(SELECT id FROM public.tenant_invoices WHERE lease_id=(SELECT lease_id FROM rent_setting) AND billing_period_start=(SELECT month FROM bulk))),
  'rent:Rent:450.00,other:Parking:25.00','rent and parking are separate lines');
SELECT is((SELECT sum(i.amount_due) FROM public.finance_income_items i JOIN public.tenant_invoice_lines l ON l.income_item_id=i.id WHERE l.invoice_id=(SELECT id FROM public.tenant_invoices WHERE lease_id=(SELECT lease_id FROM rent_setting) AND billing_period_start=(SELECT month FROM bulk))),
  475.00::numeric,'both lines can be paid');
SELECT is((SELECT fee_mode||':'||amount FROM public.management_fee_occurrences WHERE lease_id=(SELECT lease_id FROM rent_setting) AND fee_date=(SELECT month FROM bulk)),'flat:50.00','the lowest fee replaces the smaller percentage fee');
SELECT is((SELECT count(*) FROM public.activity_logs WHERE action='lease_monthly_extras_changed' AND entity_id=(SELECT lease_id FROM rent_setting)),2::bigint,'every change is in the history');

SELECT app_private.try_generate_lease_rent_invoice(org,lease_id,date_trunc('month',current_date)::date,current_date,'scheduled',admin_id) FROM rent_setting;
SELECT is((SELECT total_amount||':'||management_fee_amount FROM public.tenant_invoices WHERE lease_id=(SELECT lease_id FROM rent_setting) AND billing_period_start=date_trunc('month',current_date)::date),
  '450.00:45.00','a lease without these amounts is billed as before');
SELECT is((SELECT total_amount FROM public.tenant_invoices WHERE lease_id=(SELECT lease_id FROM rent_setting) AND billing_period_start<date_trunc('month',current_date)::date),475.00::numeric,
  'clearing the amounts leaves the old bill alone');

SELECT ok(pg_get_functiondef('app_private.release_departed_rent_fee(uuid,uuid)'::regprocedure) LIKE '%c.code=''parking''%',
  'a parking line does not stop a bill for an empty month from being voided');

SELECT * FROM finish();
ROLLBACK;
