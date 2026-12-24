BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- One genuine issued bill per collection route. All data, including the
-- deliberately failing triggers below, is rolled back at the end of the test.
CREATE TEMP TABLE payment_case (
  route text PRIMARY KEY, org uuid DEFAULT '752a87b8-bd04-4a45-9cb8-00687af66e73',
  actor uuid DEFAULT gen_random_uuid(), branch uuid DEFAULT gen_random_uuid(),
  owner_id uuid, tenant_id uuid, property_id uuid, lease_id uuid, invoice_id uuid,
  account_id uuid, month_start date, payment_id uuid, replacement_id uuid,
  reversal_id uuid, unassigned_id uuid, increased_id uuid,
  utility_line_id uuid, mixed_id uuid, mixed_ref_id uuid, mixed_reduced_id uuid,
  mixed_increased_id uuid, mixed_full_id uuid
);
INSERT INTO payment_case(route) VALUES ('through_ips');
GRANT SELECT, UPDATE ON payment_case TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data)
 SELECT actor,'authenticated','authenticated',actor||'@atomic-payment.test','{}' FROM payment_case;
INSERT INTO public.organizations(id,name,slug)
 SELECT org,'Atomic payment regression',org::text FROM payment_case ON CONFLICT(id) DO NOTHING;
INSERT INTO public.organization_authorization_states(organization_id,ordinary_access_enabled,transition_manifest_required)
 SELECT org,true,false FROM payment_case
 ON CONFLICT(organization_id) DO UPDATE SET ordinary_access_enabled=true,transition_manifest_required=false;
INSERT INTO public.organization_branches(id,organization_id,name,code)
 SELECT branch,org,'Atomic payment branch','ATOM' FROM payment_case;
INSERT INTO public.organization_members(organization_id,user_id,role)
 SELECT org,actor,'super_admin' FROM payment_case;
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM payment_case),true);
INSERT INTO payment_case(route,org,actor,branch)
 SELECT 'direct_to_owner',org,actor,branch FROM payment_case WHERE route='through_ips';

-- Inject failures after the reversal, after the replacement and during
-- reversal of a previously unassigned rent receipt. Never mock the RPC.
CREATE FUNCTION pg_temp.reject_payment_step() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('test.reject_payment_step',true)=TG_ARGV[0] THEN
   RAISE EXCEPTION 'failed at %',TG_ARGV[0] USING ERRCODE='PFT01';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER reject_ips_replacement BEFORE INSERT ON public.tenant_invoice_payments
 FOR EACH ROW WHEN (NEW.reversal_of_id IS NULL)
 EXECUTE FUNCTION pg_temp.reject_payment_step('replacement');
CREATE TRIGGER reject_direct_replacement BEFORE INSERT ON public.owner_collection_confirmations
 FOR EACH ROW WHEN (NEW.reversal_of_id IS NULL)
 EXECUTE FUNCTION pg_temp.reject_payment_step('replacement');
CREATE TRIGGER reject_owner_share BEFORE INSERT ON public.owner_event_allocation_sets
 FOR EACH ROW WHEN (NEW.source_type IN ('tenant_rent_receipt','owner_direct_rent_receipt'))
 EXECUTE FUNCTION pg_temp.reject_payment_step('owner share');
CREATE TRIGGER reject_owner_reversal BEFORE INSERT ON public.owner_event_allocation_sets
 FOR EACH ROW WHEN (NEW.source_type='reversal')
 EXECUTE FUNCTION pg_temp.reject_payment_step('owner reversal');

SET LOCAL ROLE authenticated;
UPDATE payment_case SET month_start=date_trunc('month',public.get_lease_rent_business_date(org))::date;
UPDATE payment_case SET owner_id=public.create_person(
 p_organization_id=>org,p_branch_id=>branch,p_display_name=>'Owner '||route,
 p_legal_name=>NULL,p_party_type=>'individual',p_primary_email=>NULL,p_primary_phone=>NULL,
 p_tax_identifier=>NULL,p_notes=>NULL,p_roles=>ARRAY['owner']);
UPDATE payment_case SET tenant_id=public.create_person(
 p_organization_id=>org,p_branch_id=>branch,p_display_name=>'Tenant '||route,
 p_legal_name=>NULL,p_party_type=>'individual',p_primary_email=>NULL,p_primary_phone=>NULL,
 p_tax_identifier=>NULL,p_notes=>NULL,p_roles=>ARRAY['tenant']);
