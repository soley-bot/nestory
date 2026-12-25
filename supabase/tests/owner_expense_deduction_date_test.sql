BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Three independent owners. IPS paid a cleaner on day 2. The owner's first
-- receipt came on day 6. Only one owner also reimbursed IPS on day 7.
CREATE TEMP TABLE timing_case (
  scenario text PRIMARY KEY,
  org uuid DEFAULT '752a87b8-bd04-4a45-9cb8-00687af66e73',
  actor uuid DEFAULT 'b76b1000-0000-4000-8000-000000000001',
  reviewer uuid DEFAULT 'b76b1000-0000-4000-8000-000000000002',
  month_start date DEFAULT (date_trunc('month',current_date)-interval '2 months')::date,
  property_id uuid DEFAULT gen_random_uuid(), unit_id uuid DEFAULT gen_random_uuid(),
  owner_id uuid DEFAULT gen_random_uuid(), expense_id uuid DEFAULT gen_random_uuid(),
  submission_id uuid DEFAULT gen_random_uuid(), responsibility_id uuid DEFAULT gen_random_uuid(),
  vendor_payment uuid DEFAULT gen_random_uuid(), vendor_allocation uuid DEFAULT gen_random_uuid(),
  bank uuid DEFAULT gen_random_uuid(), owner_invoice uuid DEFAULT gen_random_uuid(),
  owner_line uuid DEFAULT gen_random_uuid(), original uuid DEFAULT gen_random_uuid(),
  rent_invoice uuid DEFAULT gen_random_uuid(), rent_line uuid DEFAULT gen_random_uuid(),
  income uuid DEFAULT gen_random_uuid(), result jsonb
);
INSERT INTO timing_case(scenario) VALUES ('later'),('owed'),('split');
GRANT SELECT,UPDATE ON timing_case TO authenticated;

-- Only seed the historical inputs. Run every command below with the actual
-- triggers, permissions and allocation rules enabled.
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT id,'authenticated','authenticated',id||'@deduction.test','{}','{}'
FROM (SELECT actor AS id FROM timing_case UNION SELECT reviewer FROM timing_case) u;
INSERT INTO public.organizations(id,name,slug) SELECT DISTINCT org,'Deduction test','timing-fixture' FROM timing_case;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT DISTINCT org,actor,'super_admin' FROM timing_case;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property_id,org,'Timing '||scenario,'TIMING-'||scenario,'apartment' FROM timing_case;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit_id,org,property_id,'Unit '||scenario FROM timing_case;
INSERT INTO public.people(id,organization_id,display_name)
SELECT owner_id,org,'Owner '||scenario FROM timing_case;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT org,owner_id,'owner','active' FROM timing_case;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property_id,owner_id,100,true,month_start-365 FROM timing_case;
INSERT INTO public.owner_opening_balance_requests (
 organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,request_kind,proposed_amount,status,reason,source_reference,
 evidence_sha256,payload_hash,submitted_by,reviewed_at,reviewed_by,review_reason)
SELECT t.org,t.property_id,r.owner_person_id,r.property_owner_id,r.ownership_percent,r.ownership_roster_hash,
 'USD',t.month_start,c.component,'initial',0,'approved','Known zero opening','Timing fixture',
 repeat('1',64),repeat('2',64),t.actor,now(),t.reviewer,'Confirmed zero opening'
FROM timing_case t CROSS JOIN LATERAL app_private.validate_owner_roster_on_date(t.org,t.property_id,t.month_start) r
CROSS JOIN unnest(enum_range(NULL::public.owner_balance_component)) c(component);
INSERT INTO public.owner_opening_balance_entries (
 request_id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,entry_kind,signed_amount,created_by)
SELECT id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,'opening',0,reviewed_by
FROM public.owner_opening_balance_requests WHERE property_id IN (SELECT property_id FROM timing_case);

INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
SELECT rent_invoice,org,'RENT-'||scenario,property_id,unit_id,gen_random_uuid(),gen_random_uuid(),
 month_start,(month_start+interval '1 month - 1 day')::date,month_start,month_start,'through_ips','individual',owner_id,'Tenant',
 CASE WHEN scenario='owed' THEN 120 ELSE 100 END FROM timing_case;
INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,income_item_id,property_id,unit_id,line_type,customer_label,
 amount,sort_order,currency,recognized_on)
SELECT rent_line,org,rent_invoice,income,property_id,unit_id,'rent','Rent',
 CASE WHEN scenario='owed' THEN 120 ELSE 100 END,1,'USD',month_start FROM timing_case;
