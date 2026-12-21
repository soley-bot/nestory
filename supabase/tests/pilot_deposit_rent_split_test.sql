BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Fully synthetic identities. The predicate override below lasts only for
-- this rolled-back test and does not broaden the production allowlist.
CREATE TEMP TABLE split_scope AS SELECT
 '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid org,
 gen_random_uuid() admin,gen_random_uuid() reviewer,gen_random_uuid() property,
 gen_random_uuid() unit,gen_random_uuid() owner,gen_random_uuid() tenant,
 gen_random_uuid() lease,gen_random_uuid() deposit,gen_random_uuid() flag,
 NULL::uuid old_receipt,NULL::uuid received,NULL::uuid retained,
 NULL::uuid applied,NULL::uuid invoice,NULL::jsonb preview,NULL::jsonb fee_preview,
 NULL::jsonb fee_result,NULL::jsonb original_receipt,NULL::jsonb original_lease,
 NULL::jsonb original_rent;
GRANT ALL ON split_scope TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT actor,'authenticated','authenticated',actor||'@test.invalid','{}','{}'
FROM split_scope CROSS JOIN LATERAL unnest(ARRAY[admin,reviewer]) actor;
INSERT INTO public.organizations(id,name,slug)
SELECT org,'Synthetic deposit split','synthetic-deposit-split' FROM split_scope ON CONFLICT(id) DO NOTHING;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,admin,'super_admin' FROM split_scope UNION ALL SELECT org,reviewer,'super_admin' FROM split_scope;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Synthetic deposit rent split','TEST-SPLIT','apartment' FROM split_scope;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit,org,property,'Synthetic unit' FROM split_scope;
INSERT INTO public.people(id,organization_id,display_name)
SELECT owner,org,'Synthetic owner' FROM split_scope UNION ALL SELECT tenant,org,'Synthetic tenant' FROM split_scope;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT org,owner,'owner','active' FROM split_scope UNION ALL SELECT org,tenant,'tenant','active' FROM split_scope;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,started_on,is_primary)
SELECT org,property,owner,100,'2026-01-01',true FROM split_scope;
INSERT INTO public.rent_policy_versions(organization_id,version_number,effective_from,supported_frequencies,
 rent_calculation_timezone,due_day_source,policy_default_due_day,short_month_due_day_rule,lease_start_proration_rule,
 lease_end_proration_rule,notice_period_charging_rule,mid_period_rent_change_rule,concessions_support_state,
 rent_free_support_state,waivers_support_state,lifecycle,created_by,updated_by,approved_at,approved_by)
SELECT s.org,(SELECT coalesce(max(p.version_number),0)+1 FROM public.rent_policy_versions p WHERE p.organization_id=s.org),
 '2026-01-01',ARRAY['monthly']::text[],'Asia/Bangkok','policy_default',7,'last_calendar_day','actual_days',
 'actual_days','through_lease_end','prorate_actual_days','unsupported','unsupported','unsupported','approved',
 admin,admin,now(),admin FROM split_scope s
ON CONFLICT(organization_id,effective_from) WHERE lifecycle='approved' DO NOTHING;

-- Reproduce imported historical parents. All actual commands run triggers.
SET LOCAL session_replication_role=replica;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,deposit_amount,deposit_currency)
SELECT lease,org,property,unit,tenant,'ended',1000,'USD' FROM split_scope;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
 rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,2,'2026-07-01','2026-10-10',1000,'USD',7,'monthly','terminated',
 'authoritative',now(),admin,admin,admin FROM split_scope;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,
 collection_route,management_fee_mode,management_fee_value,charge_management_fee_when_active,
 full_management_fee_during_proration,billing_recipient_kind,billing_recipient_person_id,
 rent_calculation_timezone,short_month_due_day_rule,lease_start_proration_rule,lease_end_proration_rule,
 mid_period_rent_change_rule,charge_through_lease_end,rule_source,confirmed_at,confirmed_by,created_by,updated_by)
SELECT org,lease,property,'2026-07-01','2027-06-30','through_ips','percentage',10,true,false,
 'individual',tenant,'Asia/Bangkok','last_calendar_day','actual_days','actual_days','next_full_month',
 true,'lease_default_v1',now(),admin,admin,admin FROM split_scope;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,deposit_type,amount,currency,status)