UPDATE payment_case SET property_id=public.create_property_minimal(
 p_organization_id=>org,p_branch_id=>branch,p_name=>'Payment property '||route,
 p_code=>CASE WHEN route='through_ips' THEN 'ATOMIPS' ELSE 'ATOMOWNER' END,
 p_property_type=>'Residential apartment',p_address=>NULL,p_registered_date=>NULL,
 p_idempotency_key=>'atomic-property-'||route,p_owner_person_id=>owner_id,
 p_owner_started_on=>(month_start-interval '1 month')::date,p_owner_ownership_percent=>100);
SELECT public.set_property_rental_structure(org,property_id,'single_space') FROM payment_case;
UPDATE payment_case SET lease_id=(public.create_lease_with_deposit_receipt(
 p_organization_id=>org,p_property_id=>property_id,p_unit_id=>NULL,p_primary_tenant_person_id=>tenant_id,
 p_lease_start_date=>month_start,p_lease_end_date=>(month_start+interval '6 months')::date,p_rent_amount=>120,
 p_rent_currency=>'USD',p_rent_due_day=>1,p_payment_frequency=>'monthly',p_term_status=>'draft',
 p_deposit_amount=>100,p_deposit_currency=>'USD',p_lease_status=>'draft',p_relationship_payload=>'{}',
 p_billing_rule=>jsonb_build_object('billingRecipientKind','individual','billingRecipientPersonId',tenant_id,
 'chargeManagementFeeWhenActive',false,'chargeThroughLeaseEnd',true,'collectionRoute',route,
 'finalPeriodProratedAmount',NULL,'firstPeriodProratedAmount',NULL,'fullManagementFeeDuringProration',false,
 'leaseEndProrationRule','actual_days','leaseStartProrationRule','actual_days','managementFeeMode','percentage',
 'managementFeeValue',0,'midPeriodRentChangeRule','next_full_month','rentCalculationTimezone','Asia/Phnom_Penh',
 'shortMonthDueDayRule','last_calendar_day'),p_deposit_received=>false,p_deposit_received_amount=>NULL,
 p_deposit_received_on=>NULL,p_idempotency_key=>'atomic-lease-'||route)->>'leaseId')::uuid;
SELECT public.transition_lease_lifecycle(
 p_organization_id=>c.org,p_lease_id=>c.lease_id,p_expected_status=>'draft',
 p_expected_occupancy_id=>o.id,p_transition=>'activate',p_effective_date=>c.month_start,
 p_scheduled_move_out_date=>NULL,p_reason=>'Payment regression activation',p_idempotency_key=>'atomic-activate-'||c.route)
FROM payment_case c JOIN public.lease_occupancies o ON o.organization_id=c.org AND o.lease_id=c.lease_id
 WHERE o.archived_at IS NULL AND o.evidence_state='accepted';
UPDATE payment_case c SET invoice_id=i.id FROM public.tenant_invoices i
 WHERE i.organization_id=c.org AND i.lease_id=c.lease_id AND i.billing_period_start=c.month_start;
UPDATE payment_case c SET account_id=a.id FROM public.finance_accounts a
 WHERE a.organization_id=c.org AND a.system_role='operating_bank' AND a.archived_at IS NULL;
UPDATE payment_case SET payment_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,120,month_start,account_id,'Original reference',NULL,'atomic-ips-original') WHERE route='through_ips';
UPDATE payment_case SET payment_id=public.confirm_owner_collected_rent(
 org,invoice_id,120,month_start,'Original reference',NULL,'atomic-direct-original') WHERE route='direct_to_owner';
SELECT public.allocate_owner_event(c.org,'tenant_rent_receipt',a.id,'atomic-original-'||a.id)
 FROM payment_case c JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=c.org AND a.payment_id=c.payment_id;
SELECT public.allocate_owner_event(c.org,'owner_direct_rent_receipt',a.id,'atomic-original-'||a.id)
 FROM payment_case c JOIN public.owner_collection_confirmation_allocations a ON a.organization_id=c.org AND a.confirmation_id=c.payment_id;
SELECT public.flag_finance_entry_not_clear(org,'tenant_invoice_payment',payment_id,true,'Check bank reference')
 FROM payment_case WHERE route='through_ips';
RESET ROLE;