CREATE FUNCTION pg_temp.seed_rent(t timing_case,day_offset int,paid numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE payment uuid := gen_random_uuid(); receipt uuid := gen_random_uuid();
BEGIN
 INSERT INTO public.finance_receipts(id,organization_id,property_id,received_date,amount,payer_label,reconciliation_source_id,settlement_contract_version)
 VALUES(receipt,t.org,t.property_id,t.month_start+day_offset,paid,'Tenant',t.bank,'income_settlement.v1');
 INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
 VALUES(payment,t.org,t.rent_invoice,'CASH-'||payment,t.month_start+day_offset,paid,t.bank);
 INSERT INTO public.tenant_invoice_payment_allocations(organization_id,payment_id,invoice_id,invoice_line_id,income_item_id,finance_receipt_id,amount,allocation_order)
 VALUES(t.org,payment,t.rent_invoice,t.rent_line,t.income,receipt,paid,1);
END; $$;
SELECT pg_temp.seed_rent(t,5,CASE WHEN scenario='split' THEN 70 ELSE 100 END) FROM timing_case t;

INSERT INTO public.finance_expense_items(id,organization_id,property_id,unit_id,expense_type,vendor_label,invoice_date,paid_date,amount,category,status)
SELECT expense_id,org,property_id,unit_id,'vendor_bill','Cleaner',month_start+1,month_start+1,85.25,'cleaning','paid' FROM timing_case;
INSERT INTO public.finance_payments(id,organization_id,property_id,paid_date,amount,payee_label,reconciliation_source_id)
SELECT vendor_payment,org,property_id,month_start+1,85.25,'Cleaner',bank FROM timing_case;
INSERT INTO public.finance_payment_allocations(id,organization_id,payment_id,expense_item_id,amount,property_id,unit_id,currency,
 paid_date,reconciliation_source_id,economic_scope_snapshot,expense_type_snapshot,signed_amount,settlement_contract_version)
SELECT vendor_allocation,org,vendor_payment,expense_id,85.25,property_id,unit_id,'USD',month_start+1,bank,
 'property_expense','vendor_bill',-85.25,'expense_approval.v1' FROM timing_case;
INSERT INTO public.expense_submissions(id,organization_id,property_id,unit_id,source_type,customer_category,vendor_label,
 expense_date,internal_cost_amount,responsibility,reconciliation_source_id,idempotency_key,request_payload_hash,submitted_by,
 status,reviewed_by,reviewed_at,approved_finance_expense_item_id,approved_payment_id,approved_payment_allocation_id,
 approved_responsibility_id,approved_ledger_entry_id)
SELECT submission_id,org,property_id,unit_id,'general','cleaning','Cleaner',month_start+1,85.25,'owner',bank,
 'cleaning-'||scenario,repeat('4',64),reviewer,'approved',actor,now(),expense_id,vendor_payment,vendor_allocation,
 responsibility_id,gen_random_uuid() FROM timing_case;
INSERT INTO public.ips_expense_responsibilities(id,organization_id,property_id,finance_expense_item_id,responsibility,
 responsible_person_id,customer_category,customer_label,internal_cost_amount,customer_total_amount,held_cash_amount,
 ips_advance_amount,idempotency_key,owner_invoice_line_id)
SELECT responsibility_id,org,property_id,expense_id,'owner',owner_id,'cleaning','Cleaning',85.25,85.25,85.25,0,
 'expense-approval:'||submission_id,owner_line FROM timing_case;
INSERT INTO public.owner_invoices(id,organization_id,property_id,owner_person_id,invoice_number,billing_period_start,issue_date,due_date)
SELECT owner_invoice,org,property_id,owner_id,'OWNER-'||scenario,month_start,month_start+1,month_start+1 FROM timing_case;
INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
SELECT owner_line,org,owner_invoice,property_id,'owner_expense',responsibility_id,'Cleaning',85.25,1,month_start+1 FROM timing_case;
INSERT INTO public.owner_charge_cash_allocations(id,organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
SELECT original,org,property_id,owner_line,month_start+1,CASE WHEN scenario='split' THEN 60 ELSE 85.25 END,reviewer FROM timing_case
UNION ALL SELECT gen_random_uuid(),org,property_id,owner_line,month_start+5,25.25,reviewer FROM timing_case WHERE scenario='split';
SET LOCAL session_replication_role=origin;

CREATE FUNCTION pg_temp.change_timing(which_case text, target_offset int, request_key text, original_amount numeric DEFAULT 85.25)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.correct_pending_expense_deduction_date(org,property_id,owner_id,original,month_start+1,original_amount,
   month_start+target_offset,'Checked with the cleaner and IPS',request_key)
 FROM timing_case WHERE scenario=which_case;
$$;
-- A failure after cancellation must not strand the original reversal.
CREATE FUNCTION pg_temp.reject_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('test.reject_replacement',true)='on' THEN
   RAISE EXCEPTION 'forced deduction failure' USING ERRCODE='PFT01';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER test_reject_replacement BEFORE INSERT ON public.owner_charge_cash_allocations
 FOR EACH ROW WHEN (NEW.reversal_of_id IS NULL) EXECUTE FUNCTION pg_temp.reject_replacement();

-- throws_ok rolls back this later closed period with the rejected correction.
CREATE FUNCTION pg_temp.closed_owner_month() RETURNS void LANGUAGE plpgsql AS $$
DECLARE prior_context text := current_setting('app.owner_balance_period_write_context',true);
BEGIN
 PERFORM set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
 INSERT INTO public.owner_balance_periods(organization_id,property_id,owner_person_id,currency,month_start,
   status,input_watermark,input_hash,generated_at,generated_by,closed_revision_id)
 SELECT org,property_id,owner_id,'USD',(month_start+interval '1 month')::date,
   'closed','fixture',repeat('a',64),now(),actor,gen_random_uuid() FROM timing_case WHERE scenario='owed';
 PERFORM set_config('app.owner_balance_period_write_context',coalesce(prior_context,''),true);
 PERFORM pg_temp.change_timing('owed',NULL,'timing-closed-owner');
 RAISE EXCEPTION 'Unexpectedly changed a closed carryover';
END; $$;

-- The $100 receipt is enough on day 7 but the next day's unassigned payout
-- has already reserved $20. A failed edit must not remove that protection.
CREATE FUNCTION pg_temp.later_unassigned_payout() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.property_withdrawals(organization_id,property_id,owner_person_id,withdrawal_date,
   amount,currency,reference,idempotency_key,created_by)
 SELECT org,property_id,owner_id,month_start+7,20,'USD','Existing payout','timing-existing-payout',actor
 FROM timing_case WHERE scenario='later';
 PERFORM pg_temp.change_timing('later',6,'timing-before-payout');
 RAISE EXCEPTION 'Unexpectedly spent funds reserved for a later payout';
END; $$;

SELECT ok(NOT has_function_privilege('anon',
 'public.correct_pending_expense_deduction_date(uuid,uuid,uuid,uuid,date,numeric,date,text,text)','EXECUTE'),
 'signed-out users cannot correct an expense deduction');
SELECT ok(NOT has_table_privilege('authenticated','public.owner_charge_cash_allocations','UPDATE'),
 'staff cannot bypass the correction command');
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM timing_case LIMIT 1),true);
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(t.org,'tenant_rent_receipt',a.id,'timing-rent-'||a.id)
 FROM timing_case t JOIN public.tenant_invoice_payment_allocations a ON a.invoice_id=t.rent_invoice;
