-- Staff must be able to correct any entry after Nestory has used its money for a
-- cost, a fee or a payout. After every edit the owner balance changes only by the
-- edit, a payout never changes, no money is used twice, and the statement opens.
-- One home: 450 rent, 45 fee, a 60 cost, and 200 paid to the owner. 145 is left.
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
INSERT INTO public.organizations(id,name,slug) SELECT org,'Edit test','edit-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||route,'EDIT-'||route,'apartment','multi_unit','active' FROM home,money;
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

UPDATE money SET bank=public.create_finance_account(org,'asset','bank','Edit test bank',NULL,NULL,NULL,NULL,false,false,false);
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
  RETURN NEXT is(public.prepare_pilot_owner_statement_draft(org,h.property,h.owner,m,'edit-draft-'||step)->>'status','ready',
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
  RETURN NEXT ok(NOT EXISTS (SELECT FROM public.owner_component_movements d
      WHERE d.property_id=h.property AND d.component='ips_held_owner_cash' AND d.signed_amount<0 AND d.reversal_of_movement_id IS NULL
        AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=d.id)
        AND -d.signed_amount<>coalesce((SELECT sum(u.consumed_amount) FROM public.owner_cash_source_consumptions u WHERE u.consumer_movement_id=d.id
          AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=u.source_movement_id)),0)),
    step||': every payment out holds exactly its own amount');
END $$;
CREATE FUNCTION pg_temp.payouts() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(to_char(w.amount,'FM990.00')||' on day '||(w.withdrawal_date-m+1),',' ORDER BY w.withdrawal_date) FROM public.property_withdrawals w,home,money
  WHERE w.property_id=property AND w.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT FROM public.property_withdrawals r WHERE r.reversal_of_id=w.id) $$;
CREATE FUNCTION pg_temp.fix_rent(new_day int, new_amount numeric) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.correct_rent_payment(org,'through_ips',bill,id,m+4,450,'Rent',m+new_day-1,new_amount,'Rent','edit-rent-'||new_day||'-'||new_amount)
  FROM saved,home,money WHERE name='rent' $$;
