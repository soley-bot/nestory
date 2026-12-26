BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Entirely fresh, rollback-only fixture. Financial rows are made through the
-- same checked commands as the application; no immutable row is rewritten.
CREATE TEMP TABLE date_case (
  org uuid DEFAULT '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid, actor uuid DEFAULT gen_random_uuid(),
  branch uuid DEFAULT gen_random_uuid(), owner_id uuid, tenant_id uuid,
  property_id uuid, lease_id uuid, invoice_id uuid, account_id uuid,
  payment_id uuid, replacement_id uuid, second_replacement_id uuid, extra_payment_id uuid,
  deposit_id uuid, liability_id uuid, deposit_event_id uuid, application_id uuid,
  utility_line_id uuid, submission_id uuid,
  original_source jsonb, replacement_source jsonb, today date, month date
);
INSERT INTO date_case DEFAULT VALUES;
GRANT SELECT, UPDATE ON date_case TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data)
 SELECT actor,'authenticated','authenticated',actor||'@receipt-date.test','{}' FROM date_case;
INSERT INTO public.organizations(id,name,slug)
 SELECT org,'Receipt date regression',org::text FROM date_case ON CONFLICT(id) DO NOTHING;
INSERT INTO public.organization_authorization_states(organization_id,ordinary_access_enabled,transition_manifest_required)
 SELECT org,true,false FROM date_case
 ON CONFLICT(organization_id) DO UPDATE SET ordinary_access_enabled=true,transition_manifest_required=false;
INSERT INTO public.organization_branches(id,organization_id,name,code)
 SELECT branch,org,'Receipt branch','RECEIPT' FROM date_case;
INSERT INTO public.organization_members(organization_id,user_id,role)
 SELECT org,actor,'super_admin' FROM date_case;
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM date_case),true);
SET LOCAL ROLE authenticated;
UPDATE date_case SET today=public.get_lease_rent_business_date(org);
UPDATE date_case SET month=date_trunc('month',today)::date;
UPDATE date_case SET owner_id=public.create_person(
 p_organization_id=>org,p_branch_id=>branch,p_display_name=>'Receipt owner',
 p_legal_name=>NULL,p_party_type=>'individual',p_primary_email=>NULL,p_primary_phone=>NULL,
 p_tax_identifier=>NULL,p_notes=>NULL,p_roles=>ARRAY['owner']);
UPDATE date_case SET tenant_id=public.create_person(
 p_organization_id=>org,p_branch_id=>branch,p_display_name=>'Receipt tenant',
 p_legal_name=>NULL,p_party_type=>'individual',p_primary_email=>NULL,p_primary_phone=>NULL,
 p_tax_identifier=>NULL,p_notes=>NULL,p_roles=>ARRAY['tenant']);
UPDATE date_case SET property_id=public.create_property_minimal(
 p_organization_id=>org,p_branch_id=>branch,p_name=>'Receipt property',p_code=>'RECEIPT',
 p_property_type=>'Residential apartment',p_address=>NULL,p_registered_date=>NULL,
 p_idempotency_key=>'receipt-date-property',p_owner_person_id=>owner_id,
 p_owner_started_on=>(month-interval '1 month')::date,p_owner_ownership_percent=>100);
SELECT public.set_property_rental_structure(org,property_id,'single_space') FROM date_case;
UPDATE date_case SET lease_id=(public.create_lease_with_deposit_receipt(
 p_organization_id=>org,p_property_id=>property_id,p_unit_id=>NULL,p_primary_tenant_person_id=>tenant_id,
 p_lease_start_date=>month,p_lease_end_date=>(month+interval '6 months')::date,p_rent_amount=>120,
 p_rent_currency=>'USD',p_rent_due_day=>1,p_payment_frequency=>'monthly',p_term_status=>'draft',
 p_deposit_amount=>100,p_deposit_currency=>'USD',p_lease_status=>'draft',p_relationship_payload=>'{}',
 p_billing_rule=>jsonb_build_object('billingRecipientKind','individual','billingRecipientPersonId',tenant_id,
 'chargeManagementFeeWhenActive',true,'chargeThroughLeaseEnd',true,'collectionRoute','through_ips',
 'finalPeriodProratedAmount',NULL,'firstPeriodProratedAmount',NULL,'fullManagementFeeDuringProration',false,
 'leaseEndProrationRule','actual_days','leaseStartProrationRule','actual_days','managementFeeMode','percentage',
 'managementFeeValue',10,'midPeriodRentChangeRule','next_full_month','rentCalculationTimezone','Asia/Phnom_Penh',
 'shortMonthDueDayRule','last_calendar_day'),p_deposit_received=>false,p_deposit_received_amount=>NULL,
 p_deposit_received_on=>NULL,p_idempotency_key=>'receipt-date-lease')->>'leaseId')::uuid;