SELECT deposit,org,lease,'security',1000,'USD','forfeited' FROM split_scope;
INSERT INTO public.owner_opening_balance_requests(
 organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,request_kind,proposed_amount,status,reason,source_reference,
 evidence_sha256,payload_hash,submitted_by,reviewed_at,reviewed_by,review_reason)
SELECT s.org,s.property,r.owner_person_id,r.property_owner_id,r.ownership_percent,r.ownership_roster_hash,
 'USD','2026-10-01',c.component,'initial',0,'approved','Synthetic zero opening','Split fixture',
 repeat('1',64),repeat('2',64),s.admin,now(),s.reviewer,'Synthetic approval'
FROM split_scope s CROSS JOIN LATERAL app_private.validate_owner_roster_on_date(s.org,s.property,'2026-10-01') r
CROSS JOIN unnest(enum_range(NULL::public.owner_balance_component)) c(component);
INSERT INTO public.owner_opening_balance_entries(
 request_id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,entry_kind,signed_amount,created_by)
SELECT id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,'opening',0,reviewed_by
FROM public.owner_opening_balance_requests WHERE property_id=(SELECT property FROM split_scope);
SET LOCAL session_replication_role=origin;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM split_scope),true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
UPDATE split_scope SET old_receipt=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'received','2026-10-01',1000,'Imported receipt on incorrect date','split-old-receipt');
SELECT public.flag_finance_entry_not_clear(org,'lease_deposit_event',old_receipt,false,
 'Verify original receipt date') FROM split_scope;
SELECT public.reverse_lease_deposit_event(org,old_receipt,'2026-10-01','Correct receipt date') FROM split_scope;
UPDATE split_scope SET received=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'received','2026-10-15',1000,'Confirmed deposit for October rent','split-correct-receipt');
UPDATE split_scope SET retained=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'retained','2026-10-15',1000,'Imported retention needs conversion to October rent','split-retention');
RESET ROLE;
SET LOCAL session_replication_role=replica;
INSERT INTO public.finance_entry_flags(id,organization_id,source_type,source_id,property_id,unit_id,booked_date,note,created_by)
SELECT flag,org,'lease_deposit_event',retained,property,unit,'2026-10-15','Verify deposit split',admin FROM split_scope;
SET LOCAL session_replication_role=origin;
-- This flagged retention has never reached an owner. Canceling it on the
-- same day must leave both rent and the real receipt reversal visible.
SAVEPOINT neutral_retention;
SET LOCAL ROLE authenticated;
SELECT public.reverse_lease_deposit_event(org,retained,'2026-10-15','Duplicate provisional retention') FROM split_scope;
SELECT is((SELECT count(*) FROM split_scope s CROSS JOIN LATERAL
  public.get_owner_event_allocation_queue(s.org,s.property,'USD','2026-10-01','2026-10-31') q
  WHERE q.source_type='security_deposit_receipt'),2::bigint,'both receipts remain discoverable');
SELECT is((SELECT count(*) FROM split_scope s CROSS JOIN LATERAL
  public.get_owner_event_allocation_queue(s.org,s.property,'USD','2026-10-01','2026-10-31') q
  WHERE q.source_type='reversal' AND q.remediation_code='original_deposit_allocation_required'),1::bigint,
  'only the receipt reversal requires an original assignment');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.owner_component_movements m,split_scope s WHERE m.property_id=s.property),
  0::bigint,'a canceled retention creates no owner income');
ROLLBACK TO neutral_retention;
-- An ordinary retention cannot use the reviewed settlement path. Mimic
-- only the identity check for a synthetic, already paid-out case.
SAVEPOINT settled_retention;
SELECT ok((SELECT app_private.reviewed_net_deposit_owner(org,deposit) IS NULL FROM split_scope),
 'another deposit has no match to a historical net contribution');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.allocate_owner_event(org,'security_deposit_retained',retained,'unreviewed-retention')
 FROM split_scope$$,'23514','source_not_found','unreviewed retention fails closed');