CREATE FUNCTION pg_temp.edit_payment(p_route text,p_key text,p_amount numeric DEFAULT 95.25)
RETURNS uuid LANGUAGE sql AS $$
 SELECT public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,'Original reference',
   month_start-2,p_amount,'Corrected reference',p_key||'-'||route)
 FROM payment_case WHERE route=p_route;
$$;
-- The owner still covers both dates, but their historical start date no
-- longer matches the owner allocation recorded with the original payment.
CREATE FUNCTION pg_temp.retroactive_owner_start(p_route text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c payment_case%ROWTYPE;
BEGIN
 SELECT * INTO STRICT c FROM payment_case WHERE route=p_route;
 UPDATE public.property_owners SET started_on=c.month_start-40
   WHERE organization_id=c.org AND property_id=c.property_id;
 PERFORM pg_temp.edit_payment(c.route,'atomic-retro-owner');
 RAISE EXCEPTION 'Retroactive owner change was ignored';
END; $$;
SELECT throws_ok(format('SELECT pg_temp.retroactive_owner_start(%L)',route),
 '23514','tenant_rent_date_owner_roster_changed',route||' rejects changed owner history on combined edit')
 FROM payment_case;

-- A historical payout without an owner assignment has no funding link yet.
-- throws_ok rolls the synthetic payout back with the blocked command.
CREATE FUNCTION pg_temp.unassigned_payout(p_remove boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c payment_case%ROWTYPE;
BEGIN
 SELECT * INTO STRICT c FROM payment_case WHERE route='through_ips';
 INSERT INTO public.property_withdrawals(organization_id,property_id,owner_person_id,withdrawal_date,
   amount,currency,reference,idempotency_key,created_by)
 VALUES(c.org,c.property_id,c.owner_id,c.month_start,120,'USD','Existing payout','atomic-existing-payout',c.actor);
 IF p_remove THEN
   PERFORM public.reverse_rent_payment(c.org,c.route,c.payment_id,c.month_start,'Duplicate rent confirmed','atomic-used-remove');
 ELSE
   PERFORM pg_temp.edit_payment(c.route,'atomic-used-edit');
 END IF;
 RAISE EXCEPTION 'Unassigned payout was ignored';
END; $$;
SELECT throws_ok('SELECT pg_temp.unassigned_payout(false)','23514','owner_money_already_paid_out',
 'cannot reduce the receipt below an unassigned payout');
SELECT throws_ok('SELECT pg_temp.unassigned_payout(true)','23514','owner_money_already_paid_out',
 'cannot remove the receipt behind an unassigned payout');
SET LOCAL ROLE authenticated;
SELECT ok(NOT has_function_privilege('anon',
 'public.correct_rent_payment(uuid,text,uuid,uuid,date,numeric,text,date,numeric,text,text)','EXECUTE'),
 'anonymous clients cannot edit receipts');
SELECT ok(NOT has_function_privilege('anon',
 'public.reverse_rent_payment(uuid,text,uuid,date,text,text)','EXECUTE'),
 'anonymous clients cannot reverse receipts');
SELECT set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
SELECT throws_ok($$SELECT pg_temp.edit_payment('through_ips','atomic-outsider')$$,
 '42501',NULL,'unrelated user cannot edit a receipt');
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM payment_case WHERE route='through_ips'),true);
SELECT public.set_financial_month_lock(org,(month_start-interval '1 month')::date,true,'Close target month for test')
 FROM payment_case WHERE route='through_ips';
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L)',route,'atomic-locked'),
 '55000','Financial month is locked',route||' cannot backdate into a locked month') FROM payment_case;
SELECT public.set_financial_month_lock(org,(month_start-interval '1 month')::date,false,'Reopen target month for test')
 FROM payment_case WHERE route='through_ips';
SELECT public.set_financial_month_lock(org,month_start,true,'Close original month for test')
 FROM payment_case WHERE route='through_ips';
SELECT throws_ok(format($$SELECT public.reverse_rent_payment(org,route,payment_id,month_start,
 'Duplicate rent confirmed','atomic-locked-remove') FROM payment_case WHERE route=%L$$,route),
 '55000','Financial month is locked',route||' cannot reverse a payment in a locked month') FROM payment_case;
SELECT public.set_financial_month_lock(org,month_start,false,'Reopen original month for test')
 FROM payment_case WHERE route='through_ips';