SELECT public.transition_lease_lifecycle(
 p_organization_id=>c.org,p_lease_id=>c.lease_id,p_expected_status=>'draft',
 p_expected_occupancy_id=>o.id,p_transition=>'activate',p_effective_date=>c.month,
 p_scheduled_move_out_date=>NULL,p_reason=>'Receipt regression activation',p_idempotency_key=>'receipt-date-activate')
FROM date_case c JOIN public.lease_occupancies o ON o.organization_id=c.org AND o.lease_id=c.lease_id
 WHERE o.archived_at IS NULL AND o.evidence_state='accepted';
UPDATE date_case c SET invoice_id=i.id FROM public.tenant_invoices i
 WHERE i.organization_id=c.org AND i.lease_id=c.lease_id AND i.billing_period_start=c.month;
UPDATE date_case c SET account_id=a.id FROM public.finance_accounts a
 WHERE a.organization_id=c.org AND a.system_role='operating_bank' AND a.archived_at IS NULL;
UPDATE date_case SET payment_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,120,month-5,account_id,'Original reference',NULL,'receipt-date-original');
SELECT public.allocate_owner_event(c.org,'tenant_rent_receipt',a.id,'receipt-date-assigned-'||a.id)
 FROM date_case c JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=c.org AND a.payment_id=c.payment_id;
SELECT public.flag_finance_entry_not_clear(org,'tenant_invoice_payment',payment_id,false,'Check reference evidence') FROM date_case;
UPDATE date_case SET original_source=public.get_tenant_commercial_document_publication_source(org,'receipt',payment_id);

-- Signed owner balance is separate from payment capacity. An invoice charge
-- must reduce the amount exactly once before and after assignment/settlement.
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month-1)->>'owner_balance'
 FROM date_case),'120.00','later charges are excluded from an earlier month');
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'owner_balance'
 FROM date_case),'108.00','includes a billed fee while its assignment is pending');
SELECT ok(NOT has_function_privilege('anon','public.record_owner_balance_target(uuid,uuid,uuid,date,text,text,text,text)','EXECUTE'),
 'anonymous callers cannot set balances');
SAVEPOINT signed_balance;
SELECT throws_ok($$SELECT public.record_owner_balance_target(org,property_id,owner_id,month,'120.00','-25.00',
 'Reviewed reconciliation','target-wrong-start') FROM date_case$$,'40001','owner_balance_target_stale',
 'outdated starting balance rolls back the attempted correction');
SELECT is((SELECT count(*) FROM public.owner_balance_adjustments a JOIN date_case c ON a.property_id=c.property_id),
 0::bigint,'stale edit left no adjustment');
SELECT is((SELECT public.record_owner_balance_target(org,property_id,owner_id,month,'108.00','-25.00',
 'Reviewed reconciliation','target-negative')->>'status' FROM date_case),'recorded','can pass through zero');
SELECT is((SELECT public.record_owner_balance_target(org,property_id,owner_id,month,'108.00','-25.00',
 'Reviewed reconciliation','target-negative')->>'status' FROM date_case),'replayed','the same request does not deduct twice');
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'owner_balance'
 FROM date_case),'-25.00','displays an exact negative, including the pending charge');
SELECT is((SELECT public.record_owner_balance_target(org,property_id,owner_id,month,'-25.00','0.00',
 'Owner balance confirmed','target-zero')->>'status' FROM date_case),'recorded','can correct a negative to zero');
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'owner_balance'
 FROM date_case),'0.00','zero is a valid balance');
ROLLBACK TO signed_balance;

SAVEPOINT pending_payment;
RESET ROLE;
SELECT app_private.apply_available_owner_cash(org,property_id,month,actor) FROM date_case;
SET LOCAL ROLE authenticated;
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'status' FROM date_case),
 'blocked','unassigned fee settlement still prevents a payout');
