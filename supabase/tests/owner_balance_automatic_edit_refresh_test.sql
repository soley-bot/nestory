BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
SELECT lives_ok($$SELECT app_private.assert_financial_reset_checkpoint_coverage()$$,
 'the private refresh queue has the same financial checkpoint protection as other organization tables');

-- One genuine issued bill. All data, including the
-- deliberately failing triggers below, is rolled back at the end of the test.
CREATE TEMP TABLE payment_case (
  route text PRIMARY KEY, org uuid DEFAULT 'abcc0042-bd04-4a45-9cb8-00687af66e73',
  actor uuid DEFAULT gen_random_uuid(), branch uuid DEFAULT gen_random_uuid(),
  owner_id uuid, tenant_id uuid, property_id uuid, lease_id uuid, invoice_id uuid,
  account_id uuid, month_start date, payment_id uuid, replacement_id uuid
);
INSERT INTO payment_case(route) VALUES ('through_ips');
GRANT SELECT, UPDATE ON payment_case TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data)
 SELECT actor,'authenticated','authenticated',actor||'@auto-refresh-payment.test','{}' FROM payment_case;
INSERT INTO public.organizations(id,name,slug)
 SELECT org,'Auto refresh payment regression',org::text FROM payment_case ON CONFLICT(id) DO NOTHING;
INSERT INTO public.organization_authorization_states(organization_id,ordinary_access_enabled,transition_manifest_required)
 SELECT org,true,false FROM payment_case
 ON CONFLICT(organization_id) DO UPDATE SET ordinary_access_enabled=true,transition_manifest_required=false;
INSERT INTO public.organization_branches(id,organization_id,name,code)
 SELECT branch,org,'Auto refresh payment branch','ATOM' FROM payment_case;
INSERT INTO public.organization_members(organization_id,user_id,role)
 SELECT org,actor,'super_admin' FROM payment_case;
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM payment_case),true);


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
 p_idempotency_key=>'auto-refresh-property-'||route,p_owner_person_id=>owner_id,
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
 p_deposit_received_on=>NULL,p_idempotency_key=>'auto-refresh-lease-'||route)->>'leaseId')::uuid;
SELECT public.transition_lease_lifecycle(
 p_organization_id=>c.org,p_lease_id=>c.lease_id,p_expected_status=>'draft',
 p_expected_occupancy_id=>o.id,p_transition=>'activate',p_effective_date=>c.month_start,
 p_scheduled_move_out_date=>NULL,p_reason=>'Payment regression activation',p_idempotency_key=>'auto-refresh-activate-'||c.route)
FROM payment_case c JOIN public.lease_occupancies o ON o.organization_id=c.org AND o.lease_id=c.lease_id
 WHERE o.archived_at IS NULL AND o.evidence_state='accepted';
UPDATE payment_case c SET invoice_id=i.id FROM public.tenant_invoices i
 WHERE i.organization_id=c.org AND i.lease_id=c.lease_id AND i.billing_period_start=c.month_start;
UPDATE payment_case c SET account_id=a.id FROM public.finance_accounts a
 WHERE a.organization_id=c.org AND a.system_role='operating_bank' AND a.archived_at IS NULL;
UPDATE payment_case SET payment_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,120,month_start,account_id,'Original reference',NULL,'auto-refresh-ips-original') WHERE route='through_ips';
SELECT public.allocate_owner_event(c.org,'tenant_rent_receipt',a.id,'auto-refresh-original-'||a.id)
 FROM payment_case c JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=c.org AND a.payment_id=c.payment_id;

RESET ROLE;
-- Four independently reviewed zero openings establish real period authority.
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data)
VALUES('abcc0042-0000-4000-8000-000000000011','authenticated','authenticated','refresh-review@test.invalid','{}');
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,'abcc0042-0000-4000-8000-000000000011','super_admin' FROM payment_case;
SET LOCAL ROLE authenticated;
SELECT public.submit_owner_opening_balance(org,property_id,owner_id,'USD',(month_start-interval '1 month')::date,
 c::public.owner_balance_component,0,'Known zero test opening','Reviewed opening',NULL,repeat('a',64),NULL,'refresh-opening-'||c)
