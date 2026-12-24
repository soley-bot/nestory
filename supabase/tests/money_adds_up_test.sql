-- The money tests. Two units in one company are run through a month with the same
-- commands staff use, one entry of every type. After every entry each place that
-- shows an owner balance must show the same number, and at the end the owner
-- statement and the P&L must add up exactly to what was recorded.
--
-- These amounts are the contract. A change that needs one of them edited changes
-- the money math, so say so in the pull request.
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
INSERT INTO home(route) VALUES ('through_ips'),('direct_to_owner');
CREATE TEMP TABLE saved (name text PRIMARY KEY, id uuid);
GRANT ALL ON money,home,saved TO authenticated;

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT actor,'authenticated','authenticated',actor||'@test.invalid','{}','{}'
FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Money test','money-test' FROM money;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM money CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Home '||route,'MONEY-'||route,'apartment','multi_unit','active' FROM home,money;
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

UPDATE money SET bank=public.create_finance_account(org,'asset','bank','Money test bank',NULL,NULL,NULL,NULL,false,false,false);
UPDATE money SET cost_category=(
  SELECT a.id FROM public.finance_accounts a
  JOIN public.finance_account_category_links l ON l.account_id=a.id
  JOIN public.finance_categories c ON c.id=l.category_id
  WHERE a.organization_id=org AND a.account_class='expense' AND a.archived_at IS NULL AND a.property_id IS NULL
    AND c.namespace='owner_expense' AND c.archived_at IS NULL
  ORDER BY a.id LIMIT 1);

-- Every place that works out an owner balance, side by side.
CREATE FUNCTION pg_temp.balance(which text, place text) RETURNS numeric LANGUAGE sql AS $$
  SELECT CASE place
    WHEN 'pay owner' THEN (public.get_owner_available_withdrawal(org,property,owner,'USD',current_date)->>'owner_balance')::numeric
    WHEN 'finance page' THEN (SELECT f.running_balance FROM public.property_finance_positions f WHERE f.property_id=property)
    WHEN 'property account' THEN (SELECT coalesce(sum(e.balance_effect),0) FROM public.property_account_entries e WHERE e.property_id=property)
    WHEN 'owner statement' THEN (
      SELECT sum(l.closing_amount::numeric*CASE l.component WHEN 'owner_due_to_ips' THEN -1 ELSE 1 END)
      FROM public.get_owner_balance_ledger(org,property,owner,'USD',m,m) l
      WHERE l.component IN ('ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner'))
  END FROM home,money WHERE route=which $$;
CREATE FUNCTION pg_temp.parking(which text) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(m.owner_effect),0) FROM public.money_moves m JOIN home h ON h.property=m.property_id
  WHERE h.route=which AND m.kind='parking_received' $$;
CREATE FUNCTION pg_temp.profit(which text, class text) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(e.signed_amount),0) FROM home CROSS JOIN money
  CROSS JOIN LATERAL public.get_report_profit_loss_events_page(org,property,'USD',m,m_end,NULL,NULL,NULL,1000,true) e
  WHERE route=which AND e.economic_class=class $$;
CREATE FUNCTION pg_temp.deposit_held() RETURNS numeric LANGUAGE sql AS $$
  SELECT l.closing_amount::numeric FROM home CROSS JOIN money
  CROSS JOIN LATERAL public.get_owner_balance_ledger(org,property,owner,'USD',m,m) l
  WHERE route='through_ips' AND l.component='security_deposit_custody' $$;

-- After each entry: prepare the statement like staff do, then compare.
CREATE FUNCTION pg_temp.expect(step text, which text, expected numeric) RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE prepared jsonb;
BEGIN
  SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,m,'money-draft-'||which||'-'||step) INTO prepared
  FROM home,money WHERE route=which;
  RETURN NEXT is(prepared->>'status','ready',format('%s, %s: the statement can be prepared',which,step));
  RETURN QUERY SELECT is(pg_temp.balance(which,p),expected,format('%s, %s: %s shows %s',which,step,p,expected))
    FROM unnest(ARRAY['pay owner','finance page','property account']) p;
  -- The old owner account does not count parking yet, so it is behind by that amount.
  RETURN NEXT is(pg_temp.balance(which,'owner statement'),expected-pg_temp.parking(which),
    format('%s, %s: the old owner account shows the same without parking',which,step));