SELECT is((SELECT public.record_owner_balance_target(org,property_id,owner_id,month,'108.00','-12.34',
 'Checked month end balance','target-while-payment-pending')->>'status' FROM date_case),'recorded',
 'a payout hold does not prevent a balance correction');
SELECT is((SELECT jsonb_build_array(v->>'owner_balance',v->>'available_withdrawal',v->>'status')
 FROM date_case CROSS JOIN LATERAL public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month) v),
 '["-12.34",null,"blocked"]'::jsonb,'the negative balance is visible while payout capacity stays protected');
ROLLBACK TO pending_payment;

SAVEPOINT payout_case;
UPDATE date_case SET replacement_id=payment_id;
-- Two independent payouts reserve 40 of the 120. A later date may reach the
-- first payout but must never pass it. Neither payout may be reposted.
SELECT public.record_owner_distribution(org,property_id,owner_id,'USD',30,month-2,'First payout','date-payout-one') FROM date_case;
SELECT public.record_owner_distribution(org,property_id,owner_id,'USD',10,month-1,'Second payout','date-payout-two') FROM date_case;
SELECT throws_ok($$SELECT public.change_tenant_rent_receipt_date(org,invoice_id,replacement_id,month-5,month-1,'date-after-payout') FROM date_case$$,
 '23514','owner_money_already_paid_out','cannot leave the first payout unfunded');
RESET ROLE;
CREATE TEMP TABLE original_payouts AS SELECT w.* FROM public.property_withdrawals w JOIN date_case c ON w.property_id=c.property_id;
CREATE FUNCTION pg_temp.fail_carried_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'simulated funding failure'; END; $$;
CREATE TRIGGER fail_carried_reservation AFTER INSERT ON public.owner_cash_source_consumptions
 FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_carried_reservation();
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.change_tenant_rent_receipt_date(org,invoice_id,replacement_id,month-5,month-2,'date-same-as-payout') FROM date_case$$,
 'P0001','simulated funding failure','late failure rolls back reversal, replacement, reservations and claim');
RESET ROLE;
DROP TRIGGER fail_carried_reservation ON public.owner_cash_source_consumptions;
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p JOIN date_case c ON p.invoice_id=c.invoice_id),1::bigint,
 'no payment was added by either failed change');
SET LOCAL ROLE authenticated;
UPDATE date_case SET second_replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,replacement_id,month-5,month-2,'date-same-as-payout');
SELECT is((SELECT public.change_tenant_rent_receipt_date(org,invoice_id,replacement_id,month-5,month-2,'date-same-as-payout') FROM date_case),
 (SELECT second_replacement_id FROM date_case),'funded receipt retry returns the same replacement');
UPDATE date_case SET replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,second_replacement_id,month-2,month-5,'date-restore-payout');
RESET ROLE;
SELECT is((SELECT count(*) FROM (SELECT * FROM original_payouts EXCEPT SELECT * FROM public.property_withdrawals) changed),
 0::bigint,'both payouts stay exactly as posted');
SELECT is((SELECT count(*) FROM public.property_withdrawals w JOIN date_case c ON w.property_id=c.property_id),
 2::bigint,'no payout is duplicated');
SELECT is((SELECT array_agg(r.consumed_amount ORDER BY r.consumed_amount)
 FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.id=r.source_movement_id
 JOIN date_case c ON m.property_id=c.property_id AND m.organization_id=c.org
 WHERE NOT EXISTS (SELECT FROM public.owner_component_movements rev WHERE rev.reversal_of_movement_id=m.id)),
 ARRAY[10,30]::numeric[],'only the current source carries both live reservations after repeated corrections');
SELECT is((SELECT count(*) FROM app_private.financial_idempotency_requests r JOIN date_case c ON c.org=r.organization_id
 WHERE r.operation='change_tenant_rent_receipt_date' AND r.status='completed'
 AND r.result_ids->'fundingTransfers'->0->>'reserved'='40.00'),2::bigint,'both transfers remain auditable');
SELECT ok(NOT has_function_privilege('authenticated','app_private.carry_rent_date_reservations(uuid,uuid,uuid,date)','EXECUTE'),
 'a caller cannot copy reservations directly');