FROM payment_case CROSS JOIN unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub','abcc0042-0000-4000-8000-000000000011',true);
SELECT public.review_owner_opening_balance(organization_id,id,'approve','Verified opening','refresh-review-'||component::text)
FROM public.owner_opening_balance_requests WHERE organization_id=(SELECT org FROM payment_case);
SELECT set_config('request.jwt.claim.sub',(SELECT actor::text FROM payment_case),true);
SELECT public.generate_owner_balance_period(org,property_id,owner_id,'USD',(month_start-interval '1 month')::date,'refresh-baseline-prior') FROM payment_case;
SELECT public.generate_owner_balance_period(org,property_id,owner_id,'USD',month_start,'refresh-baseline-current') FROM payment_case;
SELECT public.generate_owner_balance_period(org,property_id,owner_id,'USD',(month_start+interval '1 month')::date,'refresh-baseline-next') FROM payment_case;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
RESET ROLE;
CREATE FUNCTION pg_temp.balance_value(month_offset integer,which_component text,which_value text DEFAULT 'closing_amount')
RETURNS numeric LANGUAGE sql AS $$
 SELECT (to_jsonb(c)->>which_value)::numeric
 FROM public.owner_balance_period_components c JOIN public.owner_balance_periods p ON p.id=c.owner_balance_period_id
 JOIN payment_case s ON s.org=p.organization_id AND s.property_id=p.property_id
 WHERE p.month_start=(s.month_start+make_interval(months=>month_offset))::date
 AND c.component::text=which_component;
$$;
CREATE FUNCTION pg_temp.period_snapshot() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('components',
 (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.component) FROM public.owner_balance_period_components c WHERE c.owner_balance_period_id=p.id)) ORDER BY p.month_start)
 FROM public.owner_balance_periods p WHERE p.organization_id=(SELECT org FROM payment_case);
$$;
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),120::numeric,'baseline draft includes actual payment');
SELECT is(pg_temp.balance_value(1,'ips_held_owner_cash','opening_amount'),120::numeric,'next open month starts with original payment');
CREATE TEMP TABLE before_failed_edit AS SELECT pg_temp.period_snapshot() periods,
 (SELECT count(*) FROM public.tenant_invoice_payments WHERE organization_id=(SELECT org FROM payment_case)) payments;
-- Reject the replacement after the original reversal was attempted.
CREATE FUNCTION pg_temp.reject_refresh_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.reversal_of_id IS NULL AND current_setting('test.reject_refresh_payment',true)='yes' THEN
 RAISE EXCEPTION 'replacement rejected' USING ERRCODE='PFT01'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER reject_refresh_payment BEFORE INSERT ON public.tenant_invoice_payments
 FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_refresh_payment();
SET LOCAL ROLE authenticated;
SELECT set_config('test.reject_refresh_payment','yes',true);
SELECT throws_ok($$SELECT public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,'Original reference',
 month_start,95,'Corrected reference','refresh-failed-payment') FROM payment_case$$,
 'PFT01','replacement rejected','a failed replacement rejects the whole save');
SELECT set_config('test.reject_refresh_payment','no',true);
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
RESET ROLE;
SELECT is(pg_temp.period_snapshot(),(SELECT periods FROM before_failed_edit),'failed save preserves all original drafts exactly');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments WHERE organization_id=(SELECT org FROM payment_case)),
 (SELECT payments FROM before_failed_edit),'failed save leaves no reversal or replacement');
SET LOCAL ROLE authenticated;
UPDATE payment_case SET replacement_id=public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,'Original reference',
 month_start,95,'Corrected reference','refresh-payment');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),95::numeric,'saving the payment immediately recalculates the existing draft');
