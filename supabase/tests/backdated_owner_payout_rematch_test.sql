BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Staff enter an old payout after later charges were already paid. Later
-- charges keep their amounts. They keep their dates while there is money,
-- otherwise they wait for the next money. No cash may be used twice. Dates are counted from the first day of the month three months ago.
CREATE TEMP TABLE payout_case (
  scenario text PRIMARY KEY,
  org uuid DEFAULT '752a87b8-bd04-4a45-9cb8-00687af66e73',
  actor uuid DEFAULT 'c5000000-0000-4000-8000-000000000001',
  owner_id uuid DEFAULT gen_random_uuid(), property_id uuid DEFAULT gen_random_uuid(),
  lease_id uuid DEFAULT gen_random_uuid(), m0 date DEFAULT (date_trunc('month',current_date)-interval '3 months')::date
);
INSERT INTO payout_case(scenario) VALUES ('emmanuel'),('needed'),('chain'),('payout'),('closed'),('reversed'),('owes'),('waits');
GRANT SELECT ON payout_case TO authenticated;

SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT DISTINCT actor,'authenticated','authenticated','backdated-payout@test.invalid','{}'::jsonb,'{}'::jsonb FROM payout_case;
INSERT INTO public.organizations(id,name,slug) SELECT DISTINCT org,'Backdated payout test','backdated-payout-test' FROM payout_case;
INSERT INTO public.organization_members(organization_id,user_id,role) SELECT DISTINCT org,actor,'super_admin' FROM payout_case;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property_id,org,'Payout '||scenario,'BDP-'||scenario,'apartment' FROM payout_case;
INSERT INTO public.people(id,organization_id,display_name) SELECT owner_id,org,'Owner '||scenario FROM payout_case;
INSERT INTO public.person_roles(organization_id,person_id,role,status) SELECT org,owner_id,'owner','active' FROM payout_case;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property_id,owner_id,100,true,m0-365 FROM payout_case;

CREATE FUNCTION pg_temp.day(t payout_case, months int, days int) RETURNS date LANGUAGE sql AS $$
  SELECT (t.m0+make_interval(months=>months))::date+days-1 $$;
CREATE FUNCTION pg_temp.receive(which text, months int, days int, paid numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t payout_case; bill uuid:=gen_random_uuid(); line uuid:=gen_random_uuid(); income uuid:=gen_random_uuid();
  payment uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); on_day date;
BEGIN
  SELECT * INTO STRICT t FROM payout_case WHERE scenario=which;
  on_day:=pg_temp.day(t,months,days);
  INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,lease_id,billing_term_id,
    billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
  VALUES(bill,t.org,'BDP-'||bill,t.property_id,t.lease_id,gen_random_uuid(),date_trunc('month',on_day)::date,
    (date_trunc('month',on_day)+interval '1 month - 1 day')::date,on_day,on_day,'through_ips','individual',t.owner_id,'Tenant',paid)
  ON CONFLICT (organization_id,lease_id,billing_period_start) DO UPDATE SET total_amount=excluded.total_amount RETURNING id INTO bill;
  INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,income_item_id,property_id,line_type,customer_label,amount,sort_order,currency,recognized_on)
  VALUES(line,t.org,bill,income,t.property_id,'rent','Rent',paid,1,'USD',date_trunc('month',on_day)::date);
  INSERT INTO public.finance_receipts(id,organization_id,property_id,received_date,amount,payer_label,reconciliation_source_id,settlement_contract_version)
  VALUES(receipt,t.org,t.property_id,on_day,paid,'Tenant',bank,'income_settlement.v1');
  INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
  VALUES(payment,t.org,bill,'BDP-'||payment,on_day,paid,bank);
  INSERT INTO public.tenant_invoice_payment_allocations(organization_id,payment_id,invoice_id,invoice_line_id,income_item_id,finance_receipt_id,amount,allocation_order)
  VALUES(t.org,payment,bill,line,income,receipt,paid,1);