SET LOCAL ROLE authenticated;
SELECT throws_like($$SELECT public.reverse_tenant_invoice_payment(org,replacement_id,month-5,'Ordinary reversal','rent-date-fake:reverse:2026-01-01') FROM date_case$$,
 'dependent_owner_cash:%','an ordinary reversal cannot imitate the internal correction key');
SELECT throws_ok($$SELECT public.record_owner_distribution(org,property_id,owner_id,'USD',80.01,month-1,'Too much','date-payout-excess') FROM date_case$$,
 '23514','insufficient_authoritative_held_cash','the consumed 40 cannot be spent again');
SELECT public.reverse_property_withdrawal(c.org,w.id,w.withdrawal_date,'Remove first payout','date-payout-undo-one')
 FROM date_case c JOIN public.property_withdrawals w ON w.property_id=c.property_id AND w.idempotency_key='date-payout-one';
SELECT throws_like($$SELECT public.reverse_tenant_invoice_payment(org,replacement_id,month-5,'Still used','date-reverse-still-used') FROM date_case$$,
 'dependent_owner_cash:%','one remaining payout still protects the receipt');
SELECT public.reverse_property_withdrawal(c.org,w.id,w.withdrawal_date,'Remove second payout','date-payout-undo-two')
 FROM date_case c JOIN public.property_withdrawals w ON w.property_id=c.property_id AND w.idempotency_key='date-payout-two';
SELECT lives_ok($$SELECT public.reverse_tenant_invoice_payment(org,replacement_id,month-5,'Both released','reverse-after-release') FROM date_case$$,
 'after both releases the replacement can be reversed normally');
ROLLBACK TO payout_case;

SAVEPOINT fee_case;
RESET ROLE;
SELECT app_private.apply_available_owner_cash(org,property_id,month,actor) FROM date_case;
SELECT public.allocate_owner_event(c.org,'management_fee_occurrence',f.id,'date-fee-'||f.id)
 FROM date_case c JOIN public.management_fee_occurrences f ON f.tenant_invoice_id=c.invoice_id;
SELECT public.allocate_owner_event(c.org,'owner_invoice_payment',a.id,'date-fee-cash-'||a.id)
 FROM date_case c JOIN public.owner_charge_cash_allocations a ON a.organization_id=c.org AND a.property_id=c.property_id;
CREATE TEMP TABLE posted_fee AS SELECT a.* FROM public.owner_charge_cash_allocations a JOIN date_case c ON a.property_id=c.property_id;
SET LOCAL ROLE authenticated;
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'owner_balance'
 FROM date_case),'108.00','settling a fee never deducts it twice');
SELECT is((SELECT public.get_owner_available_withdrawal(org,property_id,owner_id,'USD',month)->>'pending_charge_count'
 FROM date_case),'0','assigned charge leaves the provisional total');
UPDATE date_case SET replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,payment_id,month-5,month,'date-cross-month-with-fee');
RESET ROLE;
SELECT is((SELECT jsonb_agg(to_jsonb(a)) FROM public.owner_charge_cash_allocations a JOIN date_case c ON a.property_id=c.property_id),
 (SELECT jsonb_agg(to_jsonb(f)) FROM posted_fee f),'moving into the fee month preserves the posted fee exactly');
SELECT is((SELECT sum(r.consumed_amount) FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.id=r.source_movement_id JOIN date_case c ON c.property_id=m.property_id
 WHERE m.event_date=c.month),12::numeric,'the same fee stays reserved against the new receipt');
ROLLBACK TO fee_case;

SAVEPOINT adjustment_case;
SELECT public.record_owner_balance_adjustment(org,property_id,owner_id,month-2,-60,'Reviewed balance reduction','receipt-adjustment') FROM date_case;
SELECT throws_ok($$SELECT public.change_tenant_rent_receipt_date(org,invoice_id,payment_id,month-5,month-1,'date-after-adjustment') FROM date_case$$,
 '23514','owner_money_already_paid_out','receipt cannot move past a reduction that spent its funds');
UPDATE date_case SET replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,payment_id,month-5,month-2,'date-with-adjustment');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m JOIN date_case c ON m.property_id=c.property_id
 WHERE m.component='ips_held_owner_cash'),60::numeric,'a funded adjustment survives the date change exactly once');
ROLLBACK TO adjustment_case;