SELECT is(pg_temp.balance_value(1,'ips_held_owner_cash','opening_amount'),95::numeric,'payment edit carries into next open month automatically');
SELECT is((SELECT sum(CASE WHEN reversal_of_id IS NULL THEN amount ELSE -amount END) FROM public.tenant_invoice_payments WHERE organization_id=(SELECT org FROM payment_case)),95::numeric,'payment source nets to corrected amount once');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments WHERE organization_id=(SELECT org FROM payment_case)),3::bigint,'refresh adds no payment beyond original reversal and replacement');
-- Exact retry must reuse the saved replacement and leave both months untouched.
CREATE TEMP TABLE before_payment_retry AS SELECT pg_temp.period_snapshot() periods;
SELECT is(public.correct_rent_payment(org,route,invoice_id,payment_id,month_start,120,'Original reference',
 month_start,95,'Corrected reference','refresh-payment'),replacement_id,'identical payment retry returns the original replacement') FROM payment_case;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.period_snapshot(),(SELECT periods FROM before_payment_retry),'identical payment retry preserves all recalculated drafts');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments WHERE organization_id=(SELECT org FROM payment_case)),3::bigint,
 'identical payment retry cannot add a second reversal or receipt');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_income'),120::numeric,'owner P&L retains billed rent when actual payment changes');
-- Correct only the billed fee: tenant rent and collected cash must be preserved.
SELECT public.correct_historical_rent(s.org,b.id,120,extract(day FROM b.due_date)::integer,'Verified management fee',
 public.preview_historical_rent_correction(s.org,b.id,120,extract(day FROM b.due_date)::integer,15)->>'previewHash','refresh-fee',15)
FROM payment_case s JOIN public.tenant_invoice_balances b ON b.id=s.invoice_id;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'owner_due_to_ips'),15::numeric,'fee correction automatically updates draft owner debt');
SELECT is(pg_temp.balance_value(1,'owner_due_to_ips','opening_amount'),15::numeric,'corrected management fee carries forward once');
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),95::numeric,'changing billed management fee does not invent a cash payment');
SELECT is((SELECT sum(amount) FROM public.management_fee_occurrences WHERE organization_id=(SELECT org FROM payment_case)),15::numeric,'management fee sources net to one corrected fee');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_expense'),15::numeric,'owner P&L matches corrected management fee');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_expense'),15::numeric,'rental-month P&L matches corrected management fee');
-- Post and then edit an actual grouped owner expense using the staff commands.
CREATE TEMP TABLE refresh_expense AS SELECT s.org,s.property_id,s.account_id,s.month_start,
 a.id category,NULL::uuid expense_id,NULL::jsonb result
FROM payment_case s JOIN public.finance_accounts a ON a.organization_id=s.org
JOIN public.finance_account_category_links l ON l.account_id=a.id AND l.organization_id=a.organization_id
JOIN public.finance_categories c ON c.id=l.category_id AND c.organization_id=l.organization_id
WHERE a.account_class='expense' AND a.archived_at IS NULL AND c.namespace='owner_expense'
 AND c.archived_at IS NULL AND a.property_id IS NULL LIMIT 1;
CREATE FUNCTION pg_temp.expense_lines(amount numeric,held numeric DEFAULT 0) RETURNS jsonb LANGUAGE sql AS $$
SELECT jsonb_build_array(jsonb_build_object('property_id',property_id,'category_account_id',category,
 'description','Reviewed repair','amount',amount::text,'internal_markup_amount','0.00','owner_cash_amount',held::text)) FROM refresh_expense;
$$;
UPDATE refresh_expense SET expense_id=(public.post_expense_transaction(org,NULL,'Repair vendor',month_start,'USD',account_id,
 NULL,NULL,'owner',pg_temp.expense_lines(10),'refresh-expense-original')->>'transaction_id')::uuid;
-- Flush the deferred source work before the allocations it enqueues, as at COMMIT.
SET CONSTRAINTS public.assign_saved_owner_cost_for_draft IMMEDIATE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT ok(NOT EXISTS (SELECT FROM public.owner_event_allocation_sets
 WHERE organization_id=(SELECT org FROM payment_case) AND source_type='owner_paid_cost'),
 'first approval stays unassigned so a simultaneous close cannot accept an unreviewed expense');
-- Assign just the first approved bill as staff would when preparing it.
SELECT public.allocate_owner_event(x.org,'owner_paid_cost',s.approved_responsibility_id,'refresh-assign-original')
FROM refresh_expense x JOIN public.expense_transaction_lines l ON l.transaction_id=x.expense_id
JOIN public.expense_submissions s ON s.id=l.submission_id AND s.organization_id=x.org;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'owner_due_to_ips'),25::numeric,'approved and assigned repair is in the original draft');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_expense'),25::numeric,'owner P&L includes the original ten dollar repair once');
UPDATE refresh_expense SET result=public.replace_expense_transaction(org,expense_id,'approved','Verified repair amount',month_start,
 NULL,'Repair vendor',month_start,'USD',account_id,NULL,NULL,'owner',pg_temp.expense_lines(7),'refresh-expense-edit');