END; $$;
CREATE FUNCTION pg_temp.charge(which text, months int, days int, cost numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t payout_case; duty uuid:=gen_random_uuid(); bill uuid; line uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); on_day date;
BEGIN
  SELECT * INTO STRICT t FROM payout_case WHERE scenario=which;
  on_day:=pg_temp.day(t,months,days);
  INSERT INTO public.finance_expense_items(id,organization_id,property_id,expense_type,vendor_label,invoice_date,paid_date,amount,category,status)
  VALUES(item,t.org,t.property_id,'vendor_bill','Cleaner',on_day,on_day,cost,'cleaning','paid');
  INSERT INTO public.ips_expense_responsibilities(id,organization_id,property_id,finance_expense_item_id,responsibility,responsible_person_id,
    customer_category,customer_label,internal_cost_amount,customer_total_amount,held_cash_amount,ips_advance_amount,idempotency_key,owner_invoice_line_id)
  VALUES(duty,t.org,t.property_id,item,'owner',t.owner_id,'cleaning','Cleaning',cost,cost,cost,0,'bdp-duty-'||duty,line);
  INSERT INTO public.finance_payments(id,organization_id,property_id,paid_date,amount,payee_label,reconciliation_source_id)
  VALUES(duty,t.org,t.property_id,on_day,cost,'Cleaner',duty);
  INSERT INTO public.finance_payment_allocations(id,organization_id,payment_id,expense_item_id,amount,property_id,currency,paid_date,
    reconciliation_source_id,economic_scope_snapshot,expense_type_snapshot,signed_amount,settlement_contract_version)
  VALUES(duty,t.org,duty,item,cost,t.property_id,'USD',on_day,duty,'property_expense','vendor_bill',-cost,'expense_approval.v1');
  SELECT id INTO bill FROM public.owner_invoices
  WHERE property_id=t.property_id AND billing_period_start=date_trunc('month',on_day)::date;
  IF NOT FOUND THEN
    INSERT INTO public.owner_invoices(organization_id,property_id,owner_person_id,invoice_number,billing_period_start,issue_date,due_date)
    VALUES(t.org,t.property_id,t.owner_id,'BDP-O-'||line,date_trunc('month',on_day)::date,on_day,on_day) RETURNING id INTO bill;
  END IF;
  INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
  VALUES(line,t.org,bill,t.property_id,'owner_expense',duty,'Cleaning',cost,(SELECT count(*)+1 FROM public.owner_invoice_lines WHERE invoice_id=bill),on_day);
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
  VALUES(t.org,t.property_id,line,on_day,cost,t.actor);
END; $$;

-- Turn the charge of this amount into a management fee.
CREATE FUNCTION pg_temp.make_fee(which text, fee numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t payout_case; l public.owner_invoice_lines; fee_id uuid:=gen_random_uuid(); term uuid:=gen_random_uuid(); bill uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO STRICT t FROM payout_case WHERE scenario=which;
  SELECT * INTO STRICT l FROM public.owner_invoice_lines WHERE property_id=t.property_id AND amount=fee;
  INSERT INTO public.leases(id,organization_id,property_id,primary_tenant_person_id,status)
  VALUES(t.lease_id,t.org,t.property_id,t.owner_id,'draft');
  INSERT INTO public.lease_billing_terms(id,organization_id,lease_id,property_id,effective_from,effective_to,confirmed_by,
    collection_route,management_fee_mode,management_fee_value,billing_recipient_kind,billing_recipient_person_id)
  VALUES(term,t.org,t.lease_id,t.property_id,t.m0,(t.m0+interval '1 year')::date,t.actor,'through_ips','flat',fee,'individual',t.owner_id);
  INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,lease_id,billing_term_id,
    billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
  VALUES(bill,t.org,'BDP-FEE-'||bill,t.property_id,t.lease_id,term,date_trunc('month',l.recognized_on)::date,
    (date_trunc('month',l.recognized_on)+interval '1 month - 1 day')::date,l.recognized_on,l.recognized_on,'through_ips','individual',t.owner_id,'Tenant',100);
  INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,billing_term_id,tenant_invoice_id,
    fee_date,fee_mode,fee_value,amount,settlement_status)
  VALUES(fee_id,t.org,t.property_id,t.lease_id,term,bill,
    l.recognized_on,'flat',fee,fee,'held_cash');
  DELETE FROM public.finance_payment_allocations WHERE id=l.source_id;
  DELETE FROM public.finance_payments WHERE id=l.source_id;
  DELETE FROM public.ips_expense_responsibilities WHERE id=l.source_id;
  UPDATE public.owner_invoice_lines SET source_type='management_fee',source_id=fee_id,customer_label='Management fee' WHERE id=l.id;