END $$;

SET LOCAL ROLE authenticated;

-- Starting balance: 100 for the first home, zero for the second.
INSERT INTO saved SELECT 'start-'||route||'-'||c,(public.submit_owner_opening_balance(org,property,owner,'USD',m,
  c::public.owner_balance_component,CASE WHEN route='through_ips' AND c='ips_held_owner_cash' THEN 100 ELSE 0 END,
  'Balance from the old file','Money test file',NULL,repeat('a',64),NULL,'money-start-'||route||c)->>'request_id')::uuid
FROM home,money,unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',reviewer::text,true) FROM money;
SELECT public.review_owner_opening_balance(org,id,'approve','Checked','money-start-ok-'||name) FROM saved,money WHERE name LIKE 'start-%';
SELECT set_config('request.jwt.claim.sub',admin::text,true) FROM money;
SELECT pg_temp.expect('starting balance','through_ips',100.00);
SELECT pg_temp.expect('starting balance','direct_to_owner',0.00);

-- Rent bill: 450 rent and a 10% fee; the first home also pays 25 parking.
SELECT public.set_lease_monthly_extras(org,lease,25,NULL) FROM home,money WHERE route='through_ips';
RESET ROLE;
SELECT app_private.try_generate_lease_rent_invoice(org,lease,m,m,'scheduled',admin) FROM home,money;
UPDATE home SET bill=(SELECT id FROM public.tenant_invoices i WHERE i.lease_id=home.lease);
SET LOCAL ROLE authenticated;
SELECT is((SELECT total_amount FROM public.tenant_invoices WHERE id=bill),475.00::numeric,'the tenant is asked for rent and parking') FROM home WHERE route='through_ips';
SELECT pg_temp.expect('rent bill','through_ips',55.00);
SELECT pg_temp.expect('rent bill','direct_to_owner',-45.00);

-- Rent received: by IPS for the first home, by the owner for the second.
CREATE FUNCTION pg_temp.lines(bill uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('lineId',id,'amount',amount) ORDER BY sort_order) FROM public.tenant_invoice_lines WHERE invoice_id=bill $$;
INSERT INTO saved SELECT 'rent',public.record_tenant_invoice_payment_with_account(org,bill,475,m+4,bank,'Rent',pg_temp.lines(bill),'money-rent')
FROM home,money WHERE route='through_ips';
INSERT INTO saved SELECT 'direct rent',public.confirm_owner_collected_rent(org,bill,450,m+4,'Rent',pg_temp.lines(bill),'money-direct-rent')
FROM home,money WHERE route='direct_to_owner';
SELECT pg_temp.expect('rent received','through_ips',530.00);
SELECT pg_temp.expect('rent received','direct_to_owner',-45.00);

-- The rent can be undone while nothing else has used it.
SAVEPOINT rent_only;
SELECT public.reverse_rent_payment(org,'through_ips',id,m+4,'Entered by mistake','money-undo-rent') FROM saved,money WHERE name='rent';
SELECT pg_temp.expect('undo rent','through_ips',55.00);
ROLLBACK TO rent_only;

-- Cost paid for the owner.
INSERT INTO saved SELECT 'cost-'||route,(public.post_expense_transaction(org,NULL,'Cleaner',m+9,'USD',bank,NULL,NULL,'owner',
  jsonb_build_array(jsonb_build_object('property_id',property,'unit_id',unit,'category_account_id',cost_category,'description','Cleaning',
    'amount','60.10','internal_markup_amount','0.00','owner_cash_amount','0.00')),'money-cost-'||route)->>'transaction_id')::uuid
FROM home,money;
SELECT pg_temp.expect('cost','through_ips',469.90);
SELECT pg_temp.expect('cost','direct_to_owner',-105.10);

-- Owner adds money.
INSERT INTO saved SELECT 'top-up-'||route,(public.record_owner_contribution(org,property,owner,'USD',m+11,80,'Top-up','money-top-up-'||route)->>'owner_cash_event_id')::uuid
FROM home,money;
SELECT pg_temp.expect('top-up','through_ips',549.90);
SELECT pg_temp.expect('top-up','direct_to_owner',-25.10);

