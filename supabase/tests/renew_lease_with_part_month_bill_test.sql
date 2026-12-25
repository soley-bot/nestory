-- A lease that ends on the 14th already has a part-month bill when staff renew it.
-- The renewal is saved and the bill becomes a full month at the old rent.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE money AS SELECT
  '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AS org,
  gen_random_uuid() AS admin, gen_random_uuid() AS reviewer,
  date_trunc('month',current_date)::date AS m,
  date_trunc('month',current_date)::date+13 AS m_end,
  NULL::uuid AS bank, NULL::uuid AS cost_category;
CREATE TEMP TABLE home (
  route text PRIMARY KEY, property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  owner uuid DEFAULT gen_random_uuid(), tenant uuid DEFAULT gen_random_uuid(), lease uuid DEFAULT gen_random_uuid(),
  deposit uuid DEFAULT gen_random_uuid(), bill uuid, rent_line uuid, parking_line uuid
);
INSERT INTO home(route) VALUES ('through_ips');
CREATE TEMP TABLE saved (name text PRIMARY KEY, id uuid);
GRANT ALL ON money,home,saved TO authenticated;

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT actor,'authenticated','authenticated',actor||'@test.invalid','{}','{}'
FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Renewal test','renewal-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||route,'RENEWAL-TEST-'||route,'apartment','multi_unit','active' FROM home,money;
INSERT INTO public.units(id,organization_id,property_id,unit_number,status,current_rent_amount,current_rent_currency)
SELECT unit,org,property,'A1','vacant',450,'USD' FROM home,money;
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
SELECT org,lease,1,(m-interval '1 year')::date,m_end,450,'USD',5,'monthly','active','authoritative',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,(m-interval '1 year')::date,m_end,route,'percentage',10,true,false,'individual',tenant,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,amount,currency,status)
SELECT deposit,org,lease,450,'USD','pending' FROM home,money WHERE route='through_ips';

UPDATE money SET bank=public.create_finance_account(org,'asset','bank','Renewal test bank',NULL,NULL,NULL,NULL,false,false,false);
UPDATE money SET cost_category=(
  SELECT a.id FROM public.finance_accounts a
  JOIN public.finance_account_category_links l ON l.account_id=a.id
  JOIN public.finance_categories c ON c.id=l.category_id
  WHERE a.organization_id=org AND a.account_class='expense' AND a.archived_at IS NULL AND a.property_id IS NULL
    AND c.namespace='owner_expense' AND c.archived_at IS NULL
  ORDER BY a.id LIMIT 1);

CREATE FUNCTION pg_temp.lines(bill uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('lineId',id,'amount',amount) ORDER BY sort_order) FROM public.tenant_invoice_lines WHERE invoice_id=bill $$;

CREATE FUNCTION pg_temp.renew(start_on date, new_rent numeric DEFAULT 500) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.renew_lease_with_billing(org,lease,start_on,(m+interval '1 year')::date+13,new_rent,'USD',5,'monthly',
    (SELECT id FROM public.lease_terms t WHERE t.lease_id=home.lease AND t.term_sequence=1),
    (SELECT id FROM public.lease_billing_terms b WHERE b.lease_id=home.lease ORDER BY effective_from LIMIT 1),'renew-'||start_on)
  FROM home,money $$;
-- What the bill asks for now, what the tenant still owes, and the fee.
CREATE FUNCTION pg_temp.bill_now() RETURNS text LANGUAGE sql AS $$
  SELECT format('%s asked, %s owed, %s fee',
    (SELECT sum(l.amount) FROM public.tenant_invoice_lines l WHERE l.invoice_id=bill),
    (SELECT b.balance_due FROM public.tenant_invoice_balances b WHERE b.id=bill),
    (SELECT sum(f.amount) FROM public.management_fee_occurrences f WHERE f.tenant_invoice_id=bill)) FROM home $$;
CREATE FUNCTION pg_temp.part(amount numeric) RETURNS numeric LANGUAGE sql AS $$
  SELECT round(amount*14/extract(day FROM (m+interval '1 month - 1 day'))::int,2) FROM money $$;

SAVEPOINT unbilled;
UPDATE public.leases SET monthly_parking_amount=25 WHERE id=(SELECT lease FROM home);
SELECT app_private.try_generate_lease_rent_invoice(org,lease,m,m,'scheduled',admin) FROM home,money;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i WHERE i.lease_id=home.lease);
SET LOCAL ROLE authenticated;
SELECT is((SELECT total_amount FROM public.tenant_invoices,home WHERE id=bill),pg_temp.part(450)+round(25*pg_temp.part(450)/450,2),'the bill starts as 14 days of rent and parking');
SAVEPOINT billed;