END; $$;

-- The reported case: 400 in, 40 paid, 400 in, then two later 40 charges that
-- were matched to the first receipt. 360 was available on the first receipt day.
SELECT pg_temp.receive(s,0,14,400),pg_temp.charge(s,0,14,40),pg_temp.receive(s,1,14,400),
  pg_temp.charge(s,2,8,40),pg_temp.charge(s,2,8,40) FROM unnest(ARRAY['emmanuel','payout','closed','reversed']) s;
-- A later charge falls before the next receipt, so it needs the first one.
SELECT pg_temp.receive('needed',0,14,400),pg_temp.charge('needed',1,5,40),pg_temp.receive('needed',1,14,400);
-- The newest cost and fee have no later receipt to wait for.
SELECT pg_temp.receive('waits',0,14,400),pg_temp.receive('waits',1,14,400),pg_temp.charge('waits',2,3,40),pg_temp.charge('waits',2,8,25);
SELECT pg_temp.make_fee('waits',25);
-- The last charge holds none of the first receipt, but must move as well so
-- the charge before it can be paid on its own date.
SELECT pg_temp.receive('chain',0,14,400),pg_temp.receive('chain',1,14,100),pg_temp.charge('chain',1,20,350),
  pg_temp.charge('chain',2,5,100),pg_temp.receive('chain',2,14,100),pg_temp.charge('chain',2,20,50);
-- 400 came in, and a 150 cost of the same day is still owed to IPS.
SELECT pg_temp.receive('owes',0,14,400),pg_temp.charge('owes',0,14,150);
DELETE FROM public.owner_charge_cash_allocations c USING payout_case t WHERE t.property_id=c.property_id AND t.scenario='owes';
SET LOCAL session_replication_role=origin;

CREATE FUNCTION pg_temp.post_all(which text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t payout_case; s record;
BEGIN
  SELECT * INTO STRICT t FROM payout_case WHERE scenario=which;
  LOOP
    SELECT q.* INTO s FROM public.get_owner_event_allocation_queue(t.org,t.property_id,'USD','0001-01-01','9999-12-31') q
    WHERE q.allocation_state='pending'
    ORDER BY q.event_date,CASE q.source_type WHEN 'owner_paid_cost' THEN 0 WHEN 'tenant_rent_receipt' THEN 1 ELSE 2 END,q.source_line_id LIMIT 1;
    EXIT WHEN NOT FOUND;
    PERFORM public.allocate_owner_event(t.org,s.source_type,s.source_line_id,'bdp-post:'||s.source_line_id);
  END LOOP;
END; $$;
CREATE FUNCTION pg_temp.pay_owner(which text, months int, days int, paid numeric, request_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.record_owner_distribution(t.org,t.property_id,t.owner_id,'USD',paid,pg_temp.day(t,months,days),'Rent collected',request_key)
  FROM payout_case t WHERE t.scenario=which $$;
CREATE FUNCTION pg_temp.held(which text, months int, days int) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(m.signed_amount),0) FROM public.owner_component_movements m JOIN payout_case t ON t.property_id=m.property_id
  WHERE t.scenario=which AND m.component='ips_held_owner_cash' AND m.event_date<=pg_temp.day(t,months,days) $$;
CREATE FUNCTION pg_temp.owed(which text, months int, days int) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(m.signed_amount),0) FROM public.owner_component_movements m JOIN payout_case t ON t.property_id=m.property_id
  WHERE t.scenario=which AND m.component='owner_due_to_ips' AND m.event_date<=pg_temp.day(t,months,days) $$;
