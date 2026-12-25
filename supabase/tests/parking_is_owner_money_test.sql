-- Parking the tenant pays is the owner's money. It follows the same rules as rent
-- when a payment or the rent is corrected. Other tenant charges stay out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE money AS SELECT
  '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AS org,
  gen_random_uuid() AS admin, gen_random_uuid() AS reviewer,
  (date_trunc('month',current_date)-interval '1 month')::date AS m,
  (date_trunc('month',current_date)-interval '1 day')::date AS m_end,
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
INSERT INTO public.organizations(id,name,slug) SELECT org,'Parking test','parking-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||route,'PARKING-TEST-'||route,'apartment','multi_unit','active' FROM home,money;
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
SELECT org,lease,1,m,m_end,450,'USD',5,'monthly','active','authoritative',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,collection_route,
  management_fee_mode,management_fee_value,charge_management_fee_when_active,full_management_fee_during_proration,
  billing_recipient_kind,billing_recipient_person_id,rent_calculation_timezone,short_month_due_day_rule,
  lease_start_proration_rule,lease_end_proration_rule,mid_period_rent_change_rule,charge_through_lease_end,rule_source,
  confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,m,m_end,route,'percentage',10,true,false,'individual',tenant,'UTC','last_calendar_day',
  'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),admin,admin,admin FROM home,money;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,amount,currency,status)
SELECT deposit,org,lease,450,'USD','pending' FROM home,money WHERE route='through_ips';

UPDATE money SET bank=public.create_finance_account(org,'asset','bank','Parking test bank',NULL,NULL,NULL,NULL,false,false,false);
UPDATE money SET cost_category=(
  SELECT a.id FROM public.finance_accounts a
  JOIN public.finance_account_category_links l ON l.account_id=a.id
  JOIN public.finance_categories c ON c.id=l.category_id
  WHERE a.organization_id=org AND a.account_class='expense' AND a.archived_at IS NULL AND a.property_id IS NULL
    AND c.namespace='owner_expense' AND c.archived_at IS NULL
  ORDER BY a.id LIMIT 1);

CREATE FUNCTION pg_temp.lines(bill uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('lineId',id,'amount',amount) ORDER BY sort_order) FROM public.tenant_invoice_lines WHERE invoice_id=bill $$;
CREATE FUNCTION pg_temp.expect(step text, expected numeric) RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE h home; org uuid; m date;
BEGIN
  SELECT * INTO h FROM home; SELECT money.org,money.m INTO org,m FROM money;
  RETURN NEXT is(public.prepare_pilot_owner_statement_draft(org,h.property,h.owner,m,'draft-'||step)->>'status','ready',
    step||': the statement opens');
  RETURN NEXT is((public.get_owner_available_withdrawal(org,h.property,h.owner,'USD',current_date)->>'owner_balance')::numeric,expected,
    format('%s: the owner balance is %s',step,expected));
  RETURN NEXT is((SELECT sum(l.closing_amount::numeric*CASE l.component WHEN 'owner_due_to_ips' THEN -1 ELSE 1 END)
    FROM public.get_owner_balance_ledger(org,h.property,h.owner,'USD',m,m) l
    WHERE l.component IN ('ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner')),expected,step||': the statement shows the same balance');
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
-- A zero starting balance, so the statement can be prepared.
INSERT INTO saved SELECT 'start-'||route||'-'||c,(public.submit_owner_opening_balance(org,property,owner,'USD',m,
  c::public.owner_balance_component,0,
  'Balance from the old file','Parking test file',NULL,repeat('a',64),NULL,'parking-start-'||route||c)->>'request_id')::uuid
FROM home,money,unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',reviewer::text,true) FROM money;
SELECT public.review_owner_opening_balance(org,id,'approve','Checked','parking-start-ok-'||name) FROM saved,money WHERE name LIKE 'start-%';
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
SELECT public.set_lease_monthly_extras(org,lease,25,NULL) FROM home,money;
RESET ROLE;
SELECT app_private.try_generate_lease_rent_invoice(org,lease,m,m,'scheduled',admin) FROM home,money;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i WHERE i.lease_id=home.lease);
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect('bill',-45.00);
INSERT INTO saved SELECT 'rent',public.record_tenant_invoice_payment_with_account(org,bill,475,m+4,bank,'Rent',pg_temp.lines(bill),'parking-rent') FROM home,money;
SELECT is((SELECT string_agg(label||' '||amount,', ' ORDER BY label) FROM public.property_account_entries e,home WHERE e.property_id=property AND category='rent_income'),
  'Parking 25.00, Rent 450.00','the property account names the parking');
SELECT is((SELECT running_balance FROM public.property_finance_positions f,home WHERE f.property_id=property),430.00::numeric,'the Finance page counts parking before the statement is prepared');
SELECT pg_temp.expect('paid',430.00);