SELECT throws_ok(format($$SELECT public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,
 'Original reference',public.get_lease_rent_business_date(org)+1,120,'Next day','atomic-future')
 FROM payment_case WHERE route=%L$$,route),'22023','payment_correction_inputs_invalid',route||' rejects future receipts')
 FROM payment_case;
SELECT throws_ok(format($$SELECT public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,119,
 'Original reference',month_start-2,95.25,'Corrected reference','atomic-stale-amount') FROM payment_case WHERE route=%L$$,route),
 '23514','payment_correction_source_changed',route||' rejects stale original amount') FROM payment_case;
SELECT throws_ok(format($$SELECT public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,
 'Old reference',month_start-2,95.25,'Corrected reference','atomic-stale-ref') FROM payment_case WHERE route=%L$$,route),
 '23514','payment_correction_source_changed',route||' rejects stale original reference') FROM payment_case;
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L,121)',route,'atomic-overpayment'),
 '22023',NULL,route||' disallows overpayment') FROM payment_case;

-- Both failures must restore the original payment, owner share, note,
-- month and idempotency claim. Successful retry below uses this same key.
SELECT set_config('test.reject_payment_step','replacement',true);
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L)',route,'atomic-edit'),
 'PFT01','failed at replacement',route||' rolls back reversal if the replacement fails') FROM payment_case;
SELECT set_config('test.reject_payment_step','owner share',true);
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L)',route,'atomic-edit'),
 'PFT01','failed at owner share',route||' rolls back both legs if owner assignment fails') FROM payment_case;
SELECT set_config('test.reject_payment_step','',true);
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,payment_case c WHERE p.invoice_id=c.invoice_id),
 1::bigint,'only the original IPS receipt survives the failures');
SELECT is((SELECT count(*) FROM public.owner_collection_confirmations p,payment_case c WHERE p.invoice_id=c.invoice_id),
 1::bigint,'only the original direct-owner confirmation survives the failures');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets s
 WHERE s.organization_id=c.org AND s.property_id=c.property_id AND s.source_type IN
 ('tenant_rent_receipt','owner_direct_rent_receipt','reversal')),1::bigint,
 c.route||' has one original owner allocation and no reversal') FROM payment_case c;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.organization_id=c.org AND m.property_id=c.property_id AND m.component='ips_held_owner_cash'),
 120::numeric,'the original owner balance survives late failures');
SELECT is((SELECT count(*) FROM public.finance_entry_flags f,payment_case c
 WHERE f.organization_id=c.org AND f.source_id=c.payment_id AND f.status='open'
 AND f.day_unknown AND f.note='Check bank reference'),1::bigint,'the original question is still open');
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b WHERE b.id=c.invoice_id),
 0::numeric,c.route||' bill remains fully paid after failed changes') FROM payment_case c;

UPDATE payment_case SET replacement_id=pg_temp.edit_payment(route,'atomic-edit');
SELECT is(pg_temp.edit_payment(route,'atomic-edit'),replacement_id,
 route||' double save returns the first replacement') FROM payment_case;
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L,95.26)',route,'atomic-edit'),
 '22023','Conflicting financial idempotency request',route||' same key cannot change amount') FROM payment_case;
SELECT throws_ok(format('SELECT pg_temp.edit_payment(%L,%L)',route,'atomic-second-tab'),
 '23514','payment_correction_source_changed',route||' second tab cannot replace the original again') FROM payment_case;
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,payment_case c WHERE p.invoice_id=c.invoice_id),
 3::bigint,'one original IPS receipt, one reversal and one replacement');
SELECT is((SELECT count(*) FROM public.owner_collection_confirmations p,payment_case c WHERE p.invoice_id=c.invoice_id),
 3::bigint,'one original direct-owner confirmation, one reversal and one replacement');
SELECT ok(EXISTS(SELECT 1 FROM public.tenant_invoice_payments old_payment
 JOIN public.tenant_invoice_payments new_payment ON new_payment.reconciliation_source_id=old_payment.reconciliation_source_id
 JOIN payment_case c ON c.payment_id=old_payment.id AND c.replacement_id=new_payment.id
 WHERE old_payment.received_date=c.month_start AND old_payment.amount=120 AND old_payment.reference='Original reference'
 AND new_payment.received_date=c.month_start-2 AND new_payment.amount=95.25 AND new_payment.reference='Corrected reference'),
 'combined edit preserves the original, account and evidence while applying new values');
