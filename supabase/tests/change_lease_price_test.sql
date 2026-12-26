-- One command changes the rent and the parking inside one monthly price, also after
-- the month was billed and paid, and keeps the owner's money right.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE money AS SELECT
  '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AS org,
  gen_random_uuid() AS admin, gen_random_uuid() AS reviewer, gen_random_uuid() AS staff,
  gen_random_uuid() AS branch, gen_random_uuid() AS staff_role,
  (date_trunc('month',current_date)-interval '1 month')::date AS m,
  (date_trunc('month',current_date)+interval '3 months'-interval '1 day')::date AS m_end,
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
FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer,staff]) actor;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Price test','price-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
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
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
  rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,2,m_end+1,(m_end+1+interval '1 year'-interval '1 day')::date,700,'USD',5,'monthly','upcoming','authoritative',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,m,(m_end+1+interval '1 year'-interval '1 day')::date,route,'percentage',10,true,false,'individual',tenant,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,amount,currency,status)
SELECT deposit,org,lease,800,'USD','pending' FROM home,money WHERE route='through_ips';

UPDATE money SET bank=public.create_finance_account(org,'asset','bank','Price test bank',NULL,NULL,NULL,NULL,false,false,false);
UPDATE money SET cost_category=(
  SELECT a.id FROM public.finance_accounts a
  JOIN public.finance_account_category_links l ON l.account_id=a.id
  JOIN public.finance_categories c ON c.id=l.category_id
  WHERE a.organization_id=org AND a.account_class='expense' AND a.archived_at IS NULL AND a.property_id IS NULL
    AND c.namespace='owner_expense' AND c.archived_at IS NULL
  ORDER BY a.id LIMIT 1);

CREATE FUNCTION pg_temp.lines(bill uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('lineId',id,'amount',amount) ORDER BY sort_order) FROM public.tenant_invoice_lines WHERE invoice_id=bill $$;
CREATE FUNCTION pg_temp.expect(step text, expected numeric, today numeric) RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE h home; org uuid; m date;
BEGIN
  SELECT * INTO h FROM home; SELECT money.org,money.m INTO org,m FROM money;
  RETURN NEXT is(public.prepare_pilot_owner_statement_draft(org,h.property,h.owner,m,'draft-'||step)->>'status','ready',
    step||': the statement opens');
  RETURN NEXT is((public.get_owner_available_withdrawal(org,h.property,h.owner,'USD',current_date)->>'owner_balance')::numeric,today,
    format('%s: the owner balance today is %s',step,today));
  RETURN NEXT is((SELECT sum(l.closing_amount::numeric*CASE l.component WHEN 'owner_due_to_ips' THEN -1 ELSE 1 END)
    FROM public.get_owner_balance_ledger(org,h.property,h.owner,'USD',m,m) l
    WHERE l.component IN ('ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner')),expected,step||': the statement shows its month-end balance');
  RETURN NEXT ok(NOT EXISTS (SELECT FROM (SELECT sum(sum(signed_amount)) OVER (ORDER BY event_date) held
      FROM public.owner_component_movements WHERE property_id=h.property AND component='ips_held_owner_cash' GROUP BY event_date) d WHERE held<0),
    step||': held money is never below zero');
  RETURN NEXT ok(NOT EXISTS (SELECT FROM public.owner_component_movements s
      JOIN public.owner_cash_source_consumptions u ON u.source_movement_id=s.id
      WHERE s.property_id=h.property
        AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=u.consumer_movement_id)
      GROUP BY s.id,s.signed_amount HAVING sum(u.consumed_amount)>s.signed_amount),
    step||': no money is used twice');
END $$;

SET LOCAL ROLE authenticated;
INSERT INTO saved SELECT 'start-'||c,(public.submit_owner_opening_balance(org,property,owner,'USD',m,
  c::public.owner_balance_component,0,
  'Balance from the old file','Price test file',NULL,repeat('a',64),NULL,'price-start-'||c)->>'request_id')::uuid