RESET ROLE;
DO $fixture$
DECLARE s record;
BEGIN
 SELECT * INTO STRICT s FROM split_scope;
 EXECUTE format('CREATE OR REPLACE FUNCTION app_private.reviewed_net_deposit_owner(p_org uuid,p_deposit uuid)
 RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path='''' AS $body$
 SELECT %L::uuid WHERE p_org=%L::uuid AND p_deposit=%L::uuid $body$',s.owner,s.org,s.deposit);
END;
$fixture$;
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(org,'security_deposit_receipt',old_receipt,'settled-old-receipt') FROM split_scope;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,'2026-10-01','net-deposit-'||n)
 FROM split_scope CROSS JOIN generate_series(1,2) n;
SELECT throws_ok($$SELECT public.reverse_lease_deposit_event(org,retained,'2026-10-15','Reversal after matching')
 FROM split_scope$$,'23514','Deposit already credited to owner. Review the owner credit first.',
 'ordinary reversal cannot invalidate an already matched retention');
SELECT is((SELECT count(*) FROM split_scope s CROSS JOIN LATERAL
  public.get_owner_event_allocation_queue(s.org,s.property,'USD','2026-10-01','2026-10-31') q
  WHERE q.allocation_state<>'allocated'),0::bigint,'all settled deposit sources matched');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,split_scope s
 WHERE a.property_id=s.property AND a.source_type='security_deposit_retained'),1::bigint,
 'repeated drafts match a reviewed retention once');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,split_scope s
 WHERE m.property_id=s.property AND m.component='security_deposit_custody'),0::numeric,
 'a fully settled deposit leaves no custody balance');
SELECT is((SELECT count(*) FROM public.owner_component_movements m,split_scope s
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash'),0::bigint,
 'reconciling custody does not introduce another owner credit');
ROLLBACK TO settled_retention;
-- Two pre-existing owner costs were advanced by the manager in different months.
-- Their dates affect the report without consuming cash in this command.
SET LOCAL session_replication_role=replica;
WITH made AS (
 INSERT INTO public.finance_expense_items(organization_id,property_id,amount,category,invoice_date,vendor_label,status,currency)
 SELECT org,property,amt,'Other',d,'Synthetic vendor','paid','USD' FROM split_scope
 CROSS JOIN (VALUES (422,date '2026-10-02'),(527,date '2026-11-02')) fixture(amt,d)
 RETURNING *
)
INSERT INTO public.ips_expense_responsibilities(id,organization_id,property_id,finance_expense_item_id,responsibility,responsible_person_id,
customer_category,customer_label,internal_cost_amount,customer_total_amount,held_cash_amount,ips_advance_amount,owner_invoice_line_id,idempotency_key)
SELECT link.id,s.org,s.property,i.id,'owner',s.owner,'Other','Synthetic service',i.amount,i.amount,0,i.amount,
app_private.create_owner_invoice_line(s.org,s.property,s.owner,i.invoice_date,'owner_expense',link.id,'Building','Service',i.amount,s.admin),
'fixture-unpaid-service-'||i.id FROM made i CROSS JOIN split_scope s CROSS JOIN LATERAL (SELECT gen_random_uuid() AS id WHERE i.id IS NOT NULL) link;
SET LOCAL session_replication_role=origin;
UPDATE split_scope s SET original_receipt=(SELECT to_jsonb(e) FROM public.lease_deposit_events e WHERE e.id=s.received),
 original_lease=(SELECT to_jsonb(l) FROM public.leases l WHERE l.id=s.lease);
SELECT ok((SELECT NOT app_private.is_confirmed_rent_split(org,flag) FROM split_scope),
 'random synthetic flag is outside the production allowlist');
SELECT is((SELECT count(*) FROM public.tenant_invoices i,split_scope s WHERE i.property_id=s.property),0::bigint,
 'fixture starts with no invoice');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,split_scope s WHERE a.property_id=s.property),0::bigint,
 'fixture starts with no owner assignment');
DO $fixture$
DECLARE s record;
BEGIN
 SELECT * INTO STRICT s FROM split_scope;
 EXECUTE format('CREATE OR REPLACE FUNCTION app_private.is_confirmed_rent_split(p_org uuid,p_flag uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='''' AS $body$
 SELECT p_org=%L::uuid AND p_flag=%L::uuid $body$',s.org,s.flag);
END;
$fixture$;
SET LOCAL ROLE authenticated;
UPDATE split_scope SET preview=public.preview_retained_deposit_credit(org,flag);
SELECT is((SELECT (preview#>>'{rent_split,key_income}')::numeric FROM split_scope),100::numeric,'preview separates key income');
SELECT is((SELECT (preview#>>'{rent_split,management_fee}')::numeric FROM split_scope),100::numeric,'preview deducts management fee');
SELECT is((SELECT (preview#>>'{rent_split,owner_net}')::numeric FROM split_scope),1000::numeric,'preview shows net owner cash');
SELECT ok((SELECT (preview#>>'{rent_split,fingerprint}') ~ '^[0-9a-f]{64}$' FROM split_scope),'split has its own checked fingerprint');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,flag,preview->>'fingerprint',true) FROM split_scope$$,
 '40001',NULL,'ordinary retained fingerprint cannot post the flagged rent split');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,flag,preview#>>'{rent_split,fingerprint}',false) FROM split_scope$$,
 '23514',NULL,'explicit verification remains required');
RESET ROLE;
CREATE FUNCTION pg_temp.reject_final_split() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action='confirmed_deposit_rent_split' THEN
   RAISE EXCEPTION 'synthetic final failure' USING ERRCODE='PFT05';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER split_late_failure BEFORE INSERT ON public.activity_logs
 FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_final_split();
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,flag,preview#>>'{rent_split,fingerprint}',true) FROM split_scope$$,
 'PFT05','synthetic final failure','late failure aborts the whole split');
RESET ROLE;
DROP TRIGGER split_late_failure ON public.activity_logs;
SELECT ok((SELECT NOT EXISTS (SELECT 1 FROM public.tenant_invoices i WHERE i.property_id=s.property)
 AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements m WHERE m.property_id=s.property)
 AND NOT EXISTS (SELECT 1 FROM public.lease_deposits d WHERE d.lease_id=s.lease AND d.deposit_type='key')
 AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events e WHERE e.reversal_of_id=s.retained)
 AND (SELECT f.status FROM public.finance_entry_flags f WHERE f.id=s.flag)='open'
 FROM split_scope s),'failed confirmation leaves original deposit, open question and no partial money changes');
SET LOCAL ROLE authenticated;
UPDATE split_scope SET applied=public.apply_retained_deposit_to_owner(org,flag,preview#>>'{rent_split,fingerprint}',true);
SELECT ok((SELECT applied IS NOT NULL FROM split_scope),'verified split is posted');
SELECT is((SELECT public.apply_retained_deposit_to_owner(org,flag,preview#>>'{rent_split,fingerprint}',true) FROM split_scope),
 (SELECT applied FROM split_scope),'duplicate confirmation returns original identity');
UPDATE split_scope s SET invoice=(SELECT i.id FROM public.tenant_invoices i WHERE i.property_id=s.property AND i.lifecycle='issued');
SELECT is((SELECT count(*) FROM public.tenant_invoices i,split_scope s WHERE i.property_id=s.property AND i.lifecycle='issued'),
 1::bigint,'one issued rent invoice');
SELECT is((SELECT i.billing_period_start FROM public.tenant_invoices i,split_scope s WHERE i.id=s.invoice),
 '2026-10-01'::date,'invoice is for October');
SELECT is((SELECT sum(l.amount) FROM public.tenant_invoice_lines l,split_scope s WHERE l.invoice_id=s.invoice AND l.line_type='rent'),
 1000::numeric,'full October rent overrides proration once');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments p,split_scope s WHERE p.invoice_id=s.invoice),
 0::bigint,'deposit conversion creates no tenant cash receipt');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.deposit_rent_applications a,split_scope s WHERE a.property_id=s.property),1::bigint,
 'one deposit rent application after retry');
SELECT is((SELECT a.amount FROM public.deposit_rent_applications a,split_scope s WHERE a.property_id=s.property),1000::numeric,
 'application uses the existing 1000');
SELECT is((SELECT a.settlement_date FROM public.deposit_rent_applications a,split_scope s WHERE a.property_id=s.property),
 '2026-10-15'::date,'application retains the confirmed October 15 date');
SELECT is((SELECT b.balance_due FROM public.tenant_invoice_balances b,split_scope s WHERE b.id=s.invoice),0::numeric,'rent is fully settled');
SELECT is((SELECT sum(CASE e.event_type WHEN 'received' THEN e.amount ELSE -e.amount END)
 FROM public.lease_deposit_events e,split_scope s WHERE e.lease_deposit_id=s.deposit AND e.reversal_of_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.lease_deposit_events r WHERE r.reversal_of_id=e.id)),0::numeric,'security deposit is fully used');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,split_scope s
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash'),1000::numeric,'owner cash increases by 1000 net');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,split_scope s
 WHERE m.property_id=s.property AND m.component='security_deposit_custody'),0::numeric,'no deposit custody remains');
SELECT is((SELECT sum(f.amount) FROM public.management_fee_occurrences f,split_scope s WHERE f.tenant_invoice_id=s.invoice),
 100::numeric,'one net 100 fee');
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id,split_scope s WHERE f.tenant_invoice_id=s.invoice AND l.source_type='management_fee'),
 100::numeric,'exactly 100 is deducted from existing owner funds');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id,split_scope s
 WHERE f.tenant_invoice_id=s.invoice AND l.source_type='management_fee' AND a.allocation_date<>'2026-10-15'),
 'fee deduction keeps October 15');