SELECT ok(EXISTS(SELECT 1 FROM public.owner_collection_confirmations p JOIN payment_case c ON c.replacement_id=p.id
 WHERE p.confirmed_date=c.month_start-2 AND p.amount=95.25 AND p.reference='Corrected reference'
 AND p.owner_person_id=c.owner_id),'direct correction keeps the recipient and updates date, amount and reference');
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b WHERE b.id=c.invoice_id),
 24.75::numeric,c.route||' applies the difference once') FROM payment_case c;
SELECT is((SELECT sum(a.allocated_gross_signed_amount) FROM public.owner_event_owner_allocations a
 JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id AND s.id=a.allocation_set_id
 WHERE s.organization_id=c.org AND s.property_id=c.property_id AND a.owner_person_id=c.owner_id
 AND s.source_type IN ('tenant_rent_receipt','owner_direct_rent_receipt','reversal')),
 95.25::numeric,c.route||' net owner allocation includes one corrected credit') FROM payment_case c;
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets s
 WHERE s.organization_id=c.org AND s.source_id=c.replacement_id AND s.event_date=c.month_start-2
 AND s.gross_signed_amount=95.25),1::bigint,c.route||' restores the assignment on the new date') FROM payment_case c;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash' AND m.event_date=c.month_start),
 0::numeric,'old month nets to zero');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash' AND m.event_date=c.month_start-2),
 95.25::numeric,'previous month reflects the backdated receipt once');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,payment_case c
 WHERE p.invoice_id=c.invoice_id AND c.route='direct_to_owner'),0::bigint,
 'editing direct-owner rent creates no IPS payment');
SELECT is((SELECT count(*) FROM public.finance_entry_flags f,payment_case c
 WHERE f.organization_id=c.org AND f.source_id=c.replacement_id AND f.status='open'
 AND NOT f.day_unknown AND f.booked_date=c.month_start-2 AND f.note='Check bank reference'),
 1::bigint,'backdating resolves the unknown day and moves the note once');
SELECT is((SELECT status FROM public.finance_entry_flags f,payment_case c WHERE f.source_id=c.payment_id),
 'cleared','old question remains in history');

-- The replacement itself can be reversed once. A retry must not overcorrect.
UPDATE payment_case SET reversal_id=public.reverse_rent_payment(org,route,replacement_id,
 month_start-2,'Duplicate rent confirmed','atomic-remove-'||route);
SELECT is(public.reverse_rent_payment(org,route,replacement_id,month_start-2,
 'Duplicate rent confirmed','atomic-remove-'||route),reversal_id,route||' reversal replay returns same result')
 FROM payment_case;
SELECT throws_ok(format($$SELECT public.reverse_rent_payment(org,route,replacement_id,month_start-2,
 'Duplicate rent confirmed','atomic-remove-second-tab') FROM payment_case WHERE route=%L$$,route),
 '23514','payment_correction_source_changed',route||' cannot reverse twice with a different key') FROM payment_case;
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b WHERE b.id=c.invoice_id),
 120::numeric,c.route||' removal restores full invoice balance once') FROM payment_case c;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash'),0::numeric,
 'removal leaves no owner rent from either route');
SELECT is((SELECT status FROM public.finance_entry_flags f,payment_case c WHERE f.source_id=c.replacement_id),
 'cleared','removed receipt does not leave a dangling open question');

-- Reversal may need a temporary owner assignment. A failed attempt must
-- roll that back too, and an edit must keep unassigned income unassigned.
UPDATE payment_case SET unassigned_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,50,month_start,account_id,NULL,NULL,'atomic-unassigned') WHERE route='through_ips';
SELECT set_config('test.reject_payment_step','owner reversal',true);
SELECT throws_ok($$SELECT public.reverse_rent_payment(org,route,unassigned_id,month_start,
 'Remove unassigned receipt','atomic-remove-unassigned') FROM payment_case WHERE route='through_ips'$$,
 'PFT01','failed at owner reversal','failed removal rolls back temporary assignment');
SELECT set_config('test.reject_payment_step','',true);
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets s,payment_case c
 WHERE s.organization_id=c.org AND s.source_id=c.unassigned_id),0::bigint,'no stray assignment after failed removal');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,payment_case c
 WHERE p.reversal_of_id=c.unassigned_id),0::bigint,'no stray reversal after failed removal');