-- Paid to the owner.
SELECT throws_ok($$SELECT public.record_owner_distribution(org,property,owner,'USD',549.91,m+19,'One cent too much','money-too-much')
  FROM home,money WHERE route='through_ips'$$,'23514',NULL,'an owner is never paid one cent more than the balance');
INSERT INTO saved SELECT 'payout',(public.record_owner_distribution(org,property,owner,'USD',200,m+19,'Payout','money-payout')->>'property_withdrawal_id')::uuid
FROM home,money WHERE route='through_ips';
SELECT is(public.record_owner_distribution(org,property,owner,'USD',200,m+19,'Payout','money-payout')->>'status','replayed','saving the same payout twice pays once')
FROM home,money WHERE route='through_ips';
SELECT pg_temp.expect('payout','through_ips',349.90);

-- Balance adjustment.
INSERT INTO saved SELECT 'adjustment-'||route,(public.record_owner_balance_adjustment(org,property,owner,m+21,-7.35,'Match the old file','money-adjust-'||route)->>'adjustment_id')::uuid
FROM home,money;
SELECT pg_temp.expect('adjustment','through_ips',342.55);
SELECT pg_temp.expect('adjustment','direct_to_owner',-32.45);

-- Deposit received: the tenant's money, never the owner's.
INSERT INTO saved SELECT 'deposit',public.record_lease_deposit_event_idempotent(org,deposit,
  (SELECT account_id FROM public.finance_account_roles r WHERE r.organization_id=org AND r.role_code='security_deposits'),
  'received',m,450,'Deposit','money-deposit') FROM home,money WHERE route='through_ips';
SELECT pg_temp.expect('deposit','through_ips',342.55);
SELECT is(pg_temp.deposit_held(),450.00::numeric,'the deposit is kept apart from the owner''s money');
SELECT is((SELECT sum(m.deposit_effect) FROM public.money_moves m WHERE m.property_id=property),450.00::numeric,'the money list holds the same deposit')
FROM home WHERE route='through_ips';

-- The money list: one row per entry, each naming its owner and who typed it.
SELECT is((SELECT count(*) FROM (SELECT FROM public.money_moves GROUP BY source_type,source_id HAVING count(*)>1) twice),0::bigint,'no entry is in the money list twice');
SELECT is((SELECT count(*) FROM public.money_moves m JOIN home h ON h.property=m.property_id
  WHERE m.owner_person_id IS DISTINCT FROM h.owner OR m.typed_by IS NULL OR m.typed_at IS NULL),0::bigint,'every row names its owner and who typed it');
SELECT results_eq($$SELECT m.kind,m.amount,m.owner_effect FROM public.money_moves m JOIN home h ON h.property=m.property_id
  WHERE h.route='direct_to_owner' AND m.kind='rent_paid_to_owner'$$,$$VALUES ('rent_paid_to_owner'::text,450.00::numeric(14,2),0.00::numeric(14,2))$$,
  'rent paid straight to the owner is listed and does not change the balance');
SELECT ok(NOT has_table_privilege('anon','public.money_moves','SELECT')
  AND NOT has_table_privilege('authenticated','public.money_moves','INSERT,UPDATE,DELETE'),'the money list is read-only and needs a sign-in');

-- The month adds up exactly to what was recorded.
SELECT is(pg_temp.profit('through_ips','owner_income'),475.00::numeric,'P&L income is the rent and parking billed');
SELECT is(pg_temp.profit('through_ips','owner_expense'),105.10::numeric,'P&L costs are the fee and the cleaning');
SELECT is(pg_temp.profit('direct_to_owner','owner_income'),0.00::numeric,'rent paid straight to the owner is not on the P&L');
SELECT is(pg_temp.profit('direct_to_owner','owner_expense'),105.10::numeric,'its fee and cost still are');
-- Parking is the owner's money, with no management fee on it.
SELECT is(pg_temp.parking('through_ips'),25.00::numeric,'parking received is the owner''s money');
SELECT is(100+pg_temp.profit('through_ips','owner_income')-pg_temp.profit('through_ips','owner_expense')+80-200-7.35,
  pg_temp.balance('through_ips','pay owner'),'start + profit + top-up - payout + adjustment is the owner''s balance');