-- Active charge payments as "date:amount", without cancelled pairs.
CREATE FUNCTION pg_temp.charges(which text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(s.event_date||':'||m.signed_amount,',' ORDER BY s.event_date,m.signed_amount)
  FROM public.owner_component_movements m JOIN payout_case t ON t.property_id=m.property_id
  JOIN public.owner_event_owner_allocations a ON a.id=m.owner_event_owner_allocation_id
  JOIN public.owner_event_allocation_sets s ON s.id=a.allocation_set_id
  WHERE t.scenario=which AND m.component='ips_held_owner_cash' AND s.source_type='owner_invoice_payment'
    AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=m.id) $$;
-- Receipts whose active uses are more than the receipt, or dated before it.
CREATE FUNCTION pg_temp.bad_uses(which text) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM (
    SELECT c.source_movement_id FROM public.owner_cash_source_consumptions c
    JOIN public.owner_component_movements src ON src.id=c.source_movement_id
    JOIN public.owner_component_movements used ON used.id=c.consumer_movement_id
    JOIN payout_case t ON t.property_id=src.property_id
    WHERE t.scenario=which AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements r WHERE r.reversal_of_movement_id=used.id)
    GROUP BY c.source_movement_id,src.signed_amount,src.event_date
    HAVING sum(c.consumed_amount)>src.signed_amount OR min(used.event_date)<src.event_date) bad $$;

SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM payout_case LIMIT 1),true);
SET LOCAL ROLE authenticated;
SELECT ok(NOT has_function_privilege('authenticated',
  'app_private.release_later_owner_charges(uuid,uuid,uuid,public.currency_code,date,numeric)','EXECUTE'),
  'staff cannot release a charge directly');
SELECT pg_temp.post_all(scenario) FROM payout_case;
CREATE TEMP TABLE before_charges AS SELECT scenario,pg_temp.charges(scenario) AS charges FROM payout_case;

SELECT throws_ok($$SELECT pg_temp.pay_owner('emmanuel',0,1,360,'bdp-before-rent')$$,'23514',
  'insufficient_authoritative_held_cash','a payout cannot be dated before the rent arrived');
SELECT throws_ok($$SELECT pg_temp.pay_owner('emmanuel',0,14,360.01,'bdp-too-much')$$,'23514',
  'insufficient_authoritative_held_cash','a payout cannot use next month''s rent');
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations c JOIN payout_case t ON t.property_id=c.property_id
  WHERE t.scenario='emmanuel'),3::bigint,'a refused payout leaves the charge payments untouched');

SELECT is(pg_temp.pay_owner('emmanuel',0,14,360,'bdp-emmanuel')->>'status','recorded',
  'the old payout is recorded on its real date');
SELECT is(pg_temp.held('emmanuel',0,14),0::numeric,'the first month is fully paid out');
SELECT is(pg_temp.held('emmanuel',2,28),320::numeric,'the balance today is 680 less 360');
SELECT is(pg_temp.charges('emmanuel'),(SELECT charges FROM before_charges WHERE scenario='emmanuel'),
  'later charges keep their dates and amounts');
SELECT is(pg_temp.bad_uses('emmanuel'),0::bigint,'no receipt is used twice or before it arrived');
SELECT is((SELECT sum(c.amount)
  FROM public.owner_charge_cash_allocations c JOIN payout_case t ON t.property_id=c.property_id
  WHERE t.scenario='emmanuel'),120::numeric,'every charge stays paid exactly once');
SELECT is(pg_temp.pay_owner('emmanuel',0,14,360,'bdp-emmanuel')->>'status','replayed','a repeated save does not pay twice');
SELECT is((SELECT count(*) FROM public.property_withdrawals w JOIN payout_case t ON t.property_id=w.property_id
  WHERE t.scenario='emmanuel'),1::bigint,'only one payout exists');
SELECT is(pg_temp.pay_owner('emmanuel',1,20,320,'bdp-emmanuel-next')->>'status','recorded',
  'the next month''s payout can follow');