-- The draft itself pays a short cost on the next day with enough money, and
-- leaves it owed when no such day comes. The net owner balance is the same.
SAVEPOINT short_costs;
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'before-timing-'||scenario)->>'status',
 'ready','the draft does not stop at a short cost for '||scenario) FROM timing_case;
RESET ROLE;
SELECT is((SELECT jsonb_agg(jsonb_build_array(d.component,d.total) ORDER BY d.component::text) FROM (
  SELECT m.component,sum(m.signed_amount) AS total FROM public.owner_component_movements m
  WHERE m.property_id=t.property_id AND m.component IN ('ips_held_owner_cash','owner_due_to_ips') GROUP BY m.component) d),
 CASE WHEN scenario='split' THEN '[["ips_held_owner_cash",10.00],["owner_due_to_ips",25.25]]'::jsonb
   ELSE '[["ips_held_owner_cash",14.75],["owner_due_to_ips",0.00]]'::jsonb END,
 'only money that arrived is spent for '||scenario) FROM timing_case t;
SELECT is((SELECT count(*) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='ips_held_owner_cash' AND m.signed_amount<0 AND m.event_date<t.month_start+5),0::bigint,
 'nothing is spent before the receipt for '||scenario) FROM timing_case t;
SELECT ok((SELECT count(*) FROM public.activity_logs l WHERE l.entity_id=t.submission_id
 AND l.action='corrected_owner_deduction')>0,'the change is recorded for '||scenario) FROM timing_case t;
ROLLBACK TO short_costs;

SELECT ok(NOT has_function_privilege('authenticated',
 'app_private.move_short_owner_deduction(uuid,uuid,uuid,date,uuid)','EXECUTE'),
 'the short cost step cannot be called directly');

SELECT ok(NOT has_function_privilege('authenticated',
 'app_private.requeue_dated_owner_deduction(uuid,uuid,uuid,date,uuid)','EXECUTE'),
 'the internal rematch cannot be called directly');

-- A bill with two deductions. Post the funded one first. The rest
-- stays owed until the first receipt of the following month.
SAVEPOINT receipt_next_month;
RESET ROLE;
SET LOCAL session_replication_role=replica;
SELECT pg_temp.seed_rent(t,32,30) FROM timing_case t WHERE scenario='split';
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(t.org,'tenant_rent_receipt',a.id,'carry-rent-'||a.id)
 FROM timing_case t JOIN public.tenant_invoice_payment_allocations a ON a.invoice_id=t.rent_invoice
 WHERE t.scenario='split' AND a.amount=30;
