BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE retained_scope AS SELECT
 gen_random_uuid() AS reviewer, gen_random_uuid() AS org, gen_random_uuid() AS admin, gen_random_uuid() AS outsider,
 gen_random_uuid() AS property, gen_random_uuid() AS unit, gen_random_uuid() AS owner,
 gen_random_uuid() AS tenant, gen_random_uuid() AS lease, gen_random_uuid() AS deposit,
 gen_random_uuid() AS received, gen_random_uuid() AS retained,
 gen_random_uuid() AS receipt_flag, gen_random_uuid() AS kept_flag,
 gen_random_uuid() AS duplicate, gen_random_uuid() AS rent_invoice, gen_random_uuid() AS rent_payment, (date_trunc('month',current_date)-interval '2 months')::date AS month_start,
 NULL::jsonb AS preview, NULL::uuid AS applied;
GRANT ALL ON retained_scope TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT admin,'authenticated','authenticated','retained-admin@test.invalid','{}'::jsonb,'{}'::jsonb FROM retained_scope
UNION ALL SELECT outsider,'authenticated','authenticated','retained-outsider@test.invalid','{}'::jsonb,'{}'::jsonb FROM retained_scope
UNION ALL SELECT reviewer,'authenticated','authenticated','retained-reviewer@test.invalid','{}'::jsonb,'{}'::jsonb FROM retained_scope;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Retained credit test','retained-credit-test' FROM retained_scope;
INSERT INTO public.organization_members(organization_id,user_id,role) SELECT org,admin,'super_admin' FROM retained_scope UNION ALL SELECT org,reviewer,'super_admin' FROM retained_scope;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Retained credit property','RET-CREDIT','Apartment' FROM retained_scope;
INSERT INTO public.units(id,organization_id,property_id,unit_number) SELECT unit,org,property,'E1' FROM retained_scope;
INSERT INTO public.people(id,organization_id,display_name)
SELECT owner,org,'Retained test owner' FROM retained_scope UNION ALL SELECT tenant,org,'Retained test tenant' FROM retained_scope;
INSERT INTO public.person_roles(organization_id,person_id,role,status) SELECT org,owner,'owner','active' FROM retained_scope;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,started_on,is_primary)
SELECT org,property,owner,100,month_start-365,true FROM retained_scope;
-- Only imported historical fixtures bypass workflow triggers. Real commands below
-- execute with all triggers enabled and authenticated caller permissions.
SET LOCAL session_replication_role=replica;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status)
SELECT lease,org,property,unit,tenant,'ended' FROM retained_scope;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,amount,currency,status)
SELECT deposit,org,lease,750.25,'USD','forfeited' FROM retained_scope;
SET LOCAL session_replication_role=origin;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM retained_scope),true);
SET LOCAL ROLE authenticated;
UPDATE retained_scope SET received=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'received',(month_start-interval '1 month')::date,750.25,'Historical receipt','retained-fixture-receipt');
UPDATE retained_scope SET retained=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'retained',month_start+10,750.25,'Deposit retained for owner','retained-fixture-kept');
RESET ROLE;
SET LOCAL session_replication_role=replica;
INSERT INTO public.finance_entry_flags(id,organization_id,source_type,source_id,property_id,unit_id,booked_date,note,created_by)
SELECT receipt_flag,org,'lease_deposit_event',received,property,unit,(month_start-interval '1 month')::date,'Check receipt date',admin FROM retained_scope
UNION ALL SELECT kept_flag,org,'lease_deposit_event',retained,property,unit,month_start+10,'Check owner credit',admin FROM retained_scope;
-- Same unit/date/amount rent is a distinct economic event, not a deposit duplicate.
INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
SELECT rent_invoice,org,'RETAINED-UNRELATED-RENT',property,unit,lease,gen_random_uuid(),month_start,
 (month_start+interval '1 month - 1 day')::date,month_start+10,month_start+10,'through_ips','individual',tenant,'Retained test tenant',750.25 FROM retained_scope;
INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
SELECT rent_payment,org,rent_invoice,'RETAINED-UNRELATED-RECEIPT',month_start+10,750.25,gen_random_uuid() FROM retained_scope;
SET LOCAL session_replication_role=origin;


SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM retained_scope),true);
SET LOCAL ROLE authenticated;
UPDATE retained_scope SET preview=public.preview_retained_deposit_credit(org,kept_flag);
-- Real legacy case: neither month is locked and receipt custody has never
-- been allocated. Run this branch in a savepoint so the locked-month case
-- below starts from the same untouched imported history.
SAVEPOINT open_months_no_prior_custody;
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org),0::bigint,'open cross-month scenario starts with no receipt or credit allocation');
SELECT public.submit_owner_opening_balance(s.org,s.property,s.owner,'USD',(s.month_start-interval '1 month')::date,
 c::public.owner_balance_component,0,'Known zero opening for cross-month test','Reviewed source evidence',NULL,repeat('a',64),NULL,'retained-cross-opening-'||c)
 FROM retained_scope s CROSS JOIN unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',(SELECT reviewer::text FROM retained_scope),true);