SELECT is((SELECT sum(a.gross_signed_amount) FROM public.owner_event_allocation_sets a,split_scope s
 WHERE a.property_id=s.property AND a.source_type='retained_deposit_owner_credit'),100::numeric,'only key income uses retained owner credit');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,split_scope s
 WHERE a.property_id=s.property AND a.source_type='retained_deposit_owner_credit'),1::bigint,'key income is credited once');
SELECT is((SELECT f.status FROM public.finance_entry_flags f,split_scope s WHERE f.id=s.flag),'cleared','verified split clears its question');
SELECT is((SELECT f.status FROM public.finance_entry_flags f,split_scope s WHERE f.source_id=s.old_receipt),
 'cleared','the previously reversed receipt no longer has an unresolved question');
SELECT ok((SELECT s.original_receipt=to_jsonb(e) FROM split_scope s JOIN public.lease_deposit_events e ON e.id=s.received),
 'original receipt stays unchanged');
SELECT ok((SELECT s.original_lease=to_jsonb(l) FROM split_scope s JOIN public.leases l ON l.id=s.lease),
 'ended lease stays unchanged');
SET LOCAL ROLE authenticated;
SELECT is((SELECT sum(e.signed_amount) FROM split_scope s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property,'USD','2026-10-01','2026-10-31',NULL,NULL,NULL,100) e WHERE e.economic_class='owner_income'),
 1100::numeric,'owner report includes rent and key income once');