-- Correct the payment.
SAVEPOINT paid;
SELECT public.change_tenant_rent_receipt_date(org,bill,id,m+4,m+6,'parking-new-date') FROM saved,home,money WHERE name='rent';
SELECT pg_temp.expect('new date',430.00);
ROLLBACK TO paid;
SELECT public.correct_rent_payment(org,'through_ips',bill,id,m+4,475,'Rent',m+4,460,'Rent','parking-less') FROM saved,home,money WHERE name='rent';
SELECT pg_temp.expect('15 less received',415.00);
ROLLBACK TO paid;
SELECT public.reverse_rent_payment(org,'through_ips',id,m+4,'Entered by mistake','parking-remove') FROM saved,money WHERE name='rent';
SELECT pg_temp.expect('payment removed',-45.00);
ROLLBACK TO paid;

-- Correct the rent. The parking keeps its place in the balance.
SELECT public.correct_historical_rent(org,bill,500,5,'Correct the monthly bill',
  public.preview_historical_rent_correction(org,bill,500,5)->>'previewHash','parking-rent-500') FROM home,money;
SELECT pg_temp.expect('rent 500, fee 50',425.00);
ROLLBACK TO paid;

-- The owner can be paid the parking.
SELECT public.record_owner_distribution(org,property,owner,'USD',430,m+10,'Payout','parking-payout') FROM home,money;
SELECT pg_temp.expect('paid out',0.00);
ROLLBACK TO paid;

-- A second parking payment, removed before and after it has an owner share.
INSERT INTO saved SELECT 'extra-line',(public.create_manual_tenant_charge_with_account(org,lease,
  (SELECT a.id FROM public.finance_accounts a WHERE a.organization_id=org AND a.normalized_name='parking'),
  m,m+5,25,'Second parking','parking-extra')->>'lineId')::uuid FROM home,money;
INSERT INTO saved SELECT 'extra',public.record_tenant_invoice_payment_with_account(org,l.invoice_id,25,m+5,bank,'Second parking',
  jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',25)),'parking-extra-paid')
FROM public.tenant_invoice_lines l JOIN saved s ON s.id=l.id AND s.name='extra-line',home,money;
SELECT is((SELECT count(*) FROM public.tenant_invoice_payment_allocations a JOIN public.owner_event_allocation_sets o ON o.source_line_id=a.id
  JOIN saved s ON s.id=a.payment_id AND s.name='extra'),0::bigint,'the second parking payment has no owner share yet');
SAVEPOINT extra;
SELECT lives_ok($$SELECT public.reverse_tenant_invoice_payment(org,id,m+5,'Entered twice','parking-extra-gone') FROM saved,money WHERE name='extra'$$,
  'parking without an owner share can be removed');
SELECT pg_temp.expect('second parking removed first',430.00);
SELECT is((SELECT running_balance FROM public.property_finance_positions f,home WHERE f.property_id=property),430.00::numeric,'the Finance page agrees after the removal');
ROLLBACK TO extra;
SELECT lives_ok($$SELECT public.reverse_rent_payment(org,'through_ips',id,m+5,'Entered twice','parking-extra-gone') FROM saved,money WHERE name='extra'$$,
  'the payment screen can remove it too');
SELECT pg_temp.expect('second parking removed on the payment screen',430.00);
ROLLBACK TO extra;
SELECT pg_temp.expect('second parking kept',455.00);
SELECT lives_ok($$SELECT public.reverse_tenant_invoice_payment(org,id,m+5,'Entered twice','parking-extra-gone') FROM saved,money WHERE name='extra'$$,
  'parking with an owner share can be removed');
SELECT pg_temp.expect('second parking removed later',430.00);
ROLLBACK TO paid;

-- A utilities charge is not the owner's money.
SELECT public.create_manual_tenant_charge(org,lease,'utilities',m,m+5,30,'Water','parking-utilities') FROM home,money;
SELECT public.record_tenant_invoice_payment_with_account(org,i.invoice_id,30,m+6,bank,'Water',
  jsonb_build_array(jsonb_build_object('lineId',i.id,'amount',30)),'parking-utilities-paid')
FROM public.tenant_invoice_lines i,home,money WHERE i.organization_id=org AND i.description='Water';
SELECT is((SELECT count(*) FROM public.tenant_invoice_payment_allocations WHERE amount=30),1::bigint,'the utilities charge is paid');
SELECT pg_temp.expect('utilities paid',430.00);
SELECT is((SELECT running_balance FROM public.property_finance_positions f,home WHERE f.property_id=property),430.00::numeric,'the Finance page leaves utilities out');

SELECT * FROM finish();
ROLLBACK;