SELECT public.review_owner_opening_balance(r.organization_id,r.id,'approve','Verified cross-month opening','retained-cross-review-'||r.component::text)
 FROM public.owner_opening_balance_requests r,retained_scope s WHERE r.organization_id=s.org;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM retained_scope),true);
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',(month_start-interval '1 month')::date,'retained-cross-before-allocation')->>'status' FROM retained_scope),'blocked','preparing receipt month before allocation is blocked by missing custody source');
UPDATE retained_scope SET applied=public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true);
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org AND a.source_type='security_deposit_receipt'),1::bigint,'open cross-month application creates missing receipt allocation once');
SELECT is((SELECT count(*) FROM public.lease_deposit_events e,retained_scope s WHERE e.lease_deposit_id=s.deposit),2::bigint,'cross-month credit reuses existing deposit events without new receipt');
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',(month_start-interval '1 month')::date,'retained-cross-receipt-period')->>'status' FROM retained_scope),'ready','historical receipt month generates ready from restored custody');
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',month_start,'retained-cross-credit-period')->>'status' FROM retained_scope),'ready','retained month generates ready after prior custody month');
SELECT is((SELECT jsonb_build_array(l.opening_amount,l.movement_amount,l.closing_amount,l.available_withdrawal) FROM retained_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',(s.month_start-interval '1 month')::date,(s.month_start-interval '1 month')::date) l WHERE l.component='security_deposit_custody'),'["0.00","750.25","750.25","0.00"]'::jsonb,'receipt statement month holds custody without making it available to owner');
SELECT is((SELECT jsonb_build_array(l.opening_amount,l.movement_amount,l.closing_amount) FROM retained_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',(s.month_start-interval '1 month')::date,(s.month_start-interval '1 month')::date) l WHERE l.component='ips_held_owner_cash'),'["0.00","0.00","0.00"]'::jsonb,'receipt month has no owner cash before retention');
SELECT is((SELECT jsonb_build_array(l.opening_amount,l.movement_amount,l.closing_amount) FROM retained_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',s.month_start,s.month_start) l WHERE l.component='security_deposit_custody'),'["750.25","-750.25","0.00"]'::jsonb,'retained month carries custody forward then consumes it completely');
SELECT is((SELECT jsonb_build_array(l.period_status,l.opening_amount,l.movement_amount,l.closing_amount,l.available_withdrawal) FROM retained_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',s.month_start,s.month_start) l WHERE l.component='ips_held_owner_cash'),'["ready","0.00","750.25","750.25","750.25"]'::jsonb,'retained statement month makes exactly credited owner cash available');
ROLLBACK TO SAVEPOINT open_months_no_prior_custody;
RELEASE SAVEPOINT open_months_no_prior_custody;
RESET ROLE;
INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,(month_start-interval '1 month')::date,true,'Protect original custody month',admin FROM retained_scope;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true) FROM retained_scope$$,'55000',NULL,'missing original allocation cannot be backfilled into closed receipt month');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org),0::bigint,'closed receipt month rejection creates no custody or owner credit');
SELECT is((SELECT f.status FROM public.finance_entry_flags f,retained_scope s WHERE f.id=s.kept_flag),'open','rejected historical allocation keeps verification flag open');
RESET ROLE;
DELETE FROM public.financial_month_locks l USING retained_scope s WHERE l.organization_id=s.org;
SET LOCAL ROLE authenticated;
SELECT public.allocate_owner_event(org,'security_deposit_receipt',received,'retained-previous-custody') FROM retained_scope;
RESET ROLE;
INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,(month_start-interval '1 month')::date,true,'Protect already allocated custody month',admin FROM retained_scope;
SET LOCAL ROLE authenticated;
UPDATE retained_scope SET preview=public.preview_retained_deposit_credit(org,kept_flag);
SELECT lives_ok($$UPDATE retained_scope SET applied=public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true)$$,'existing receipt allocation permits credit in open retained month despite closed original month');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org AND a.source_type='security_deposit_receipt'),1::bigint,'preexisting custody allocation is reused exactly once');
SELECT is((SELECT a.event_date FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org AND a.source_type='security_deposit_receipt'),(SELECT (month_start-interval '1 month')::date FROM retained_scope),'original custody stays in historical receipt month');
SELECT is((SELECT m.month_start FROM public.owner_component_movements m,retained_scope s WHERE m.organization_id=s.org AND m.component='ips_held_owner_cash'),(SELECT month_start FROM retained_scope),'owner credit belongs to retained month');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,retained_scope s WHERE m.organization_id=s.org AND m.component='security_deposit_custody'),0::numeric,'cross-month custody conserves original receipt and retained debit');
SELECT is((SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true) FROM retained_scope),(SELECT applied FROM retained_scope),'cross-month credit replays without touching locked receipt');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