SELECT is((SELECT sum(e.signed_amount) FROM split_scope s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.org,s.property,'USD','2026-10-01','2026-10-31',NULL,NULL,NULL,100) e WHERE e.source_type='management_fee_occurrence'),
 100::numeric,'owner report includes the management fee');
SELECT is((SELECT count(*) FROM public.property_account_entries e JOIN split_scope s ON s.property=e.property_id
 WHERE e.source_type='deposit_rent_application' AND e.category='rent_income' AND e.event_date='2026-10-15'
 AND e.unit_id=s.unit AND e.lease_id=s.lease AND e.amount=1000 AND e.balance_effect=1000),1::bigint,
 'one deposit-funded rent entry carries the original lease and unit');
SELECT is((SELECT e.running_balance FROM public.property_account_entries e JOIN split_scope s ON s.property=e.property_id
 WHERE e.event_date<'2026-11-01' ORDER BY e.event_date DESC,e.created_at DESC,e.source_type DESC,e.source_id DESC LIMIT 1),
 578::numeric,'October closing and November opening include rent, key income, fee and only the first cost');
SELECT ok((SELECT p.running_balance=51 AND p.cash_held_by_ips=1000 AND p.available_withdrawal=0 AND p.owner_owes_ips=949
 AND p.rent_income=1000 AND p.management_fee_expense=100 AND p.owner_expense=949
 FROM public.property_finance_positions p JOIN split_scope s ON s.property=p.property_id),
 'both costs appear in the current balance without settling them or raising the withdrawal limit');