UPDATE payment_case SET increased_id=public.correct_rent_payment(org,route,invoice_id,unassigned_id,
 month_start,50,'',month_start,75,'Correct partial rent','atomic-increase') WHERE route='through_ips';
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b,payment_case c
 WHERE b.id=c.invoice_id AND c.route='through_ips'),45::numeric,'increased partial payment settles exactly $75');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets s,payment_case c
 WHERE s.organization_id=c.org AND s.source_id=c.increased_id),0::bigint,'unassigned replacement stays unassigned');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash'),0::numeric,
 'temporary assignment and reversal net to zero');

-- Mixed receipts must preserve allocation order, account, and the meaning
-- of each charge. The prior $75 partial payment leaves $45 of rent unpaid.
UPDATE payment_case SET utility_line_id=(public.create_manual_tenant_charge(
 org,lease_id,'utilities',month_start,month_start,20,'Electricity','atomic-utility')->>'lineId')::uuid
 WHERE route='through_ips';
SELECT throws_ok($$SELECT public.correct_rent_payment(org,route,invoice_id,increased_id,
 month_start,75,'Correct partial rent',month_start,121,'Correct partial rent','atomic-no-spill')
 FROM payment_case WHERE route='through_ips'$$,'22023','payment_correction_exceeds_paid_lines',
 'a rent-only receipt cannot be increased by silently including a new unpaid utility charge');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,payment_case c
 WHERE p.reversal_of_id=c.increased_id),0::bigint,'capacity rejection leaves the original payment intact');
UPDATE payment_case c SET mixed_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,50,month_start,account_id,'Mixed bank receipt',jsonb_build_array(
   jsonb_build_object('lineId',(SELECT id FROM public.tenant_invoice_lines l
     WHERE l.invoice_id=c.invoice_id AND l.line_type='rent'),'amount',35),
   jsonb_build_object('lineId',utility_line_id,'amount',15)),'atomic-mixed') WHERE route='through_ips';
SELECT public.allocate_owner_event(c.org,'tenant_rent_receipt',a.id,'atomic-mixed-rent-'||a.id)
 FROM payment_case c JOIN public.tenant_invoice_payment_allocations a ON a.payment_id=c.mixed_id
 WHERE a.invoice_line_id<>c.utility_line_id;
SELECT public.flag_finance_entry_not_clear(org,'tenant_invoice_payment',mixed_id,true,'Bank day to verify')
 FROM payment_case WHERE route='through_ips';
SAVEPOINT mixed_date;
SELECT lives_ok($$SELECT public.correct_rent_payment(org,route,invoice_id,mixed_id,month_start,50,
 'Mixed bank receipt',month_start-2,49,'Updated reference','atomic-mixed-date')
 FROM payment_case WHERE route='through_ips'$$,'a receipt with rent and another charge can change its date and amount');
SELECT results_eq($$SELECT p.received_date-c.month_start,a.amount FROM payment_case c
 JOIN public.tenant_invoice_payments p ON p.invoice_id=c.invoice_id AND p.amount=49 AND p.reversal_of_id IS NULL
 JOIN public.tenant_invoice_payment_allocations a ON a.payment_id=p.id
 WHERE c.route='through_ips' ORDER BY a.allocation_order$$,$$VALUES (-2,35::numeric),(-2,14::numeric)$$,
 'the new receipt keeps the split between the charges');
ROLLBACK TO mixed_date;
UPDATE payment_case SET mixed_ref_id=public.correct_rent_payment(org,route,invoice_id,mixed_id,
 month_start,50,'Mixed bank receipt',month_start,50,'Updated reference','atomic-mixed-ref')
 WHERE route='through_ips';
SELECT results_eq($$SELECT a.amount FROM payment_case c JOIN public.tenant_invoice_payment_allocations a
 ON a.payment_id=c.mixed_ref_id ORDER BY a.allocation_order$$,
 $$VALUES (35::numeric),(15::numeric)$$,'reference-only edit preserves the allocation split and order');
SELECT is((SELECT count(*) FROM payment_case c JOIN public.finance_entry_flags f ON f.source_id=c.mixed_ref_id
 WHERE f.status='open' AND f.day_unknown AND f.note='Bank day to verify'),1::bigint,
 'reference-only change preserves both the unknown day and question');
