-- change_lease_price on a lease whose last bill is for part of a month.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE money AS SELECT
  '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AS org,
  gen_random_uuid() AS admin,
  (date_trunc('month',current_date)-interval '1 month')::date AS m,
  (date_trunc('month',current_date)+interval '14 days')::date AS m_end;
CREATE TEMP TABLE home (
  route text PRIMARY KEY, property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  owner uuid DEFAULT gen_random_uuid(), tenant uuid DEFAULT gen_random_uuid(), lease uuid DEFAULT gen_random_uuid(),
  deposit uuid DEFAULT gen_random_uuid(), bill uuid, rent_line uuid, parking_line uuid
);
INSERT INTO home(route) VALUES ('through_ips');
CREATE TEMP TABLE saved (name text PRIMARY KEY, id uuid);
GRANT ALL ON money,home,saved TO authenticated;

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT admin,'authenticated','authenticated',admin||'@test.invalid','{}','{}' FROM money;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Price test','price-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,admin,'super_admin' FROM money;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||route,'PRICE-TEST-'||route,'apartment','multi_unit','active' FROM home,money;
INSERT INTO public.units(id,organization_id,property_id,unit_number,status,current_rent_amount,current_rent_currency)
SELECT unit,org,property,'A1','vacant',800,'USD' FROM home,money;
INSERT INTO public.people(id,organization_id,display_name,party_type)
SELECT person,org,label||' '||route,'individual' FROM home,money
CROSS JOIN LATERAL (VALUES(owner,'Owner'),(tenant,'Tenant')) p(person,label);
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT org,person,kind,'active' FROM home,money
CROSS JOIN LATERAL (VALUES(owner,'owner'),(tenant,'tenant')) p(person,kind);
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property,owner,100,true,m-365 FROM home,money;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,created_by,updated_by)
SELECT lease,org,property,unit,tenant,'active',admin,admin FROM home,money;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
  rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,1,m,m_end,800,'USD',5,'monthly','active','authoritative',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,m,m_end,route,'percentage',10,true,false,'individual',tenant,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin,admin,admin FROM home,money;

-- New bills get 25 parking. Last month is a full bill; this month ends on day 15.
UPDATE public.leases SET monthly_parking_amount=25 WHERE id=(SELECT lease FROM home);
SELECT app_private.try_generate_lease_rent_invoice(org,lease,month::date,month::date,'scheduled',admin)
FROM home,money,generate_series(m,m+interval '1 month',interval '1 month') month;
CREATE FUNCTION pg_temp.bills() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(row_number||': '||parts,'; ' ORDER BY row_number) FROM (
    SELECT row_number() OVER (ORDER BY i.billing_period_start),
      (SELECT string_agg(k.kind||' '||k.amount||' paid '||k.paid,', ' ORDER BY k.kind DESC) FROM (
        SELECT CASE WHEN l.line_type='rent' THEN 'rent' ELSE 'parking' END kind,sum(l.amount) amount,
          sum(coalesce((SELECT sum(a.signed_amount) FROM public.tenant_invoice_payment_allocations a WHERE a.invoice_line_id=l.id),0)) paid
        FROM public.tenant_invoice_lines l WHERE l.invoice_id=i.id GROUP BY 1) k) parts
    FROM public.tenant_invoices i,home WHERE i.lease_id=home.lease AND i.lifecycle='issued') b $$;
CREATE FUNCTION pg_temp.price(from_offset integer,rent numeric,parking numeric,renew boolean,key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.change_lease_price(org,lease,(m+make_interval(months=>from_offset))::date,rent,parking,renew,key) FROM home,money $$;
CREATE FUNCTION pg_temp.price(from_offset integer,rent numeric,parking numeric,key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.change_lease_price(org,lease,(m+make_interval(months=>from_offset))::date,rent,parking,false,key) FROM home,money $$;
-- 15 days of this month's amount, rounded like the bill.
CREATE FUNCTION pg_temp.part(amount numeric) RETURNS numeric LANGUAGE sql AS $$
  SELECT round(amount*15/extract(day FROM m+interval '2 months'-interval '1 day')::numeric,2) FROM money $$;
CREATE FUNCTION pg_temp.expected(first text,parking numeric) RETURNS text LANGUAGE sql AS $$
  SELECT '1: '||first||'; 2: rent '||pg_temp.part(800)||' paid 0, parking '||pg_temp.part(parking)||' paid 0' $$;
SET LOCAL ROLE authenticated;

SELECT is(pg_temp.bills(),pg_temp.expected('rent 800.00 paid 0, parking 25.00 paid 0',25),'the part-month bill starts with part of the parking');
SAVEPOINT start;
SELECT is(pg_temp.price(0,800,25,'part-same')->>'billsChanged','0','saving the same price changes no bill');
SELECT is(pg_temp.bills(),pg_temp.expected('rent 800.00 paid 0, parking 25.00 paid 0',25),'the part-month parking is not raised to a full month');
SELECT is(pg_temp.price(0,800,50,'part-more')->>'billsChanged','2','more parking changes both bills');
SELECT is(pg_temp.bills(),pg_temp.expected('rent 800.00 paid 0, parking 50.00 paid 0',50),'the part-month bill gets part of the new parking');
SELECT is(pg_temp.price(0,800,30,'part-less')->>'billsChanged','2','less parking changes both bills');
SELECT is(pg_temp.bills(),pg_temp.expected('rent 800.00 paid 0, parking 30.00 paid 0',30),'the part-month bill gets part of the lower parking');
ROLLBACK TO start;
SELECT throws_ok($$SELECT pg_temp.price(0,700,25,'part-rent')$$,'22023','issued_rent_change_period_mismatch','a new rent on a part-month bill is still refused');
SELECT is(pg_temp.bills(),pg_temp.expected('rent 800.00 paid 0, parking 25.00 paid 0',25),'and nothing is saved');

SELECT * FROM finish();
ROLLBACK;