SELECT throws_ok($$SELECT pg_temp.change_timing('split',32,'carry-already-funded',60)$$,
 '23514','expense_timing_prior_cash','a funded expense stays in its month');
-- The prior month has 70 in cash and 25.25 still to match. Make the
-- first deduction larger than 70 in this rolled-back fixture so a simple
-- end-of-month comparison alone would allow the later debit to take it.
SAVEPOINT pending_prior_debit;
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.owner_charge_cash_allocations SET amount=72
 WHERE id=(SELECT original FROM timing_case WHERE scenario='split');
UPDATE public.owner_charge_cash_allocations SET amount=13.25
 WHERE property_id=(SELECT property_id FROM timing_case WHERE scenario='split') AND amount=25.25;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.change_timing('split',32,'carry-before-earlier-debit',72)$$,
 '23514','expense_timing_prior_cash','next-month reimbursement cannot take an earlier pending deduction''s cash');
ROLLBACK TO pending_prior_debit;
SELECT public.allocate_owner_event(org,'owner_paid_cost',responsibility_id,'carry-cost') FROM timing_case WHERE scenario='split';
SELECT public.allocate_owner_event(t.org,'owner_invoice_payment',c.id,'carry-earlier')
 FROM timing_case t JOIN public.owner_charge_cash_allocations c ON c.property_id=t.property_id
 WHERE t.scenario='split' AND c.amount=25.25;
SELECT throws_ok($$SELECT pg_temp.change_timing('split',33,'carry-wrong-day',60)$$,
 '22023','expense_timing_invalid','a later date without posted rent cannot carry the cost');
SELECT is(pg_temp.change_timing('split',32,'carry-next-rent',60)->>'date',(month_start+32)::text,
 'the remaining deduction follows the next rent receipt') FROM timing_case WHERE scenario='split';
SELECT is(pg_temp.change_timing('split',32,'carry-next-rent',60)->>'amount','60',
 'replaying the correction returns the saved amount');
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'carry-first-month')->>'status',
 'ready','earlier draft reconciles') FROM timing_case WHERE scenario='split';
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,(month_start+interval '1 month')::date,'carry-second-month')->>'status',
 'ready','following draft reconciles') FROM timing_case WHERE scenario='split';
RESET ROLE;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='owner_due_to_ips' AND m.event_date<t.month_start+32),
 60::numeric,'IPS is owed the remaining amount before rent arrives') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='ips_held_owner_cash'),
 14.75::numeric,'two receipts cover both deductions exactly once') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT paid_date FROM public.finance_payments WHERE id=t.vendor_payment),t.month_start+1,
 'the original vendor payment stays in the earlier month') FROM timing_case t WHERE scenario='split';
ROLLBACK TO receipt_next_month;

-- Repeat the same ordering problem with the first receipt in the
-- previous month. The two bills still have dates in the month prepared.
SAVEPOINT prior_month_rent;
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE timing_case SET month_start=(month_start+interval '1 month')::date WHERE scenario='split';
UPDATE public.finance_expense_items e SET paid_date=t.month_start+1,invoice_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND e.id=t.expense_id;
UPDATE public.finance_payments p SET paid_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND p.id=t.vendor_payment;
UPDATE public.finance_payment_allocations a SET paid_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND a.id=t.vendor_allocation;
UPDATE public.expense_submissions e SET expense_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND e.id=t.submission_id;
UPDATE public.owner_invoices i SET billing_period_start=t.month_start,issue_date=t.month_start+1,due_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND i.id=t.owner_invoice;
UPDATE public.owner_invoice_lines l SET recognized_on=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND l.id=t.owner_line;
UPDATE public.owner_charge_cash_allocations c SET allocation_date=t.month_start+1
 FROM timing_case t WHERE t.scenario='split' AND c.property_id=t.property_id;
SELECT pg_temp.seed_rent(t,6,30) FROM timing_case t WHERE scenario='split';
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(t.org,'tenant_rent_receipt',a.id,'carry-over-rent-'||a.id)
 FROM timing_case t JOIN public.tenant_invoice_payment_allocations a ON a.invoice_id=t.rent_invoice
 WHERE t.scenario='split' AND a.amount=30;
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,(month_start-interval '1 month')::date,
 'prior-rent-first-draft')->>'status','ready','only the first receipt is in the prior draft')
 FROM timing_case WHERE scenario='split';
SELECT pg_temp.change_timing('split',6,'prior-rent-correction',60);
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'prior-rent-next-'||n)->>'status',
 'ready','prior rent rematch prepares a repeatable draft') FROM timing_case CROSS JOIN generate_series(1,2) n
 WHERE scenario='split';
RESET ROLE;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='ips_held_owner_cash' AND m.event_date<t.month_start),70::numeric,
 'prior rent remains intact in the previous month') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='ips_held_owner_cash'),14.75::numeric,'both current deductions settle once against the two receipts')
 FROM timing_case t WHERE scenario='split';
ROLLBACK TO prior_month_rent;