CREATE FUNCTION pg_temp.fix_bill(rent numeric, fee numeric DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.correct_historical_rent(org,bill,rent,5,'Correct the monthly bill',
    CASE WHEN fee IS NULL THEN public.preview_historical_rent_correction(org,bill,rent,5)
      ELSE public.preview_historical_rent_correction(org,bill,rent,5,fee) END->>'previewHash','edit-bill-'||rent||coalesce('-'||fee,''),fee)
  FROM home,money WHERE fee IS NOT NULL
  UNION ALL
  SELECT public.correct_historical_rent(org,bill,rent,5,'Correct the monthly bill',
    public.preview_historical_rent_correction(org,bill,rent,5)->>'previewHash','edit-bill-'||rent)
  FROM home,money WHERE fee IS NULL $$;
CREATE FUNCTION pg_temp.fix_cost(new_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.replace_expense_transaction(org,id,'approved','Correct the cost',m+9,NULL,'Cleaner',m+9,'USD',bank,NULL,NULL,'owner',
    jsonb_build_array(jsonb_build_object('property_id',property,'unit_id',unit,'category_account_id',cost_category,'description','Cleaning',
      'amount',new_amount::text,'internal_markup_amount','0.00','owner_cash_amount',NULL)),'edit-cost-'||new_amount)
  FROM saved,home,money WHERE name='cost' $$;

-- In real use every save is its own transaction with its own time. This test runs
-- in one transaction, so give each use of money its real clock time.
ALTER TABLE public.owner_cash_source_consumptions ALTER COLUMN created_at SET DEFAULT clock_timestamp();

SELECT app_private.try_generate_lease_rent_invoice(org,lease,m,m,'scheduled',admin) FROM home,money;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i WHERE i.lease_id=home.lease);
SET LOCAL ROLE authenticated;

-- Zero starting balances, so the statement can open.
CREATE TEMP TABLE start AS SELECT (public.submit_owner_opening_balance(org,property,owner,'USD',m,c::public.owner_balance_component,0,
  'Balance from the old file','Edit test file',NULL,repeat('a',64),NULL,'edit-start-'||c)->>'request_id')::uuid AS id
FROM home,money,unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',reviewer::text,true) FROM money;
SELECT public.review_owner_opening_balance(org,id,'approve','Checked','edit-start-ok-'||id) FROM start,money;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;

-- A bill nobody paid can be deleted, together with its fee.
SAVEPOINT unpaid;
SELECT pg_temp.expect('bill',-45);
SELECT lives_ok($$SELECT public.void_tenant_invoice_checked(org,bill,(SELECT issue_date FROM public.tenant_invoices WHERE id=bill),
  (SELECT jsonb_agg(jsonb_build_object('id',l.id,'amount',l.amount::text)) FROM public.tenant_invoice_lines l WHERE l.invoice_id=bill),
  'Entered by mistake','edit-void-bill') FROM home,money$$,'an unpaid bill can be deleted');
SELECT pg_temp.expect('deleted bill',0);
ROLLBACK TO unpaid;

INSERT INTO saved SELECT 'rent',public.record_tenant_invoice_payment_with_account(org,bill,450,m+4,bank,'Rent',pg_temp.lines(bill),'edit-rent') FROM home,money;
INSERT INTO saved SELECT 'cost',(public.post_expense_transaction(org,NULL,'Cleaner',m+9,'USD',bank,NULL,NULL,'owner',
  jsonb_build_array(jsonb_build_object('property_id',property,'unit_id',unit,'category_account_id',cost_category,'description','Cleaning',
    'amount','60.00','internal_markup_amount','0.00','owner_cash_amount',NULL)),'edit-cost')->>'transaction_id')::uuid FROM home,money;
INSERT INTO saved SELECT 'payout',(public.record_owner_distribution(org,property,owner,'USD',200,m+19,'Payout','edit-payout')->>'property_withdrawal_id')::uuid
FROM home,money;
SELECT pg_temp.expect('start',145);
SAVEPOINT used;

-- Rent payment.
SELECT lives_ok($$SELECT pg_temp.fix_rent(5,440)$$,'a used rent payment can be made smaller');
SELECT pg_temp.expect('smaller payment',135);
SELECT is(pg_temp.payouts(),'200.00 on day 20','the payout keeps its amount and date');
ROLLBACK TO used;
SELECT lives_ok($$SELECT pg_temp.fix_rent(12,450)$$,'a used rent payment can move to a later day');
SELECT pg_temp.expect('later payment',145);
SELECT is(pg_temp.payouts(),'200.00 on day 20','the payout keeps its amount and date after a date change');
ROLLBACK TO used;
SELECT lives_ok($$SELECT pg_temp.fix_rent(5,210)$$,'costs and fees wait when only the payout is covered');
SELECT pg_temp.expect('payout first',-95);
ROLLBACK TO used;
SELECT throws_ok($$SELECT pg_temp.fix_rent(5,199)$$,'23514','owner_money_already_paid_out','rent cannot drop below what was already paid to the owner');
SELECT throws_ok($$SELECT pg_temp.fix_rent(25,450)$$,'23514','owner_money_already_paid_out','rent cannot move past a payout it paid for');
SELECT throws_ok($$SELECT public.reverse_rent_payment(org,'through_ips',id,m+4,'Entered by mistake','edit-undo-rent') FROM saved,money WHERE name='rent'$$,
  '23514','owner_money_already_paid_out','rent already paid to the owner cannot be removed');
SELECT pg_temp.expect('refused edits',145);
SELECT public.reverse_property_withdrawal(org,id,m+19,'Entered by mistake','edit-undo-payout') FROM saved,money WHERE name='payout';
SELECT lives_ok($$SELECT public.reverse_rent_payment(org,'through_ips',id,m+4,'Entered by mistake','edit-undo-rent') FROM saved,money WHERE name='rent'$$,
  'it can be removed after the payout is removed');
SELECT pg_temp.expect('removed payment',-105);
ROLLBACK TO used;

-- Rent bill and fee.
SELECT lives_ok($$SELECT pg_temp.fix_bill(500)$$,'the rent on a paid bill can go up');
SELECT pg_temp.expect('higher rent',140);
SELECT is((SELECT array_agg(p.received_date-m+1) FROM public.tenant_invoice_payments p,home,money WHERE p.invoice_id=bill
  AND p.reversal_of_id IS NULL AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments r WHERE r.reversal_of_id=p.id)),
  ARRAY[5],'the payment keeps the day it was received');