SELECT throws_ok(format('SELECT public.change_tenant_rent_receipt_date(%L,%L,%L,%L,%L,%L)',org,invoice_id,payment_id,month-4,month,'receipt-date-stale'),
 '23514','tenant_rent_date_source_changed','rejects stale original date before changing money') FROM date_case;
SELECT is((SELECT count(*)::integer FROM public.tenant_invoice_payments p,date_case c WHERE p.organization_id=c.org AND p.invoice_id=c.invoice_id),1,
 'failed date check adds no payment');
SELECT throws_ok(format('SELECT public.change_tenant_rent_receipt_date(%L,%L,%L,%L,%L,%L)',org,invoice_id,payment_id,month-5,month-5,'receipt-date-same'),
 '22023','tenant_rent_date_inputs_invalid','rejects unchanged date') FROM date_case;

RESET ROLE;
CREATE FUNCTION pg_temp.receipt_roster_failure() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c date_case%ROWTYPE;
BEGIN
 SELECT * INTO c FROM date_case;
 BEGIN
  UPDATE public.property_owners SET started_on=c.month-40 WHERE organization_id=c.org AND property_id=c.property_id;
  PERFORM public.change_tenant_rent_receipt_date(c.org,c.invoice_id,c.payment_id,c.month-5,c.month,'receipt-date-roster');
  RAISE EXCEPTION 'Unexpected roster success';
 EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM;
 END;
END; $$;
CREATE FUNCTION pg_temp.receipt_intervening_failure(offset_days integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c date_case%ROWTYPE; owner_line uuid;
BEGIN
 SELECT * INTO c FROM date_case;
 BEGIN
  SELECT l.id INTO STRICT owner_line FROM public.owner_invoice_lines l JOIN public.management_fee_occurrences f
    ON f.organization_id=l.organization_id AND l.source_type='management_fee' AND l.source_id=f.id
    WHERE f.organization_id=c.org AND f.tenant_invoice_id=c.invoice_id;
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
    VALUES(c.org,c.property_id,owner_line,c.month+offset_days,1,c.actor);
  PERFORM public.change_tenant_rent_receipt_date(c.org,c.invoice_id,c.payment_id,c.month-5,c.month,'receipt-date-intervening');
  RAISE EXCEPTION 'allowed' USING ERRCODE='PT001';
 EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM;
 END;
END; $$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.receipt_intervening_failure(-1),'PT001:allowed',
 'a deduction before the corrected date waits for the money instead of blocking');
SELECT is(pg_temp.receipt_intervening_failure(0),'PT001:allowed',
 'deduction on corrected date does not block moving receipt');
SELECT is(pg_temp.receipt_intervening_failure(-6),'PT001:allowed',
 'earlier legacy deduction before original date does not block moving receipt');
SELECT is(pg_temp.receipt_roster_failure(),'23514:tenant_rent_date_owner_roster_changed',
 'changed owner snapshot rejects and rolls back the entire correction');
SELECT is((SELECT count(*)::integer FROM public.tenant_invoice_payments p,date_case c WHERE p.organization_id=c.org AND p.invoice_id=c.invoice_id),1,
 'roster failure is atomic');
SELECT public.set_financial_month_lock(org,month,true,'Receipt correction target month lock') FROM date_case;
SELECT throws_ok(format('SELECT public.change_tenant_rent_receipt_date(%L,%L,%L,%L,%L,%L)',org,invoice_id,payment_id,month-5,month,'receipt-date-locked'),
 '55000','Financial month is locked','locked target month prevents date correction') FROM date_case;
SELECT is((SELECT count(*)::integer FROM public.tenant_invoice_payments p,date_case c WHERE p.organization_id=c.org AND p.invoice_id=c.invoice_id),1,
 'locked target leaves original payment intact');
SELECT public.set_financial_month_lock(org,month,false,'Release receipt correction test lock') FROM date_case;
SELECT set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
SELECT throws_ok(format('SELECT public.change_tenant_rent_receipt_date(%L,%L,%L,%L,%L,%L)',org,invoice_id,payment_id,month-5,month,'receipt-date-forbidden'),
 '42501',NULL,'unrelated actor cannot correct payment dates') FROM date_case;
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM date_case),true);
SELECT is((SELECT count(*)::integer FROM public.owner_charge_cash_allocations a,date_case c WHERE a.organization_id=c.org AND a.property_id=c.property_id),0,
 'fixture has no prior fee deduction');