-- Flush the deferred source work before the allocations it enqueues, as at COMMIT.
SET CONSTRAINTS public.assign_saved_owner_cost_for_draft IMMEDIATE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'owner_due_to_ips'),22::numeric,'expense edit replaces ten dollars with seven in the draft');
SELECT is(pg_temp.balance_value(1,'owner_due_to_ips','opening_amount'),22::numeric,'expense edit updates the next open month opening');
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),95::numeric,'expense recalculation preserves owner held cash');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_expense'),22::numeric,'owner P&L negates the original repair and includes only corrected seven dollars plus fee');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_expense'),22::numeric,'rental-month P&L negates the original repair and matches draft owner debt');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_income'),120::numeric,'owner P&L rent is unchanged by fee and expense corrections');
SELECT is((SELECT status FROM public.expense_transactions WHERE id=(SELECT expense_id FROM refresh_expense)),'reversed','expense correction retains original reversed evidence');
SELECT is((SELECT count(*) FROM public.owner_balance_periods WHERE organization_id=(SELECT org FROM payment_case)),3::bigint,'edits update existing drafts without duplicate periods');
SELECT is((SELECT count(*) FROM public.owner_balance_period_components WHERE organization_id=(SELECT org FROM payment_case)),12::bigint,'each month retains exactly four components');
SELECT ok((SELECT bool_and(status='ready') FROM public.owner_balance_periods WHERE organization_id=(SELECT org FROM payment_case)),'all three drafts are ready after completed saves');
-- Backdate a corrected payment across a month boundary. The first inserted
-- allocation is the reversal in the later month. The earliest one must win.
UPDATE payment_case SET replacement_id=public.correct_rent_payment(org,route,invoice_id,replacement_id,
 month_start,95,'Corrected reference',month_start-2,95,'Earlier receipt','refresh-backdated');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(-1,'ips_held_owner_cash'),95::numeric,'previous month contains backdated payment');
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash','opening_amount'),95::numeric,'backdated payment rolls forward once');
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash','movement_amount'),0::numeric,'old month no longer contains the receipt');
SELECT is(pg_temp.balance_value(1,'ips_held_owner_cash'),95::numeric,'later closing has no duplicate payment');

-- A second cost really uses held owner cash. Editing it reverses just that
-- deduction, keeps the first repair and carries only the net amount forward.
UPDATE refresh_expense SET expense_id=(public.post_expense_transaction(org,NULL,'Second vendor',month_start,'USD',
 account_id,NULL,NULL,'owner',pg_temp.expense_lines(9,9),'refresh-held-original')->>'transaction_id')::uuid;
SET CONSTRAINTS public.assign_saved_owner_cost_for_draft IMMEDIATE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT public.allocate_owner_event(x.org,'owner_paid_cost',s.approved_responsibility_id,'refresh-assign-held')
FROM refresh_expense x JOIN public.expense_transaction_lines l ON l.transaction_id=x.expense_id
JOIN public.expense_submissions s ON s.id=l.submission_id AND s.organization_id=x.org;
SELECT public.allocate_owner_event(x.org,'owner_invoice_payment',a.id,'refresh-assign-held-payment')
FROM refresh_expense x JOIN public.expense_transaction_lines l ON l.transaction_id=x.expense_id
JOIN public.expense_submissions s ON s.id=l.submission_id AND s.organization_id=x.org
JOIN public.ips_expense_responsibilities r ON r.id=s.approved_responsibility_id
JOIN public.owner_charge_cash_allocations a ON a.owner_invoice_line_id=r.owner_invoice_line_id;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),86::numeric,'held expense deducts nine once');
UPDATE refresh_expense SET result=public.replace_expense_transaction(org,expense_id,'approved','Verified second repair',month_start,
 NULL,'Second vendor',month_start,'USD',account_id,NULL,NULL,'owner',pg_temp.expense_lines(6,6),'refresh-held-edit');