UPDATE payment_case SET mixed_reduced_id=public.correct_rent_payment(org,route,invoice_id,mixed_ref_id,
 month_start,50,'Updated reference',month_start,46,'Updated reference','atomic-mixed-reduce')
 WHERE route='through_ips';
SELECT results_eq($$SELECT l.line_type::text,a.amount FROM payment_case c JOIN public.tenant_invoice_payment_allocations a
 ON a.payment_id=c.mixed_reduced_id JOIN public.tenant_invoice_lines l ON l.id=a.invoice_line_id ORDER BY a.allocation_order$$,
 $$VALUES ('rent'::text,35::numeric),('utility'::text,11::numeric)$$,
 'reduction comes off the last charge without silently moving money to rent');
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b,payment_case c
 WHERE b.id=c.invoice_id AND c.route='through_ips'),19::numeric,'mixed invoice balance uses $75 + $35 + $11 once');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash'),35::numeric,
 'only the assigned rent is held for the owner after correcting the mixed receipt');
SELECT is((SELECT count(*) FROM payment_case c JOIN public.finance_entry_flags f ON f.property_id=c.property_id
 WHERE f.status='open' AND f.source_type='tenant_invoice_payment'),1::bigint,
 'two same-date corrections still leave only one open payment flag');
SELECT ok(EXISTS(SELECT 1 FROM payment_case c JOIN public.finance_entry_flags f ON f.source_id=c.mixed_reduced_id
 WHERE f.status='open' AND f.day_unknown AND f.note='Bank day to verify'),
 'amount-only edit transfers the original note and leaves the unknown day unresolved');
UPDATE payment_case SET mixed_increased_id=public.correct_rent_payment(org,route,invoice_id,mixed_reduced_id,
 month_start,46,'Updated reference',month_start,47,'Updated reference','atomic-mixed-increase')
 WHERE route='through_ips';
SELECT results_eq($$SELECT l.line_type::text,a.amount FROM payment_case c JOIN public.tenant_invoice_payment_allocations a
 ON a.payment_id=c.mixed_increased_id JOIN public.tenant_invoice_lines l ON l.id=a.invoice_line_id ORDER BY a.allocation_order$$,
 $$VALUES ('rent'::text,36::numeric),('utility'::text,11::numeric)$$,
 'increasing the payment by one dollar preserves the existing utility allocation');
UPDATE payment_case SET mixed_full_id=public.correct_rent_payment(org,route,invoice_id,mixed_increased_id,
 month_start,47,'Updated reference',month_start,65,'Updated reference','atomic-mixed-full')
 WHERE route='through_ips';
SELECT results_eq($$SELECT l.line_type::text,a.amount FROM payment_case c JOIN public.tenant_invoice_payment_allocations a
 ON a.payment_id=c.mixed_full_id JOIN public.tenant_invoice_lines l ON l.id=a.invoice_line_id ORDER BY a.allocation_order$$,
 $$VALUES ('rent'::text,45::numeric),('utility'::text,20::numeric)$$,
 'increase fills the remaining rent capacity and then the utility balance');
SELECT is((SELECT balance_due FROM public.tenant_invoice_balances b,payment_case c
 WHERE b.id=c.invoice_id AND c.route='through_ips'),0::numeric,'the corrected split fully settles the invoice');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,payment_case c
 WHERE m.property_id=c.property_id AND m.component='ips_held_owner_cash'),45::numeric,
 'only the $45 assigned rent is held after repeated increases');

-- A completed result must not bypass the financial generation fence.
RESET ROLE;
INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
 SELECT org,1,'frozen',month_start-365 FROM payment_case WHERE route='through_ips'
 ON CONFLICT(organization_id) DO NOTHING;
UPDATE app_private.financial_write_controls SET status='open'
 WHERE organization_id=(SELECT org FROM payment_case WHERE route='through_ips');
SELECT set_config('request.headers','{}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.edit_payment('through_ips','atomic-edit')$$,
 '22023','financial_generation_required','even a completed edit requires the active generation');
SELECT throws_ok($$SELECT public.reverse_rent_payment(org,route,replacement_id,month_start-2,
 'Duplicate rent confirmed','atomic-remove-'||route) FROM payment_case WHERE route='direct_to_owner'$$,
 '22023','financial_generation_required','even a completed removal requires the active generation');
SELECT * FROM finish();
ROLLBACK;