SELECT is((SELECT count(*) FROM public.property_account_entries e JOIN split_scope s ON s.property=e.property_id
 WHERE e.source_type IN ('owner_contribution','tenant_invoice_payment')),0::bigint,'no new contribution or rent receipt');
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,'2026-10-01','split-draft-first') FROM split_scope;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,'2026-10-01','split-draft-second') FROM split_scope;
SELECT is((SELECT sum(b.closing_amount) FROM public.owner_balance_periods p
 JOIN public.owner_balance_period_components b ON b.owner_balance_period_id=p.id
 WHERE p.property_id=s.property AND p.month_start='2026-10-01' AND b.component='ips_held_owner_cash'),
 1000::numeric,'two statement refreshes count each component once') FROM split_scope s;
RESET ROLE;
UPDATE split_scope s SET original_rent=jsonb_build_object(
 'invoice',(SELECT to_jsonb(i) FROM public.tenant_invoices i WHERE i.id=s.invoice),
 'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.tenant_invoice_lines l WHERE l.invoice_id=s.invoice),
 'applications',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.deposit_rent_applications a WHERE a.invoice_id=s.invoice));
SET LOCAL ROLE authenticated;
UPDATE split_scope s SET fee_preview=public.preview_historical_rent_correction(org,invoice,1000,
 (SELECT extract(day from i.due_date)::integer FROM public.tenant_invoices i WHERE i.id=s.invoice),0);
SELECT ok((SELECT (fee_preview->>'canApply')::boolean FROM split_scope),'deposit-funded management fee can be waived later');
UPDATE split_scope s SET fee_result=public.correct_historical_rent(org,invoice,1000,
 (SELECT extract(day from i.due_date)::integer FROM public.tenant_invoices i WHERE i.id=s.invoice),
 'Verified fee waiver after deposit conversion',fee_preview->>'previewHash','split-waive-fee',0);
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,split_scope s
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash'),1100::numeric,'waiving releases exactly 100 to owner');
RESET ROLE;
SELECT ok((SELECT original_rent=jsonb_build_object(
 'invoice',(SELECT to_jsonb(i) FROM public.tenant_invoices i WHERE i.id=s.invoice),
 'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.tenant_invoice_lines l WHERE l.invoice_id=s.invoice),
 'applications',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.deposit_rent_applications a WHERE a.invoice_id=s.invoice))
 FROM split_scope s),'fee waiver preserves rent and deposit settlement');
SELECT is((SELECT b.balance_due FROM public.tenant_invoice_balances b,split_scope s WHERE b.id=s.invoice),0::numeric,
 'fee waiver leaves rent fully paid');
SET LOCAL ROLE authenticated;
SELECT is((SELECT public.correct_historical_rent(org,invoice,1000,
 (SELECT extract(day from i.due_date)::integer FROM public.tenant_invoices i WHERE i.id=s.invoice),
 'Verified fee waiver after deposit conversion',fee_preview->>'previewHash','split-waive-fee',0) FROM split_scope s),
 (SELECT fee_result FROM split_scope),'waiver retry does not release money twice');
SELECT is((SELECT p.cash_held_by_ips FROM public.property_finance_positions p JOIN split_scope s ON s.property=p.property_id),
 1100::numeric,'a fee waiver returns exactly the fee in the cash display');
-- As with the journal, only the backend can invoke the low-level reversal.
RESET ROLE;
SELECT public.reverse_deposit_rent_application(s.org,
 (SELECT e.source_id FROM public.property_account_entries e WHERE e.property_id=s.property AND e.source_type='deposit_rent_application'),
 '2026-11-18','Synthetic later reversal','split-later-reversal') FROM split_scope s;
SET LOCAL ROLE authenticated;
SELECT is((SELECT sum(e.balance_effect) FROM public.property_account_entries e JOIN split_scope s ON s.property=e.property_id
 WHERE e.source_type='deposit_rent_application'),0::numeric,'signed reversal offsets the deposit-funded rent once');
SELECT is((SELECT e.running_balance FROM public.property_account_entries e JOIN split_scope s ON s.property=e.property_id
 WHERE e.event_date<'2026-11-01' ORDER BY e.event_date DESC,e.created_at DESC,e.source_type DESC,e.source_id DESC LIMIT 1),
 678::numeric,'later reversal leaves the earlier closing after waiver intact');
SELECT is((SELECT p.cash_held_by_ips FROM public.property_finance_positions p JOIN split_scope s ON s.property=p.property_id),
 100::numeric,'reversing a waived deposit-funded bill leaves only the key income');
SELECT * FROM finish();
ROLLBACK;