SELECT lives_ok($$SELECT pg_temp.fix_bill(480)$$,'the same bill can be corrected a second time');
SELECT pg_temp.expect('second bill correction',142);
SELECT lives_ok($$SELECT pg_temp.fix_bill(460)$$,'the same bill can be corrected a third time');
SELECT pg_temp.expect('third bill correction',144);
SELECT is(pg_temp.payouts(),'200.00 on day 20','the payout keeps its amount and date after three corrections');
ROLLBACK TO used;
SELECT ok(NOT (public.preview_historical_rent_correction(org,bill,400,5)->>'canApply')::boolean,'rent below the money received asks to fix the payment first') FROM home,money;
SELECT pg_temp.fix_rent(5,400);
SELECT lives_ok($$SELECT pg_temp.fix_bill(400)$$,'the rent can go down after the payment is corrected');
SELECT pg_temp.expect('lower rent',100);
ROLLBACK TO used;
SELECT lives_ok($$SELECT pg_temp.fix_bill(450,30)$$,'a used fee can go down');
SELECT pg_temp.expect('lower fee',160);
ROLLBACK TO used;
SELECT lives_ok($$SELECT pg_temp.fix_bill(450,300)$$,'a fee above the money left is saved and left owed');
SELECT pg_temp.expect('higher fee',-110);
SELECT is(pg_temp.payouts(),'200.00 on day 20','the payout keeps its amount and date after a fee change');
ROLLBACK TO used;

-- Cost.
SELECT lives_ok($$SELECT pg_temp.fix_cost(400)$$,'a cost above the money left is saved');
SELECT pg_temp.expect('higher cost',-195);
ROLLBACK TO used;
SELECT lives_ok($$SELECT pg_temp.fix_cost(50)$$,'a used cost can go down');
SELECT pg_temp.expect('lower cost',155);
ROLLBACK TO used;

-- Money from the owner, used by a second payout.
INSERT INTO saved SELECT 'top-up',(public.record_owner_contribution(org,property,owner,'USD',m+20,80,'Top-up','edit-top-up')->>'owner_cash_event_id')::uuid FROM home,money;
SELECT public.record_owner_distribution(org,property,owner,'USD',200,m+22,'Second payout','edit-payout-2') FROM home,money;
SELECT pg_temp.expect('top-up',25);
SAVEPOINT topped;
SELECT lives_ok($$SELECT public.correct_owner_contribution(org,id,m+20,70,'Top-up','Correct the amount','edit-top-up-fix') FROM saved,money WHERE name='top-up'$$,
  'used owner money can be made smaller');
SELECT pg_temp.expect('smaller top-up',15);
ROLLBACK TO topped;
SELECT lives_ok($$SELECT public.void_owner_contribution(org,id,'Entered by mistake','edit-top-up-undo') FROM saved,money WHERE name='top-up'$$,
  'used owner money can be removed while rent still covers the payouts');
SELECT pg_temp.expect('removed top-up',-55);
SELECT is(pg_temp.payouts(),'200.00 on day 20,200.00 on day 23','both payouts stay');
-- The second payout now holds the same rent in two parts. In real use both parts
-- move at one time, so use the time of the save here.
RESET ROLE;
ALTER TABLE public.owner_cash_source_consumptions ALTER COLUMN created_at SET DEFAULT now();
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.change_tenant_rent_receipt_date(org,bill,id,m+4,m+2,'edit-rent-earlier') FROM saved,home,money WHERE name='rent'$$,
  'rent used in two parts by one payout can move to an earlier day');
SELECT pg_temp.expect('earlier rent after two parts',-55);

SELECT * FROM finish();
ROLLBACK;