SELECT is(0-pg_temp.profit('direct_to_owner','owner_expense')+80-7.35,pg_temp.balance('direct_to_owner','owner statement'),
  'the same sum holds when the owner collects the rent');

-- The owner's month, as four lines between the balance before and after.
SELECT results_eq($$SELECT s.opening_balance,s.rent_collected,s.costs,s.management_fee,s.paid_to_owner,s.other_changes,s.closing_balance
  FROM money CROSS JOIN LATERAL public.get_owner_statement_months(org,m) s JOIN home h ON h.property=s.property_id WHERE h.route='through_ips'$$,
  $$VALUES (100::numeric,475::numeric,60.10::numeric,45::numeric,200::numeric,72.65::numeric,342.55::numeric)$$,
  'the month''s lines add up to the owner''s balance');
SELECT results_eq($$SELECT s.rent_collected,s.rent_paid_to_owner,s.closing_balance
  FROM money CROSS JOIN LATERAL public.get_owner_statement_months(org,m) s JOIN home h ON h.property=s.property_id WHERE h.route='direct_to_owner'$$,
  $$VALUES (0::numeric,450::numeric,-32.45::numeric)$$,'rent paid straight to the owner is shown apart');
SELECT is((SELECT s.opening_balance FROM money CROSS JOIN LATERAL public.get_owner_statement_months(org,(m+interval '1 month')::date) s
  JOIN home h ON h.property=s.property_id WHERE h.route='through_ips'),342.55::numeric,'the next month starts from that balance');

-- Undo every entry, newest first. Each step must give back exactly its amount.
SELECT public.remove_owner_balance_adjustment(org,id,'Entered by mistake','money-undo-adjust') FROM saved,money WHERE name='adjustment-through_ips';
SELECT pg_temp.expect('undo adjustment','through_ips',349.90);
SELECT public.reverse_property_withdrawal(org,id,m+19,'Entered by mistake','money-undo-payout') FROM saved,money WHERE name='payout';
SELECT pg_temp.expect('undo payout','through_ips',549.90);
SELECT public.void_owner_contribution(org,id,'Entered by mistake','money-undo-top-up') FROM saved,money WHERE name='top-up-through_ips';
SELECT pg_temp.expect('undo top-up','through_ips',469.90);
SELECT public.reverse_expense_transaction(org,id,m+9,'Entered by mistake','money-undo-cost') FROM saved,money WHERE name='cost-through_ips';
SELECT pg_temp.expect('undo cost','through_ips',530.00);
SELECT lives_ok($$SELECT public.reverse_rent_payment(org,'through_ips',id,m+4,'Entered by mistake','money-undo-rent-late')
  FROM saved,money WHERE name='rent'$$,'rent used by a removed adjustment can still be undone');
SELECT pg_temp.expect('undo rent after everything else','through_ips',55.00);
SELECT is(pg_temp.profit('through_ips','owner_expense'),45.00::numeric,'only the fee is left on the P&L');
SELECT is(pg_temp.deposit_held(),450.00::numeric,'undoing owner entries never touches the deposit');

-- Publishing keeps what the owner was sent. Later fixes go to the next month.
CREATE FUNCTION pg_temp.publish(which text, for_month date, closing numeric) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.publish_owner_month_statement(org,property,owner,for_month,closing) FROM home,money WHERE route=which $$;
CREATE FUNCTION pg_temp.month_line(which text, for_month date) RETURNS TABLE(opening numeric, costs numeric, other numeric, closing numeric, late bigint, published boolean) LANGUAGE sql AS $$
  SELECT s.opening_balance,s.costs,s.other_changes,s.closing_balance,s.carried_forward_count,s.published_at IS NOT NULL
  FROM money CROSS JOIN LATERAL public.get_owner_statement_months(org,for_month) s JOIN home h ON h.property=s.property_id WHERE h.route=which $$;