-- No later receipt yet. Moving the reservation leaves the later deduction
-- short, so that one stays owed to IPS and no extra cash is spent.
SAVEPOINT insufficient_total;
SELECT pg_temp.change_timing('split',6,'timing-short-later',60);
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'timing-short-requeue')->>'status',
 'ready','a real shortfall does not stop the draft') FROM timing_case WHERE scenario='split';
RESET ROLE;
SELECT is((SELECT sum(CASE m.component WHEN 'ips_held_owner_cash' THEN m.signed_amount ELSE -m.signed_amount END)
 FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component IN ('ips_held_owner_cash','owner_due_to_ips')),-15.25::numeric,
 'the net balance is the receipt less the whole bill') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='ips_held_owner_cash'),44.75::numeric,'only the part the receipt covers is paid') FROM timing_case t WHERE scenario='split';
ROLLBACK TO insufficient_total;
RESET ROLE;
SET LOCAL session_replication_role=replica;
SELECT pg_temp.seed_rent(t,6,30) FROM timing_case t WHERE scenario='split';
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(t.org,'tenant_rent_receipt',a.id,'timing-later-'||a.id)
 FROM timing_case t JOIN public.tenant_invoice_payment_allocations a ON a.invoice_id=t.rent_invoice
 WHERE t.scenario='split' AND a.amount=30;

-- A correction dated day 7 was posted before the day 6 deduction.
-- FIFO left only $10 of the first $70 receipt unreserved, although the
-- second $30 receipt fully covers the $15.25 shortfall.
SAVEPOINT out_of_order;
SELECT pg_temp.change_timing('split',6,'timing-reserve-later',60);
SELECT set_config('test.reject_replacement','on',true);
SELECT throws_ok(format('SELECT public.prepare_pilot_owner_statement_draft(%L,%L,%L,%L,%L)',
 org,property_id,owner_id,month_start,'timing-failed-requeue'),'PFT01','forced deduction failure',
 'a failed rematch aborts the draft') FROM timing_case WHERE scenario='split';
SELECT set_config('test.reject_replacement','off',true);
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations a WHERE a.property_id=t.property_id),
 4::bigint,'no partial reversal or extra payment remains after a failed rematch') FROM timing_case t WHERE scenario='split';
SELECT is(public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'timing-requeue-'||n)->>'status',
 'ready','same-month rematch succeeds and can be repeated') FROM timing_case CROSS JOIN generate_series(1,2) n
 WHERE scenario='split';
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations a WHERE a.property_id=t.property_id),
 6::bigint,'only one reversal and one identical replacement were appended') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='ips_held_owner_cash'),14.75::numeric,'both deductions count once') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.component='owner_due_to_ips'),0::numeric,'owner debt settled exactly once') FROM timing_case t WHERE scenario='split';
RESET ROLE;
SELECT is((SELECT jsonb_agg(jsonb_build_array(a.allocation_date-t.month_start,a.amount) ORDER BY a.allocation_date)
 FROM public.owner_charge_cash_allocations a WHERE a.property_id=t.property_id AND a.reversal_of_id IS NULL
 AND NOT EXISTS(SELECT FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=a.id)),
 '[[5,25.25],[6,60.00]]'::jsonb,'neither date nor amount changed') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(c.consumed_amount) FROM public.owner_cash_source_consumptions c
 JOIN public.owner_component_movements r ON r.id=c.source_movement_id
 JOIN public.owner_component_movements d ON d.id=c.consumer_movement_id
 WHERE r.property_id=t.property_id AND r.event_date=t.month_start+5 AND d.event_date=t.month_start+5
 AND NOT EXISTS (SELECT FROM public.owner_component_movements v WHERE v.reversal_of_movement_id=d.id)),
 25.25::numeric,'the earlier bill consumes earlier rent') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT count(*) FROM public.activity_logs log WHERE log.entity_id=t.submission_id
 AND log.action='rematched_owner_deduction' AND log.new_values->>'date'=log.previous_values->>'date'
 AND log.new_values->>'amount'=log.previous_values->>'amount'),1::bigint,
 'one audit record links the rematch at the same amount and date') FROM timing_case t WHERE scenario='split';
ROLLBACK TO out_of_order;

-- One bill, two deductions. Keep the independently funded amount intact
-- when the earlier unfunded portion is left payable to IPS.
SELECT pg_temp.change_timing('split',NULL,'timing-split-owed',60);
SELECT public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'timing-split-draft-'||n)
 FROM timing_case CROSS JOIN generate_series(1,2) n WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='ips_held_owner_cash'),74.75::numeric,
 'only the funded part of one bill comes out of rent once') FROM timing_case t WHERE scenario='split';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='owner_due_to_ips'),60::numeric,
 'only the selected unfunded part stays owed to IPS') FROM timing_case t WHERE scenario='split';