FROM home,money,unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',reviewer::text,true) FROM money;
SELECT public.review_owner_opening_balance(org,id,'approve','Checked','price-start-ok-'||name) FROM saved,money WHERE name LIKE 'start-%';
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
-- Last month is billed 800 + 25 parking. This month is billed 800 with no parking.
RESET ROLE;
SELECT app_private.try_generate_lease_rent_invoice(org,lease,month::date,month::date,'scheduled',admin)
FROM home,money,generate_series(m,m+interval '1 month',interval '1 month') month;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i,money WHERE i.lease_id=home.lease AND i.billing_period_start=m);
SELECT app_private.add_lease_parking_to_rent_bill(bill,25,admin) FROM home,money;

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
-- Each payment that still counts on the first bill: day, bill total, paid before, left to pay.
CREATE FUNCTION pg_temp.receipts() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(concat_ws(' ','day',p.received_date-m,'total',v#>>'{invoice,total_amount}',
    'before',v#>>'{payment,amount_previously_paid}','left',v#>>'{payment,remaining_balance}'),'; ' ORDER BY p.received_date,p.amount)
  FROM home CROSS JOIN money JOIN public.tenant_invoice_payments p ON p.invoice_id=home.bill
    CROSS JOIN LATERAL public.get_tenant_commercial_document_publication_source(money.org,'receipt',p.id) v
  WHERE p.reversal_of_id IS NULL AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments r WHERE r.reversal_of_id=p.id) $$;
SET LOCAL ROLE authenticated;

SELECT is(pg_temp.bills(),'1: rent 800.00 paid 0, parking 25.00 paid 0; 2: rent 800.00 paid 0','the bills before');
INSERT INTO saved SELECT 'rent',public.record_tenant_invoice_payment_with_account(org,bill,700,m+4,bank,'Bank 77',
  (SELECT jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',700)) FROM public.tenant_invoice_lines l WHERE l.invoice_id=bill AND l.line_type='rent'),
  'price-paid-700') FROM home,money;
SELECT pg_temp.expect('before',620.00,540.00);
SAVEPOINT paid;

-- The real case: 700 a month including 25 parking, and the renewal the same.
SELECT is(pg_temp.price(0,675,25,true,'price-change-1')->>'billsChanged','2','both bills change');
SELECT is(pg_temp.bills(),'1: rent 675.00 paid 675.00, parking 25.00 paid 25.00; 2: rent 675.00 paid 0, parking 25.00 paid 0',
  'both bills are 675 + 25 and the 700 pays the first one in full');
SELECT is(pg_temp.receipts(),'day 4 total 700.00 before 0.00 left 0.00','the payment gets its receipt after the price change');
SELECT is((SELECT array_agg(balance_due ORDER BY billing_period_start) FROM public.tenant_invoice_balances b,home WHERE b.lease_id=home.lease),
  ARRAY[0,700]::numeric[],'the tenant owes nothing for the first month');
SELECT is((SELECT count(*)::text||' '||min(p.amount)||' '||min(p.reference)||' '||(min(p.received_date)=(SELECT m+4 FROM money))
  FROM public.tenant_invoice_payments p,home WHERE p.invoice_id=bill AND p.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments r WHERE r.reversal_of_id=p.id)),'1 700.00 Bank 77 · Historical rent correction true',
  'the payment keeps its amount, reference and day');
SELECT is((SELECT string_agg(rent_amount::text,', ' ORDER BY start_date) FROM public.lease_terms t,home WHERE t.lease_id=home.lease
  AND t.status IN ('active','upcoming')),'675.00, 675.00','the lease and its renewal are 675');
SELECT is((SELECT monthly_parking_amount FROM public.leases l,home WHERE l.id=home.lease),25.00::numeric,'new bills get the parking');
SELECT pg_temp.expect('changed',632.50,565.00);
CREATE TEMP TABLE before AS SELECT count(*) n FROM public.tenant_invoice_payments p,home WHERE p.invoice_id=bill;
SELECT is(pg_temp.price(0,675,25,true,'price-change-1')->>'billsChanged','2','a retry returns the first answer');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,home WHERE p.invoice_id=bill),(SELECT n FROM before),'a retry saves nothing twice');
SELECT is(pg_temp.price(0,675,25,true,'price-change-same')->>'billsChanged','0','saving the same price again changes no bill');
SELECT pg_temp.expect('same again',632.50,565.00);
SELECT throws_ok($$SELECT pg_temp.price(0,700,0,false,'price-change-back')$$,'23514','lease_price_parking_already_billed',
  'parking that was already paid is not removed silently');
SELECT lives_ok($$SELECT pg_temp.price(1,650,0,false,'price-change-later')$$,'an unpaid later month can lose its parking');
SELECT is(pg_temp.bills(),'1: rent 675.00 paid 675.00, parking 25.00 paid 25.00; 2: rent 650.00 paid 0, parking 0.00 paid 0','only the later month changed');
ROLLBACK TO paid;