SELECT throws_ok($$SELECT pg_temp.publish('through_ips',(m+interval '1 month')::date,55) FROM money$$,'22023','owner_month_not_ended','a month is published after it ends');
SELECT throws_ok($$SELECT pg_temp.publish('through_ips',m,54.99) FROM money$$,'40001','owner_month_changed','only the balance that was checked is published');
INSERT INTO saved SELECT 'published',pg_temp.publish('through_ips',m,55) FROM money;
SELECT is(pg_temp.publish('through_ips',m,55),id,'publishing twice publishes once') FROM saved,money WHERE name='published';
SELECT results_eq($$SELECT l.closing,l.published FROM money CROSS JOIN LATERAL pg_temp.month_line('direct_to_owner',m) l$$,
  $$VALUES (-32.45::numeric,false)$$,'publishing one owner leaves the others open');

-- A forgotten entry, dated in the published month.
SELECT public.record_owner_balance_adjustment(org,property,owner,m+2,-10,'Forgotten key copy','money-late-entry') FROM home,money WHERE route='through_ips';
SELECT results_eq($$SELECT l.* FROM money CROSS JOIN LATERAL pg_temp.month_line('through_ips',m) l$$,
  $$VALUES (100::numeric,0::numeric,0::numeric,55::numeric,0::bigint,true)$$,'the published month stays as sent');
SELECT results_eq($$SELECT l.* FROM money CROSS JOIN LATERAL pg_temp.month_line('through_ips',(m+interval '1 month')::date) l$$,
  $$VALUES (55::numeric,0::numeric,-10::numeric,45::numeric,1::bigint,false)$$,'the forgotten entry is its own line in the next month');

-- An entry that was sent and is then changed or taken out of the list.
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.owner_balance_adjustments SET signed_amount=-12.35 WHERE id=(SELECT id FROM saved WHERE name='adjustment-through_ips');
SET LOCAL session_replication_role=origin;
CREATE TEMP TABLE seen AS SELECT l.* FROM money CROSS JOIN LATERAL pg_temp.month_line('through_ips',m) l
  UNION ALL SELECT l.* FROM money CROSS JOIN LATERAL pg_temp.month_line('through_ips',(m+interval '1 month')::date) l;
CREATE TEMP TABLE seen_line AS SELECT v.owner_effect,v.corrects_source_id=v.source_id AS corrects FROM public.owner_statement_moves v
  WHERE v.source_id=(SELECT id FROM saved WHERE name='adjustment-through_ips') AND v.carried_forward;
SELECT results_eq('SELECT closing,late FROM seen','VALUES (55::numeric,0::bigint),(40::numeric,2::bigint)','a changed entry leaves the published month alone');
SELECT results_eq('SELECT owner_effect,corrects FROM seen_line','VALUES (-5::numeric(14,2),true)','only the difference is counted in the next month');
SET LOCAL session_replication_role=replica;
DELETE FROM public.owner_balance_adjustments WHERE id=(SELECT id FROM saved WHERE name='adjustment-through_ips');
SET LOCAL session_replication_role=origin;
SELECT results_eq($$SELECT v.owner_effect,v.carried_forward FROM public.owner_statement_moves v JOIN money ON v.statement_month>m
  WHERE v.source_id=(SELECT id FROM saved WHERE name='adjustment-through_ips')$$,'VALUES (7.35::numeric(14,2),true)','an entry taken out of the list is given back in the next month');

-- What was sent cannot be edited, and only signed-in staff can read it.
SELECT throws_ok('UPDATE public.owner_month_statements SET closing_balance=1','55000','owner_month_statement_immutable','a published month cannot be edited');
SELECT throws_ok('DELETE FROM public.owner_month_statement_lines','55000','owner_month_statement_immutable','its lines cannot be deleted');
SELECT ok(NOT has_table_privilege('authenticated','public.owner_month_statements','INSERT,UPDATE,DELETE')
  AND NOT has_table_privilege('anon','public.owner_month_statements','SELECT')
  AND NOT has_function_privilege('anon','public.publish_owner_month_statement(uuid,uuid,uuid,date,numeric)','EXECUTE'),'publishing needs a sign-in and the checked command');
SELECT set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
SELECT throws_ok($$SELECT pg_temp.publish('direct_to_owner',m,-32.45) FROM money$$,'42501','owner_month_publish_forbidden','someone outside the company cannot publish');
SELECT is((SELECT count(*) FROM money CROSS JOIN LATERAL public.get_owner_statement_months(org,m)),0::bigint,'or see any owner''s month');
SELECT * FROM finish();
ROLLBACK;