SELECT is(pg_temp.held('emmanuel',2,28),0::numeric,'both payouts and all charges use the cash exactly once');

SELECT throws_ok($$SELECT pg_temp.pay_owner('needed',0,14,400.01,'bdp-needed-cent')$$,'23514',
  'insufficient_authoritative_held_cash','one cent more than the owner had that day is refused');
SELECT is(pg_temp.pay_owner('needed',0,14,400,'bdp-needed')->>'status','recorded',
  'a cost before the next rent does not block a payout the owner had money for');
SELECT is(pg_temp.charges('needed'),(SELECT pg_temp.day(t,1,14)||':-40.00' FROM payout_case t WHERE scenario='needed'),
  'that cost is paid from the next rent, on the day the rent arrived');
SELECT is(pg_temp.owed('needed',1,13),40::numeric,'until then the owner owes the cost to IPS');
SELECT is(pg_temp.owed('needed',2,28),0::numeric,'nothing is owed after the next rent');
SELECT is(pg_temp.held('needed',2,28),360::numeric,'the balance today is 800 less 400 and 40');
SELECT is(pg_temp.bad_uses('needed'),0::bigint,'the moved cost uses the next rent within its amount and date');
SELECT is((SELECT l.new_values->'charges'->0->>'newDate' FROM public.activity_logs l JOIN payout_case t ON l.organization_id=t.org
  JOIN public.property_withdrawals w ON w.id=l.entity_id AND w.property_id=t.property_id
  WHERE t.scenario='needed' AND l.action='rematched_later_owner_charges'),
  (SELECT pg_temp.day(t,1,14)::text FROM payout_case t WHERE scenario='needed'),'the activity log keeps the new date');

-- Two old payouts, oldest first, take all the money before the newest cost and
-- fee. The owner owes both to IPS until more rent arrives.
SELECT is(pg_temp.pay_owner('waits',0,14,400,'bdp-waits-first')->>'status','recorded','the first old payout is recorded');
SELECT is(pg_temp.charges('waits'),(SELECT charges FROM before_charges WHERE scenario='waits'),
  'the cost and fee keep their dates while the second rent covers them');
SELECT is(pg_temp.pay_owner('waits',1,16,400,'bdp-waits-second')->>'status','recorded','the second old payout is recorded');
SELECT is(pg_temp.charges('waits'),NULL::text,'no money is left for the cost and the fee');
SELECT is(pg_temp.held('waits',2,28),0::numeric,'all the rent was paid to the owner');
SELECT is(pg_temp.owed('waits',2,28),65::numeric,'the owner owes the cost and the fee to IPS');
RESET ROLE;
SELECT is((SELECT jsonb_build_array(r.held_cash_amount,r.ips_advance_amount) FROM public.ips_expense_responsibilities r
  JOIN payout_case t ON t.property_id=r.property_id WHERE t.scenario='waits'),'[0.00,40.00]'::jsonb,'the cost shows as not paid by the owner yet');
SELECT is((SELECT f.settlement_status FROM public.management_fee_occurrences f JOIN payout_case t ON t.property_id=f.property_id
  WHERE t.scenario='waits'),'owner_due','the fee shows as owed by the owner');
SET LOCAL session_replication_role=replica;
SELECT pg_temp.receive('waits',2,10,100);
SET LOCAL session_replication_role=origin;
SELECT is((SELECT app_private.apply_available_owner_cash(org,property_id,pg_temp.day(t,2,10),actor) FROM payout_case t WHERE scenario='waits'),
  65::numeric,'the next rent pays both');
SET LOCAL ROLE authenticated;
SELECT pg_temp.post_all('waits');
SELECT is(pg_temp.owed('waits',2,28),0::numeric,'nothing is owed after the next rent pays them');
SELECT is(pg_temp.held('waits',2,28),35::numeric,'the rest of the next rent belongs to the owner');
SELECT is(pg_temp.bad_uses('waits'),0::bigint,'every receipt is used within its amount and date');

SELECT is(pg_temp.pay_owner('chain',0,14,50,'bdp-chain')->>'status','recorded',
  'later charges are matched again in date order');