SELECT is((SELECT sum(f.amount) FROM public.management_fee_occurrences f,date_case c WHERE f.organization_id=c.org AND f.tenant_invoice_id=c.invoice_id),12::numeric,
 'fixture has an outstanding current month management fee');
SELECT is((SELECT sum(e.balance_effect) FROM public.property_account_entries e JOIN date_case c
 ON e.organization_id=c.org AND e.property_id=c.property_id
 WHERE e.event_date<c.month AND e.source_type='tenant_invoice_payment'),120::numeric,
 'advance rent is in the previous closing balance before any correction');

UPDATE date_case SET replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,payment_id,month-5,month,'receipt-date-change');
SELECT is(public.change_tenant_rent_receipt_date(org,invoice_id,payment_id,month-5,month,'receipt-date-change'),replacement_id,
 'retry returns the same replacement without another reversal') FROM date_case;
SELECT throws_ok(format('SELECT public.change_tenant_rent_receipt_date(%L,%L,%L,%L,%L,%L)',org,invoice_id,payment_id,month-5,month-2,'receipt-date-change'),
 '22023','Conflicting financial idempotency request','retry payload cannot change') FROM date_case;
SELECT is((SELECT count(*)::integer FROM public.tenant_invoice_payments p,date_case c WHERE p.organization_id=c.org AND p.invoice_id=c.invoice_id),3,
 'one original, one reversal, one replacement');
SELECT is((SELECT p.received_date FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.payment_id),
 (SELECT month-5 FROM date_case),'original receipt date is immutable');
SELECT is((SELECT p.received_date FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.replacement_id),
 (SELECT month FROM date_case),'replacement uses corrected date');
SELECT is((SELECT sum(a.signed_amount) FROM public.tenant_invoice_payment_allocations a,date_case c WHERE a.organization_id=c.org AND a.invoice_id=c.invoice_id),
 120::numeric,'invoice settled amount does not change');
SELECT is((SELECT p.reference FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.replacement_id),
 'Original reference','reference remains exact');
SELECT is((SELECT p.reconciliation_source_id FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.replacement_id),
 (SELECT p.reconciliation_source_id FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.payment_id),'same receiving account source');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,date_case c WHERE m.organization_id=c.org AND m.property_id=c.property_id
 AND m.component='ips_held_owner_cash'),120::numeric,'owner total is unchanged');
SELECT is((SELECT sum(e.balance_effect) FROM public.property_account_entries e JOIN date_case c
 ON e.organization_id=c.org AND e.property_id=c.property_id
 WHERE e.event_date<c.month AND e.source_type='tenant_invoice_payment'),0::numeric,
 'after correction, the old month no longer includes this receipt in its closing balance');
SELECT is((SELECT sum(e.balance_effect) FROM public.property_account_entries e JOIN date_case c
 ON e.organization_id=c.org AND e.property_id=c.property_id
 WHERE e.event_date=c.month AND e.source_type='tenant_invoice_payment'),120::numeric,
 'the corrected day includes this receipt once');