-- Receipts when the first bill was paid in two parts, and when only a part was paid.
SELECT public.record_tenant_invoice_payment_with_account(org,bill,100,m+6,bank,'Second part',
  (SELECT jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',100)) FROM public.tenant_invoice_lines l WHERE l.invoice_id=bill AND l.line_type='rent'),
  'price-paid-100') FROM home,money;
SELECT pg_temp.price(0,675,125,false,'price-two-parts');
SELECT is(pg_temp.bills(),'1: rent 675.00 paid 675.00, parking 125.00 paid 125.00; 2: rent 675.00 paid 0, parking 125.00 paid 0','two payments cover the new price');
SELECT is(pg_temp.receipts(),'day 4 total 800.00 before 0.00 left 100.00; day 6 total 800.00 before 700.00 left 0.00',
  'both payments get a receipt, in the order they were paid');
ROLLBACK TO paid;
SELECT pg_temp.price(0,750,50,false,'price-part-paid');
SELECT is(pg_temp.receipts(),'day 4 total 800.00 before 0.00 left 100.00','a part payment gets its receipt when parking is added');
ROLLBACK TO paid;

-- From the second month only, renewal kept.
SELECT is(pg_temp.price(1,675,25,false,'price-change-2')->>'billsChanged','1','only the later bill changes');
SELECT is(pg_temp.bills(),'1: rent 800.00 paid 700.00, parking 25.00 paid 0; 2: rent 675.00 paid 0, parking 25.00 paid 0','the paid month stays');
SELECT is((SELECT rent_amount FROM public.lease_terms t,home WHERE t.lease_id=home.lease AND t.status='upcoming'),700.00::numeric,'the renewal stays');
ROLLBACK TO paid;

-- The lease has the right rent already, but last month's bill does not.
SELECT pg_temp.price(1,675,25,false,'price-later-first');
SELECT lives_ok($$SELECT pg_temp.price(0,675,25,false,'price-then-earlier')$$,'an earlier month can be changed after a later one');
SELECT is(pg_temp.bills(),'1: rent 675.00 paid 675.00, parking 25.00 paid 25.00; 2: rent 675.00 paid 0, parking 25.00 paid 0','both bills agree');
SELECT pg_temp.expect('earlier after later',632.50,565.00);
ROLLBACK TO paid;

-- Staff who are not administrators correct the later month first, then the earlier one.
RESET ROLE;
INSERT INTO public.organization_branches(id,organization_id,name,code) SELECT branch,org,'Price branch','PRICE' FROM money;
SELECT set_config('app.property_branch_assignment_context',
  (SELECT capability_token FROM app_private.property_branch_assignment_context_capability WHERE singleton),true);
UPDATE public.properties SET branch_id=branch FROM money WHERE id=(SELECT property FROM home);
SELECT set_config('app.property_branch_assignment_context','off',true);
INSERT INTO public.organization_roles(id,organization_id,name) SELECT staff_role,org,'Price staff' FROM money;
INSERT INTO public.organization_role_permissions(organization_id,role_id,permission_key)
SELECT org,staff_role,k::public.organization_permission_key FROM money,
  unnest(ARRAY['leases.view','leases.prepare','leases.change_terms','finance.view','finance.record_payments','finance.correct_records']) k;
INSERT INTO public.organization_members(organization_id,user_id,role,branch_id,custom_role_id)
SELECT org,staff,'custom',branch,staff_role FROM money;
INSERT INTO public.organization_authorization_states(organization_id,ordinary_access_enabled) SELECT org,true FROM money
  ON CONFLICT (organization_id) DO UPDATE SET ordinary_access_enabled=true;
SELECT set_config('request.jwt.claim.sub',staff::text,true) FROM money;
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT pg_temp.price(1,675,25,false,'staff-later-first')$$,'staff can change the later month');
SELECT lives_ok($$SELECT pg_temp.price(0,675,25,false,'staff-then-earlier')$$,'staff can then change the earlier month');
SELECT is(pg_temp.bills(),'1: rent 675.00 paid 675.00, parking 25.00 paid 25.00; 2: rent 675.00 paid 0, parking 25.00 paid 0','staff get the same bills as an administrator');
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
SELECT pg_temp.expect('staff earlier after later',632.50,565.00);
ROLLBACK TO paid;

-- The payment was already used for a cost and a payout.
SELECT public.record_owner_distribution(org,property,owner,'USD',540,m+10,'Payout','price-payout') FROM home,money;
SELECT lives_ok($$SELECT pg_temp.price(0,675,25,true,'price-change-3')$$,'the price changes after a payout');
SELECT pg_temp.expect('after a payout',92.50,25.00);
ROLLBACK TO paid;

-- The owner's Not clear mark moves with the payment.
SELECT public.flag_finance_entry_not_clear(org,'tenant_invoice_payment',id,false,'Ask which day') FROM saved,money WHERE name='rent';
SELECT pg_temp.price(0,675,25,true,'price-change-4');
SELECT is((SELECT string_agg(f.note,',') FROM public.finance_entry_flags f JOIN public.tenant_invoice_payments p ON p.id=f.source_id
  JOIN home ON home.bill=p.invoice_id WHERE f.status='open' AND p.id<>(SELECT id FROM saved WHERE name='rent')),'Ask which day','the Not clear mark stays');
ROLLBACK TO paid;

-- Refused with a clear reason, and nothing is saved.
SELECT throws_ok($$SELECT pg_temp.price(0,600,25,true,'price-refused-1')$$,'23514','lease_price_below_money_received','less than the tenant paid');
SELECT throws_ok($$SELECT pg_temp.price(0,0,25,true,'price-refused-2')$$,'22023','lease_price_invalid','no rent');
SELECT throws_ok($$SELECT pg_temp.price(-1,675,25,true,'price-refused-3')$$,'22023','lease_price_month_outside_term','a month before the lease');
SELECT throws_ok($$SELECT pg_temp.price(3,675,25,true,'price-refused-5')$$,'22023','lease_price_month_too_late','a month too far ahead');
SELECT is(pg_temp.bills(),'1: rent 800.00 paid 700.00, parking 25.00 paid 0; 2: rent 800.00 paid 0','nothing changed');
SELECT set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
SELECT throws_ok($$SELECT pg_temp.price(0,675,25,true,'price-refused-4')$$,'42501',NULL,'someone outside the team cannot change the price');

SELECT * FROM finish();
ROLLBACK;