SELECT lives_ok($$SELECT pg_temp.renew(m_end+1) FROM money$$,'the lease can be renewed from the next day');
SELECT is(pg_temp.bill_now(),'475.00 asked, 475.00 owed, 45.00 fee','the bill is a full month at the old rent');
SELECT is((SELECT count(*) FROM public.tenant_invoices i,home WHERE i.lease_id=lease),1::bigint,'no second bill is made');
SELECT is((SELECT rent_amount||' from day '||(start_date-m+1) FROM public.lease_terms t,home,money WHERE t.lease_id=lease AND term_sequence=2),'500.00 from day 15','the new rent is on the new term');
SELECT is((SELECT count(*) FROM public.lease_billing_terms b,home WHERE b.lease_id=lease),2::bigint,'the billing rules carry forward');
SELECT lives_ok($$SELECT pg_temp.renew(m_end+1) FROM money$$,'a double click is safe');
SELECT is(pg_temp.bill_now(),'475.00 asked, 475.00 owed, 45.00 fee','and changes nothing more');
ROLLBACK TO billed;

SELECT lives_ok($$SELECT pg_temp.renew(m_end) FROM money$$,'the lease can be renewed from its old end date');
SELECT is(pg_temp.bill_now(),'475.00 asked, 475.00 owed, 45.00 fee','the bill is a full month here too');
SELECT is((SELECT start_date-m+1 FROM public.lease_terms t,home,money WHERE t.lease_id=lease AND term_sequence=2),15,'the day already billed stays on the old term');
ROLLBACK TO billed;

SELECT throws_ok($$SELECT pg_temp.renew(m_end+3) FROM money$$,'22023','renewal_dates_must_follow_term','a gap between the terms is still refused');
SELECT is(pg_temp.bill_now(),(SELECT format('%s asked, %s owed, %s fee',t,t,round(pg_temp.part(450)*0.1,2)) FROM (SELECT total_amount t FROM public.tenant_invoices,home WHERE id=bill) x),
  'and leaves the bill alone');
ROLLBACK TO billed;

-- The tenant already paid the part-month bill.
SELECT public.record_tenant_invoice_payment_with_account(org,bill,(SELECT total_amount FROM public.tenant_invoices WHERE id=bill),m,bank,'Rent',pg_temp.lines(bill),'renew-paid') FROM home,money;
SELECT lives_ok($$SELECT pg_temp.renew(m_end+1) FROM money$$,'a paid part-month bill does not stop the renewal');
SELECT is(pg_temp.bill_now(),format('475.00 asked, %s owed, 45.00 fee',475-pg_temp.part(450)-round(25*pg_temp.part(450)/450,2)),'the tenant owes only the rest of the month');
SELECT is((public.get_owner_available_withdrawal(org,property,owner,'USD',current_date)->>'owner_balance')::numeric,
  pg_temp.part(450)+round(25*pg_temp.part(450)/450,2)-45,'the owner has the money received less the full fee') FROM home,money;
ROLLBACK TO billed;

-- A renewal that ends inside the billed month is not a full month.
RESET ROLE;
SELECT throws_ok($$SELECT app_private.complete_renewed_month_bill(org,lease,m_end+1,m_end+3,gen_random_uuid()) FROM home,money$$,
  '55000','renewal_month_bill_needs_review','a renewal ending in the same month does not make a full bill');

-- An amount corrected by hand is kept.
RESET ROLE;
SELECT app_private.correct_effective_month_rent(org,bill,300,5,'Agreed with the tenant',
  app_private.build_historical_rent_correction_preview(org,bill,300,5)->>'previewHash','renew-by-hand') FROM home,money;
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT pg_temp.renew(m_end+1) FROM money$$,'a corrected bill does not stop the renewal');
SELECT is((SELECT sum(amount) FROM public.tenant_invoice_lines,home WHERE invoice_id=bill AND line_type='rent'),300.00::numeric,'the corrected amount is kept');
ROLLBACK TO billed;

-- A minimum fee of 40 on the part month grows to the full month's 45.
ROLLBACK TO unbilled;
UPDATE public.leases SET minimum_management_fee=40 WHERE id=(SELECT lease FROM home);
SELECT app_private.try_generate_lease_rent_invoice(org,lease,m,m,'scheduled',admin) FROM home,money;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i WHERE i.lease_id=home.lease);
SET LOCAL ROLE authenticated;
SELECT is((SELECT management_fee_amount FROM public.tenant_invoices,home WHERE id=bill),40.00::numeric,'the part month has the minimum fee');
SELECT lives_ok($$SELECT pg_temp.renew(m_end+1) FROM money$$,'a minimum fee does not stop the renewal');
SELECT is(pg_temp.bill_now(),'450.00 asked, 450.00 owed, 45.00 fee','the fee is the full month''s fee');

SELECT * FROM finish();
ROLLBACK;