SELECT is((SELECT sum(e.signed_amount) FROM date_case c CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 c.org,c.property_id,'USD',c.month,(c.month+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_income'),120::numeric,
 'P&L still recognizes one rental month of income');
SELECT is((SELECT count(*)::integer FROM public.owner_component_movements m,date_case c WHERE m.organization_id=c.org AND m.property_id=c.property_id
 AND m.component='ips_held_owner_cash' AND m.event_date=c.month AND m.signed_amount=120),1,'owner rent follows corrected receipt date');
SELECT is((SELECT count(*)::integer FROM public.finance_entry_flags f,date_case c WHERE f.organization_id=c.org AND f.source_id=c.replacement_id
 AND f.status='open' AND f.note='Check reference evidence'),1,'open question moves to replacement');
SELECT is((SELECT status FROM public.finance_entry_flags f,date_case c WHERE f.organization_id=c.org AND f.source_id=c.payment_id),
 'cleared','old flag remains as cleared history');

SELECT is((SELECT count(*)::integer FROM public.owner_charge_cash_allocations a,date_case c WHERE a.organization_id=c.org AND a.property_id=c.property_id),0,
 'date-only correction never auto-deducts outstanding fee');
SELECT is((SELECT jsonb_build_array(v#>>'{invoice,total_amount}',v#>>'{payment,amount_previously_paid}',v#>>'{payment,remaining_balance}')
 FROM date_case CROSS JOIN LATERAL public.get_tenant_commercial_document_publication_source(org,'receipt',replacement_id) v),
 '["120.00","0.00","0.00"]'::jsonb,'a payment moved to a later day gets its receipt');
UPDATE date_case SET second_replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,replacement_id,month,month-5,'receipt-date-change-back');
SELECT is((SELECT jsonb_build_array(v#>>'{invoice,total_amount}',v#>>'{payment,amount_previously_paid}',v#>>'{payment,remaining_balance}')
 FROM date_case CROSS JOIN LATERAL public.get_tenant_commercial_document_publication_source(org,'receipt',second_replacement_id) v),
 '["120.00","0.00","0.00"]'::jsonb,'a payment moved back to an earlier day gets its receipt');
SELECT is((SELECT jsonb_build_array(v#>>'{invoice,total_amount}',v#>>'{payment,amount_previously_paid}',v#>>'{payment,remaining_balance}')
 FROM date_case CROSS JOIN LATERAL public.get_tenant_commercial_document_publication_source(org,'receipt',replacement_id) v),
 '["120.00","0.00","0.00"]'::jsonb,'the later change does not alter the first corrected receipt');
SELECT is((SELECT received_date FROM public.tenant_invoice_payments p,date_case c WHERE p.id=c.second_replacement_id),
 (SELECT month-5 FROM date_case),'second date edit can move the corrected receipt back');
SELECT is((SELECT sum(a.signed_amount) FROM public.tenant_invoice_payment_allocations a,date_case c WHERE a.organization_id=c.org AND a.invoice_id=c.invoice_id),120::numeric,
 'second date edit preserves settled amount');
UPDATE date_case SET replacement_id=second_replacement_id;
-- Unassigned payment takes the same atomic reverse-and-repost path but keeps
-- the replacement unassigned. All temporary owner movements net to zero.
SELECT public.reverse_tenant_invoice_payment(org,replacement_id,month-5,'Remove assigned fixture payment','receipt-date-cleanup') FROM date_case;
UPDATE date_case SET extra_payment_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,120,month-5,account_id,'Unassigned receipt',NULL,'receipt-date-unassigned');
UPDATE date_case SET second_replacement_id=public.change_tenant_rent_receipt_date(org,invoice_id,extra_payment_id,month-5,month-2,'receipt-date-unassigned-fix');
SELECT is((SELECT count(*)::integer FROM public.owner_event_allocation_sets s JOIN public.tenant_invoice_payment_allocations a
 ON a.organization_id=s.organization_id AND a.id=s.source_line_id CROSS JOIN date_case c
 WHERE a.organization_id=c.org AND a.payment_id=c.second_replacement_id AND s.source_type='tenant_rent_receipt'),0,
 'previously unassigned rent stays unassigned');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,date_case c WHERE m.organization_id=c.org AND m.property_id=c.property_id
 AND m.component='ips_held_owner_cash'),0::numeric,'temporary owner assignment and reversal cancel exactly');
SELECT ok(NOT has_function_privilege('anon','public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text)','EXECUTE'),
 'anonymous callers cannot invoke correction');
RESET ROLE;
CREATE FUNCTION pg_temp.receipt_generation_failure() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c date_case%ROWTYPE;
BEGIN
 SELECT * INTO c FROM date_case;
 BEGIN
  INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
    VALUES(c.org,1,'frozen',c.month-365) ON CONFLICT(organization_id) DO NOTHING;
  UPDATE app_private.financial_write_controls SET status='open' WHERE organization_id=c.org;
  PERFORM set_config('request.headers','{}',true);
  PERFORM public.change_tenant_rent_receipt_date(c.org,c.invoice_id,c.payment_id,c.month-5,c.month,'receipt-date-change');
  RAISE EXCEPTION 'Unexpected stale generation success';
 EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM;
 END;
END; $$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.receipt_generation_failure(),'22023:financial_generation_required',
 'even a completed retry requires the active financial generation');
SELECT * FROM finish();
ROLLBACK;