SELECT is(pg_temp.charges('chain'),(SELECT charges FROM before_charges WHERE scenario='chain'),
  'a chain of later charges keeps its dates and amounts');
SELECT is(pg_temp.bad_uses('chain'),0::bigint,'the chain uses each receipt within its amount and date');

SELECT pg_temp.pay_owner('payout',2,10,100,'bdp-later-payout');
SELECT throws_ok($$SELECT pg_temp.pay_owner('payout',0,14,360,'bdp-behind-payout')$$,'23514',
  'backdated_owner_cash_consumer','an existing later payout is never matched again');

-- A receipt cancelled on its own later date never held this owner's cash.
SELECT public.record_owner_cash_event(org,property_id,owner_id,'USD','owner_contribution',pg_temp.day(t,1,20),70,
  'Entered by mistake','bdp-mistake') FROM payout_case t WHERE scenario='reversed';
SELECT public.void_owner_contribution(org,(SELECT id FROM public.owner_cash_events WHERE idempotency_key='bdp-mistake'),
  'Entered by mistake','bdp-mistake-void') FROM payout_case WHERE scenario='reversed';
SELECT is(pg_temp.pay_owner('reversed',0,14,360,'bdp-reversed')->>'status','recorded',
  'a cancelled later receipt does not block the payout');
SELECT is(pg_temp.held('reversed',2,28),320::numeric,'the cancelled receipt adds no cash');

RESET ROLE;
SELECT set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
INSERT INTO public.owner_balance_periods(organization_id,property_id,owner_person_id,currency,month_start,
  status,input_watermark,input_hash,generated_at,generated_by,closed_revision_id)
SELECT org,property_id,owner_id,'USD',(m0+interval '2 months')::date,'closed','fixture',repeat('a',64),now(),actor,gen_random_uuid()
FROM payout_case WHERE scenario='closed';
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.pay_owner('closed',0,14,360,'bdp-closed')$$,'23514',
  'backdated_owner_cash_consumer','charges in a closed owner month are never matched again');

-- The cash is there, but the owner still owes IPS a part of it.
SELECT throws_ok($$SELECT pg_temp.pay_owner('owes',0,14,400,'bdp-owes-all')$$,'23514',
  'owner_distribution_exceeds_owner_balance','an owner is never paid money they still owe');
SELECT throws_ok($$SELECT pg_temp.pay_owner('owes',0,14,250.01,'bdp-owes-cent')$$,'23514',
  'owner_distribution_exceeds_owner_balance','one cent above the balance is refused');
SELECT is((SELECT count(*) FROM public.property_withdrawals w JOIN payout_case t ON t.property_id=w.property_id
  WHERE t.scenario='owes'),0::bigint,'a refused payout leaves nothing behind');
SELECT is((SELECT public.get_first_owner_payout_date(org,property_id,owner_id,'USD',m0,250) FROM payout_case WHERE scenario='owes'),
  (SELECT pg_temp.day(t,0,14) FROM payout_case t WHERE scenario='owes'),'an unknown day becomes the first day with enough money');
SELECT is((SELECT public.get_first_owner_payout_date(org,property_id,owner_id,'USD',m0,250.01) FROM payout_case WHERE scenario='owes'),
  NULL::date,'no day is offered when the balance is too small');
SELECT is((SELECT jsonb_build_array(running_balance,cash_held_by_ips,owner_owes_ips,available_withdrawal)
  FROM public.property_finance_positions p JOIN payout_case t ON t.property_id=p.property_id WHERE t.scenario='owes'),
  '[250.00,400.00,150.00,250.00]'::jsonb,'the Finance page offers the balance, not all the cash');
SELECT is(pg_temp.pay_owner('owes',0,14,250,'bdp-owes-balance')->>'status','recorded','the whole balance can be paid');
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',current_date)->>'owner_balance'
  FROM payout_case WHERE scenario='owes'),'0.00','nothing is left and nothing is overpaid');

SELECT * FROM finish();
ROLLBACK;