SELECT ok(r.held_cash_amount=25.25 AND r.ips_advance_amount=60,
 'the expense split still matches the owner statement') FROM timing_case t
 JOIN public.ips_expense_responsibilities r ON r.id=t.responsibility_id WHERE scenario='split';
RESET ROLE;
DELETE FROM timing_case WHERE scenario='split';
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claim.sub',(SELECT reviewer::text FROM timing_case LIMIT 1),true);
SELECT throws_ok($$SELECT pg_temp.change_timing('later',6,'timing-outsider')$$,'42501',NULL,'a nonmember cannot make corrections');
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM timing_case LIMIT 1),true);
SELECT throws_ok($$SELECT pg_temp.change_timing('later',3,'timing-too-early')$$,
 '23514','insufficient_authoritative_held_cash','a later receipt cannot fund an earlier debit');
SELECT throws_ok($$SELECT pg_temp.change_timing('later',6,'timing-wrong-amount',85.26)$$,
 '23514','expense_timing_changed','a stale amount is rejected');
SELECT throws_ok($$SELECT pg_temp.change_timing('later',33,'timing-other-month')$$,
 '22023','expense_timing_invalid','moving a debit without a matching next-month receipt is rejected');
SELECT throws_ok($$SELECT pg_temp.change_timing('later',0,'timing-before-vendor')$$,
 '22023','expense_timing_invalid','the owner deduction cannot predate the vendor payment');
SELECT throws_ok($$SELECT public.correct_pending_expense_deduction_date(t.org,t.property_id,other.owner_id,
 t.original,t.month_start+1,85.25,NULL,'Wrong owner on the form','timing-other-owner')
 FROM timing_case t JOIN timing_case other ON other.scenario='later' WHERE t.scenario='owed'$$,
 '23514','expense_timing_changed','the expense cannot be assigned to a different owner');
RESET ROLE;
SELECT throws_ok('SELECT pg_temp.closed_owner_month()','23514','expense_timing_closed',
 'a later closed owner statement protects the earlier month too');
SELECT throws_ok('SELECT pg_temp.later_unassigned_payout()','23514','insufficient_authoritative_held_cash',
 'a later pending withdrawal stays funded even if enough cash was held on the new date');
SET LOCAL ROLE authenticated;
SELECT public.set_financial_month_lock(org,month_start,true,'Test locked expense month') FROM timing_case WHERE scenario='later';
SELECT throws_ok($$SELECT pg_temp.change_timing('later',6,'timing-locked-date')$$,NULL,NULL,'a locked date cannot be corrected');
SELECT throws_ok($$SELECT pg_temp.change_timing('owed',NULL,'timing-locked-owed')$$,NULL,NULL,'leaving it owed checks the original month lock');
SELECT public.set_financial_month_lock(org,month_start,false,'Reopen test expense month') FROM timing_case WHERE scenario='later';
SELECT set_config('test.reject_replacement','on',true);
SELECT throws_ok($$SELECT pg_temp.change_timing('later',6,'timing-save-later')$$,
 'PFT01','forced deduction failure','a failed replacement rolls back the correction');
SELECT set_config('test.reject_replacement','off',true);
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations WHERE property_id IN (SELECT property_id FROM timing_case)),
 2::bigint,'only the two original deductions survive the failed attempts');
SELECT is((SELECT count(*) FROM public.owner_component_movements WHERE property_id IN (SELECT property_id FROM timing_case)),
 2::bigint,'failed corrections leave the two posted rent movements intact and add nothing');

UPDATE timing_case SET result=pg_temp.change_timing(scenario,CASE WHEN scenario='later' THEN 6 END,'timing-save-'||scenario);
SELECT ok((result->>'allocationId')::uuid=original AND (result->>'amount')::numeric=85.25
 AND (result->>'date')::date IS NOT DISTINCT FROM CASE WHEN scenario='later' THEN month_start+6 END
 AND ((result->>'replacementId') IS NULL)=(scenario='owed'),'returns the confirmed outcome for '||scenario)
 FROM timing_case;
SELECT is(pg_temp.change_timing(scenario,CASE WHEN scenario='later' THEN 6 END,'timing-save-'||scenario),result,
 'a repeated save returns the same correction for '||scenario) FROM timing_case;
SELECT throws_ok($$SELECT pg_temp.change_timing('later',NULL,'timing-save-later')$$,NULL,NULL,
 'a reused key cannot switch an actual settlement to money owed');
SELECT throws_ok($$SELECT pg_temp.change_timing('owed',6,'timing-another-tab')$$,'23514','expense_timing_changed',
 'a second tab cannot correct the cancelled deduction again');
SELECT ok(EXISTS (SELECT FROM public.owner_charge_cash_allocations a JOIN public.owner_charge_cash_allocations r
 ON r.reversal_of_id=a.id AND r.owner_invoice_line_id=a.owner_invoice_line_id AND r.allocation_date=a.allocation_date
 AND r.amount=-a.amount WHERE a.id=t.original AND a.allocation_date=t.month_start+1 AND a.amount=85.25),
 'original is preserved and offset on its own date for '||scenario) FROM timing_case t;