SET CONSTRAINTS public.assign_saved_owner_cost_for_draft IMMEDIATE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),89::numeric,'held correction returns three exactly once');
SELECT is(pg_temp.balance_value(1,'ips_held_owner_cash','opening_amount'),89::numeric,'next statement opens at corrected cash');
SELECT is(pg_temp.balance_value(0,'owner_due_to_ips'),22::numeric,'held expense cannot also increase amount owed to IPS');
SELECT is((SELECT sum(amount) FROM public.owner_charge_cash_allocations WHERE organization_id=(SELECT org FROM payment_case)),
 6::numeric,'original deduction plus its reversal and replacement nets to six');
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations WHERE organization_id=(SELECT org FROM payment_case)),
 3::bigint,'one original deduction, one reversal and one replacement');
SELECT is((SELECT sum(e.signed_amount) FROM payment_case s CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 s.org,s.property_id,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_expense'),28::numeric,'P&L shows fee and both corrected repairs exactly once');
RESET ROLE;
SELECT is((SELECT count(*) FROM app_private.owner_draft_refresh_requests),0::bigint,'refresh requests consumed before commit');
SELECT ok(NOT has_table_privilege('authenticated','app_private.owner_draft_refresh_requests','INSERT'),
 'staff cannot directly enqueue automatic recalculation');

-- The correction guard must still reject an edit touching an immutable month.
SELECT set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
UPDATE public.owner_balance_periods p SET status='closed',closed_revision_id=gen_random_uuid()
FROM payment_case c WHERE p.organization_id=c.org AND p.month_start<c.month_start;
CREATE TEMP TABLE frozen_month AS SELECT pg_temp.period_snapshot() snapshot;
GRANT SELECT ON frozen_month TO authenticated;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_rent_payment(org,route,invoice_id,replacement_id,month_start-2,
 95,'Earlier receipt',month_start-2,94,'Closed receipt','refresh-closed-edit') FROM payment_case$$,
 '23514','tenant_rent_date_owner_period_closed','closed payment month still rejects an edit');
SELECT is(pg_temp.period_snapshot(),(SELECT snapshot FROM frozen_month),'failed closed-month edit preserves every draft');

-- An unrelated receipt awaiting assignment cannot be silently swept into an
-- expense correction. Keep the previous snapshot available for review.
UPDATE payment_case SET payment_id=public.record_tenant_invoice_payment_with_account(
 org,invoice_id,1,month_start,account_id,'Pending review',NULL,'refresh-unassigned-rent');
UPDATE refresh_expense SET expense_id=(public.post_expense_transaction(org,NULL,'Pending example',month_start,'USD',
 account_id,NULL,NULL,'owner',pg_temp.expense_lines(2),'refresh-while-pending')->>'transaction_id')::uuid;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
UPDATE refresh_expense SET result=public.replace_expense_transaction(org,expense_id,'approved','Verified third repair',month_start,
 NULL,'Pending example',month_start,'USD',account_id,NULL,NULL,'owner',pg_temp.expense_lines(1),'refresh-while-pending-edit');
SET CONSTRAINTS public.assign_saved_owner_cost_for_draft IMMEDIATE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT ok(NOT EXISTS (SELECT FROM payment_case s JOIN public.tenant_invoice_payment_allocations a
 ON a.payment_id=s.payment_id JOIN public.owner_event_allocation_sets b
 ON b.organization_id=s.org AND b.source_type='tenant_rent_receipt' AND b.source_line_id=a.id),
 'expense recalculation does not assign another receipt');
SELECT is((SELECT count(*) FROM public.owner_balance_periods p JOIN payment_case s ON s.org=p.organization_id
 WHERE p.status='stale'),2::bigint,'unrelated pending receipt keeps both dependent drafts marked stale');
SELECT is(pg_temp.balance_value(0,'ips_held_owner_cash'),89::numeric,'pending review keeps last calculated snapshot intact');
SELECT is((SELECT to_jsonb(p) FROM public.owner_balance_periods p JOIN payment_case s ON s.org=p.organization_id
 WHERE p.month_start<s.month_start),(SELECT (snapshot->0)-'components' FROM frozen_month),'closed predecessor remains untouched');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