SELECT ok(EXISTS(SELECT FROM public.owner_charge_cash_allocations a WHERE a.id=(t.result->>'replacementId')::uuid
 AND a.owner_invoice_line_id=t.owner_line AND a.allocation_date=t.month_start+6 AND a.amount=85.25 AND a.reversal_of_id IS NULL),
 'the replacement uses the confirmed amount, line and date') FROM timing_case t WHERE scenario='later';
SELECT ok(EXISTS(SELECT FROM public.ips_expense_responsibilities r WHERE r.id=t.responsibility_id
 AND r.held_cash_amount=CASE WHEN scenario='owed' THEN 0 ELSE 85.25 END
 AND r.ips_advance_amount=CASE WHEN scenario='owed' THEN 85.25 ELSE 0 END),
 'held funds and IPS advance agree for '||scenario) FROM timing_case t;

SELECT public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'after-timing-'||scenario) FROM timing_case;
SELECT public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'repeat-timing-'||scenario) FROM timing_case;
SELECT throws_ok($$SELECT public.correct_pending_expense_deduction_date(org,property_id,owner_id,
 (result->>'replacementId')::uuid,month_start+6,85.25,month_start+7,'Do not edit a posted deduction','timing-already-posted')
 FROM timing_case WHERE scenario='later'$$,'23514','expense_timing_changed','a deduction already assigned to the owner is protected');
SELECT is((SELECT c.closing_amount FROM public.owner_balance_periods p JOIN public.owner_balance_period_components c
 ON c.owner_balance_period_id=p.id WHERE p.property_id=t.property_id AND p.month_start=t.month_start AND c.component='ips_held_owner_cash'),
 CASE WHEN scenario='later' THEN 14.75 ELSE 100::numeric END,'draft holds the right amount once for '||scenario)
 FROM timing_case t;
SELECT is((SELECT c.closing_amount FROM public.owner_balance_periods p JOIN public.owner_balance_period_components c
 ON c.owner_balance_period_id=p.id WHERE p.property_id=t.property_id AND p.month_start=t.month_start AND c.component='owner_due_to_ips'),
 CASE WHEN scenario='later' THEN 0::numeric ELSE 85.25 END,'draft shows the outstanding advance once for '||scenario)
 FROM timing_case t;
SELECT is((SELECT coalesce(sum(c.consumed_amount),0) FROM public.owner_cash_source_consumptions c
 JOIN public.owner_component_movements m ON m.id=c.consumer_movement_id WHERE m.property_id=t.property_id),
 CASE WHEN scenario='later' THEN 85.25 ELSE 0::numeric END,'only the confirmed deduction consumed rent for '||scenario)
 FROM timing_case t;
RESET ROLE;

SELECT is((SELECT count(*) FROM public.activity_logs log WHERE log.organization_id=t.org
 AND log.entity_id=t.submission_id AND log.action='corrected_owner_deduction' AND log.actor_id=t.actor
 AND log.new_values->>'reversalId'=t.result->>'reversalId'),1::bigint,
 'replay records only one staff correction for '||scenario) FROM timing_case t;

-- A later rent receipt would normally trigger automatic expense settlement.
-- Prove that there really is cash and this particular advance stays open.
SET LOCAL session_replication_role=replica;
SELECT pg_temp.seed_rent(t,9,20) FROM timing_case t WHERE scenario='owed';
SET LOCAL session_replication_role=origin;
SELECT is(app_private.property_held_cash_balance(org,property_id),120::numeric,'rent is available to the automatic sweep')
 FROM timing_case WHERE scenario='owed';
SELECT is(app_private.apply_available_owner_cash(org,property_id,month_start+9,actor),0::numeric,
 'new rent does not automatically settle a deliberately outstanding deduction') FROM timing_case WHERE scenario='owed';
SELECT is(app_private.owner_invoice_line_outstanding(org,owner_line),85.25::numeric,'IPS is still owed the whole cost')
 FROM timing_case WHERE scenario='owed';
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations a WHERE a.owner_invoice_line_id=t.owner_line
 AND a.reversal_of_id IS NULL AND NOT EXISTS(SELECT FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=a.id)),
 CASE WHEN scenario='later' THEN 1::bigint ELSE 0::bigint END,'only intended active deductions remain for '||scenario)
 FROM timing_case t;
SELECT is((SELECT count(*) FROM public.finance_payments p WHERE p.property_id=t.property_id),1::bigint,
 'no additional vendor payment for '||scenario) FROM timing_case t;
SELECT ok(EXISTS(SELECT FROM public.finance_payments p JOIN public.finance_payment_allocations a ON p.id=a.payment_id
 JOIN public.finance_expense_items e ON e.id=a.expense_item_id WHERE p.id=t.vendor_payment AND a.id=t.vendor_allocation
 AND e.id=t.expense_id AND e.paid_date=t.month_start+1 AND p.paid_date=e.paid_date AND a.paid_date=e.paid_date
 AND e.amount=85.25 AND p.amount=85.25 AND a.amount=85.25),
 'the original expense and vendor payment retain the actual amount and date for '||scenario) FROM timing_case t;
SELECT is((SELECT sum(amount) FROM public.tenant_invoice_payments p WHERE p.invoice_id=t.rent_invoice),
 CASE WHEN scenario='later' THEN 100::numeric ELSE 120::numeric END,'rent remains separate from the deduction for '||scenario)
 FROM timing_case t;

-- Staff already reversed a different expense on the same day, before the
-- draft existed. Its historic cash pair must not consume the later receipt.
CREATE TEMP TABLE staff_history AS SELECT t.*,gen_random_uuid() old_expense,gen_random_uuid() old_line,
 gen_random_uuid() old_charge,gen_random_uuid() old_deduction,gen_random_uuid() old_reversal
 FROM timing_case t WHERE scenario='owed';
GRANT SELECT ON staff_history TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO public.finance_expense_items(id,organization_id,property_id,unit_id,expense_type,vendor_label,invoice_date,amount,category,status)
SELECT old_expense,org,property_id,unit_id,'vendor_bill','Cancelled repair',month_start+1,25,'other','posted' FROM staff_history;
INSERT INTO public.ips_expense_responsibilities(id,organization_id,property_id,finance_expense_item_id,responsibility,
 responsible_person_id,customer_category,customer_label,internal_cost_amount,customer_total_amount,held_cash_amount,
 ips_advance_amount,idempotency_key,owner_invoice_line_id)
SELECT old_charge,org,property_id,old_expense,'owner',owner_id,'other','Cancelled repair',25,25,25,0,
 'cancelled-cleaning',old_line FROM staff_history;
INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
SELECT old_line,org,owner_invoice,property_id,'owner_expense',old_charge,'Cancelled repair',25,2,month_start+1 FROM staff_history;
INSERT INTO public.owner_charge_cash_allocations(id,organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by,reversal_of_id)
SELECT old_deduction,org,property_id,old_line,month_start+1,25,reviewer,NULL::uuid FROM staff_history
UNION ALL SELECT old_reversal,org,property_id,old_line,month_start+1,-25,reviewer,old_deduction FROM staff_history;
INSERT INTO public.expense_customer_adjustments(organization_id,submission_id,property_id,responsibility_id,responsibility,
 owner_invoice_id,adjustment_date,amount,currency,reason,created_by)
SELECT org,gen_random_uuid(),property_id,old_charge,'owner',owner_invoice,month_start+1,-25,'USD','Wrong repair charge',reviewer
 FROM staff_history;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'timing-existing-reversal') FROM staff_history;
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets s WHERE s.organization_id=t.org
 AND s.source_line_id IN (t.old_deduction,t.old_reversal)),2::bigint,
 'draft preserves both sides of the earlier staff cancellation') FROM staff_history t;
SELECT is((SELECT count(*) FROM public.owner_component_movements m JOIN public.owner_event_owner_allocations a
 ON a.id=m.owner_event_owner_allocation_id JOIN public.owner_event_allocation_sets s ON s.id=a.allocation_set_id
 WHERE s.source_line_id IN (t.old_deduction,t.old_reversal)),0::bigint,
 'a cancelled, never-assigned cash pair leaves no owner movements') FROM staff_history t;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='ips_held_owner_cash'),120::numeric,
 'both receipts remain in full after the earlier staff cancellation') FROM staff_history t;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='owner_due_to_ips'),85.25::numeric,
 'the cancelled expense and its adjustment net to zero without clearing the separate advance') FROM staff_history t;
RESET ROLE;

-- Conversely a real debit already assigned to the owner keeps its movements.
INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by,reversal_of_id)
SELECT org,property_id,owner_line,month_start+6,-85.25,actor,(result->>'replacementId')::uuid
 FROM timing_case WHERE scenario='later';
SELECT ok(NOT app_private.cancelled_pending_expense(c),'a posted deduction is never converted into history-only activity')
 FROM timing_case t JOIN public.owner_charge_cash_allocations c ON c.id=(t.result->>'replacementId')::uuid;
SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property_id,owner_id,month_start,'timing-posted-reversal')
 FROM timing_case WHERE scenario='later';
SELECT is((SELECT count(*) FROM public.owner_component_movements m WHERE m.property_id=t.property_id
 AND m.reversal_of_movement_id IS NOT NULL AND m.event_date=t.month_start+6),2::bigint,
 'reversing a posted deduction restores both original movements') FROM timing_case t WHERE scenario='later';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=t.property_id AND m.component='ips_held_owner_cash'),100::numeric,
 'reversed posted cash returns to the owner once') FROM timing_case t WHERE scenario='later';
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
