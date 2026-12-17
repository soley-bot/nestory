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
 'received',month_start,750.25,'Historical receipt','retained-fixture-receipt');
UPDATE retained_scope SET retained=public.record_lease_deposit_event_idempotent(org,deposit,
 (SELECT account_id FROM public.finance_account_roles WHERE organization_id=org AND role_code='security_deposits'),
 'retained',month_start+10,750.25,'Deposit retained for owner','retained-fixture-kept');
RESET ROLE;
SET LOCAL session_replication_role=replica;
INSERT INTO public.finance_entry_flags(id,organization_id,source_type,source_id,property_id,unit_id,booked_date,note,created_by)
SELECT receipt_flag,org,'lease_deposit_event',received,property,unit,month_start,'Check receipt date',admin FROM retained_scope
UNION ALL SELECT kept_flag,org,'lease_deposit_event',retained,property,unit,month_start+10,'Check owner credit',admin FROM retained_scope;
-- Same unit/date/amount rent is a distinct economic event, not a deposit duplicate.
INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
SELECT rent_invoice,org,'RETAINED-UNRELATED-RENT',property,unit,lease,gen_random_uuid(),month_start,
 (month_start+interval '1 month - 1 day')::date,month_start+10,month_start+10,'through_ips','individual',tenant,'Retained test tenant',750.25 FROM retained_scope;
INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
SELECT rent_payment,org,rent_invoice,'RETAINED-UNRELATED-RECEIPT',month_start+10,750.25,gen_random_uuid() FROM retained_scope;
SET LOCAL session_replication_role=origin;

SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org),0::bigint,'legacy fixture has no custody allocation');
SELECT is((SELECT sum(CASE event_type WHEN 'received' THEN amount ELSE -amount END) FROM public.lease_deposit_events e,retained_scope s WHERE e.lease_deposit_id=s.deposit),0::numeric,'legacy received and retained leave zero held');
SELECT set_config('request.jwt.claim.sub',(SELECT outsider::text FROM retained_scope),true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.preview_retained_deposit_credit(org,kept_flag) FROM retained_scope$$,'42501',NULL,'outsider cannot preview owner identity');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,repeat('a',64),true) FROM retained_scope$$,'42501',NULL,'outsider cannot credit owner');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM retained_scope),true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.preview_retained_deposit_credit(org,kept_flag) FROM retained_scope$$,'same unit date and amount rent is not mistaken for duplicate deposit credit');
UPDATE retained_scope SET preview=public.preview_retained_deposit_credit(org,kept_flag);
SELECT is((SELECT (preview->>'amount')::numeric FROM retained_scope),750.25::numeric,'preview uses full retained amount');
SELECT is((SELECT preview->>'owner_person_id' FROM retained_scope),(SELECT owner::text FROM retained_scope),'preview identifies historical owner');
SELECT is((SELECT preview->>'unit_label' FROM retained_scope),'E1','preview includes unit');
SELECT is((SELECT preview->>'event_date' FROM retained_scope),(SELECT (month_start+10)::text FROM retained_scope),'preview uses retained date');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',false) FROM retained_scope$$,'23514',NULL,'explicit verification is required');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',NULL) FROM retained_scope$$,'23514',NULL,'NULL does not bypass verification');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,repeat('0',64),true) FROM retained_scope$$,'40001',NULL,'stale preview cannot apply');
SELECT throws_ok($$SELECT public.preview_retained_deposit_credit(org,receipt_flag) FROM retained_scope$$,'23514',NULL,'received event is not eligible as retained credit');
RESET ROLE;

-- Owner coverage is required; never manufacture a credit for missing ownership.
UPDATE public.property_owners SET started_on=s.month_start+20 FROM retained_scope s WHERE property_id=s.property;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.preview_retained_deposit_credit(org,kept_flag) FROM retained_scope$$,'23514',NULL,'missing ownership on retained date blocks credit');
RESET ROLE;
UPDATE public.property_owners SET started_on=s.month_start-365 FROM retained_scope s WHERE property_id=s.property;

-- An imported net remainder may have one matching receipt and one retention,
-- but a larger lease requirement. It needs the complete settlement first.
SET LOCAL session_replication_role=replica;
UPDATE public.lease_deposits d SET amount=900 FROM retained_scope s WHERE d.id=s.deposit;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.preview_retained_deposit_credit(org,kept_flag) FROM retained_scope$$,'23514',NULL,'a partial deposit recorded as fully retained is ineligible');
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true) FROM retained_scope$$,'23514',NULL,'a prior preview cannot post an imported remainder');
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.lease_deposits d SET amount=750.25 FROM retained_scope s WHERE d.id=s.deposit;
SET LOCAL session_replication_role=origin;

INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,month_start,true,'Protect retained credit month',admin FROM retained_scope;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true) FROM retained_scope$$,'55000',NULL,'closed month rejects owner credit');
RESET ROLE;
DELETE FROM public.financial_month_locks l USING retained_scope s WHERE l.organization_id=s.org;

-- A manually entered same-unit retained-deposit contribution must be reviewed
-- rather than silently posting the same owner money twice.
SET LOCAL session_replication_role=replica;
INSERT INTO public.owner_cash_events(id,organization_id,property_id,owner_person_id,currency,event_type,event_date,amount,reason,reference,idempotency_key,payload_hash,created_by,unit_id)
SELECT duplicate,org,property,owner,'USD','owner_contribution',month_start+10,750.25,'Retained tenant deposit','Deposit kept for owner','retained-manual-duplicate',repeat('a',64),admin,unit FROM retained_scope;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.preview_retained_deposit_credit(org,kept_flag) FROM retained_scope$$,'23505',NULL,'manual retained deposit contribution blocks duplicate credit');
RESET ROLE;
SET LOCAL session_replication_role=replica;
DELETE FROM public.owner_cash_events e USING retained_scope s WHERE e.id=s.duplicate;
SET LOCAL session_replication_role=origin;

SET LOCAL ROLE authenticated;
UPDATE retained_scope SET preview=public.preview_retained_deposit_credit(org,kept_flag);
UPDATE retained_scope SET applied=public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true);
SELECT ok((SELECT applied IS NOT NULL FROM retained_scope),'verified legacy retained deposit applies without new receipt');
SELECT is((SELECT public.apply_retained_deposit_to_owner(org,kept_flag,preview->>'fingerprint',true) FROM retained_scope),(SELECT applied FROM retained_scope),'exact retry returns same allocation identity');
SELECT is((SELECT count(*) FROM public.lease_deposit_events e,retained_scope s WHERE e.lease_deposit_id=s.deposit),2::bigint,'applying does not create or reverse deposit events');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments e,retained_scope s WHERE e.organization_id=s.org),1::bigint,'existing unrelated rent receipt remains unchanged');
SELECT is((SELECT count(*) FROM public.owner_cash_events e,retained_scope s WHERE e.organization_id=s.org),0::bigint,'applying does not invent an owner contribution receipt');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets a,retained_scope s WHERE a.organization_id=s.org AND a.source_type='retained_deposit_owner_credit'),1::bigint,'one retained event produces exactly one owner allocation');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,retained_scope s WHERE m.organization_id=s.org AND m.component='ips_held_owner_cash'),750.25::numeric,'owner cash is credited once by retained amount');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m,retained_scope s WHERE m.organization_id=s.org AND m.component='security_deposit_custody'),0::numeric,'missing legacy custody is restored then fully consumed without negative deposit balance');
SELECT is((SELECT q.allocation_state FROM retained_scope s CROSS JOIN LATERAL public.get_owner_event_allocation_queue(s.org,s.property,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date) q WHERE q.source_type='retained_deposit_owner_credit' AND q.source_line_id=s.retained),'allocated','official allocation queue includes posted retained credit');
SELECT is((SELECT count(*) FROM public.activity_logs a,retained_scope s WHERE a.organization_id=s.org AND a.action='retained_deposit_credited_to_owner'),1::bigint,'retry creates exactly one verification audit record');
SELECT ok((SELECT a.actor_id=s.admin AND a.new_values @> jsonb_build_object('flagId',s.kept_flag,'eventId',s.retained,'receiptId',s.received,'allocationId',s.applied,'ownerPersonId',s.owner,'amount',750.25,'verifiedIpsCustody',true,'newReceipt',false) FROM public.activity_logs a,retained_scope s WHERE a.organization_id=s.org AND a.action='retained_deposit_credited_to_owner'),'audit proves actor original funds owner amount and explicit verification without new receipt');
SELECT is((SELECT f.status FROM public.finance_entry_flags f,retained_scope s WHERE f.id=s.kept_flag),'cleared','only verified kept flag is cleared');
SELECT is((SELECT f.status FROM public.finance_entry_flags f,retained_scope s WHERE f.id=s.receipt_flag),'open','receipt uncertainty remains open');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT is((SELECT balance_effect FROM public.property_account_entries e,retained_scope s WHERE e.organization_id=s.org AND e.source_type='retained_deposit_owner_credit'),750.25::numeric,'property register includes one retained deposit credit');
SELECT is((SELECT e.source_id FROM public.property_account_entries e,retained_scope s WHERE e.organization_id=s.org AND e.source_type='retained_deposit_owner_credit'),(SELECT retained FROM retained_scope),'property register retains original deposit event identity');
SELECT is((SELECT e.unit_id FROM public.property_account_entries e,retained_scope s WHERE e.organization_id=s.org AND e.source_type='retained_deposit_owner_credit'),(SELECT unit FROM retained_scope),'property register retains unit attribution');
SELECT is((SELECT p.running_balance FROM public.property_finance_positions p,retained_scope s WHERE p.property_id=s.property),750.25::numeric,'property position includes credited owner funds');
SELECT is((SELECT p.cash_held_by_ips FROM public.property_finance_positions p,retained_scope s WHERE p.property_id=s.property),750.25::numeric,'property cash position includes reclassified custody once');
SELECT is((SELECT p.rent_income FROM public.property_finance_positions p,retained_scope s WHERE p.property_id=s.property),0::numeric,'deposit credit is not rent income');
SELECT is((SELECT public.get_retained_deposit_owner_credit_statement_source(s.org,s.property,s.owner,s.retained,a.source_fingerprint) FROM retained_scope s JOIN public.owner_event_allocation_sets a ON a.id=s.applied),
 (SELECT jsonb_build_object('organizationId',s.org,'propertyId',s.property,'ownerPersonId',s.owner,'depositEventId',s.retained,'sourceFingerprint',a.source_fingerprint,'unitId',s.unit) FROM retained_scope s JOIN public.owner_event_allocation_sets a ON a.id=s.applied),
 'statement source returns checked organization property owner event fingerprint and unit lineage');
SELECT throws_ok($$SELECT public.get_retained_deposit_owner_credit_statement_source(s.org,s.property,s.tenant,s.retained,a.source_fingerprint) FROM retained_scope s JOIN public.owner_event_allocation_sets a ON a.id=s.applied$$,'23514',NULL,'statement cannot substitute a different owner');
SELECT throws_ok($$SELECT public.get_retained_deposit_owner_credit_statement_source(s.org,s.property,s.owner,s.retained,repeat('0',64)) FROM retained_scope s$$,'23514',NULL,'statement cannot use a stale source fingerprint');
SELECT throws_ok($$SELECT public.reverse_lease_deposit_event(org,retained,month_start+11,'Cannot undo credited retention') FROM retained_scope$$,'23514',NULL,'public reversal cannot remove credited retained event');
SELECT throws_ok($$SELECT public.reverse_lease_deposit_event(org,received,month_start+11,'Cannot undo credited receipt') FROM retained_scope$$,'P0001','Reversal would create a negative held deposit balance','public reversal cannot remove credited original receipt');
RESET ROLE;
-- The insert guard protects alternate writers as well as checked RPCs.
SELECT throws_ok($$INSERT INTO public.lease_deposit_events(organization_id,property_id,lease_deposit_id,event_type,event_date,amount,currency,reversal_of_id,created_by)
 SELECT org,property,deposit,'reversed',month_start+11,750.25,'USD',retained,admin FROM retained_scope$$,'23514',NULL,'database rejects reversal insert for credited retention');
SELECT throws_ok($$INSERT INTO public.lease_deposit_events(organization_id,property_id,lease_deposit_id,event_type,event_date,amount,currency,reversal_of_id,created_by)
 SELECT org,property,deposit,'reversed',month_start+11,750.25,'USD',received,admin FROM retained_scope$$,'23514',NULL,'database rejects reversal insert for original custody receipt');
-- Exercise the actual owner month pipeline with approved zero opening balances.
SET LOCAL ROLE authenticated;
SELECT public.submit_owner_opening_balance(s.org,s.property,s.owner,'USD',s.month_start,
 c::public.owner_balance_component,0,'Known zero test opening','Reviewed source evidence',NULL,repeat('a',64),NULL,'retained-opening-'||c)
 FROM retained_scope s CROSS JOIN unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',(SELECT reviewer::text FROM retained_scope),true);
SELECT public.review_owner_opening_balance(r.organization_id,r.id,'approve','Verified test opening','retained-review-'||r.component::text)
 FROM public.owner_opening_balance_requests r,retained_scope s WHERE r.organization_id=s.org;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM retained_scope),true);
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',month_start,'retained-credit-period')->>'status' FROM retained_scope),'ready','real owner month generation accepts allocated retained credit');
SELECT is((SELECT c.closing_amount FROM public.owner_balance_period_components c JOIN public.owner_balance_periods p ON p.id=c.owner_balance_period_id JOIN retained_scope s ON s.org=p.organization_id WHERE c.component='ips_held_owner_cash'),750.25::numeric,'generated owner month includes retained credit as available owner cash');
SELECT is((SELECT c.closing_amount FROM public.owner_balance_period_components c JOIN public.owner_balance_periods p ON p.id=c.owner_balance_period_id JOIN retained_scope s ON s.org=p.organization_id WHERE c.component='security_deposit_custody'),0::numeric,'generated owner month custody closes at zero');
SELECT is((SELECT jsonb_build_array(l.period_status,l.closing_amount,l.available_withdrawal) FROM retained_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',s.month_start,s.month_start) l WHERE l.component='ips_held_owner_cash'),'["ready","750.25","750.25"]'::jsonb,'owner statement balance RPC returns ready cash and available withdrawal from retained credit');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',(SELECT outsider::text FROM retained_scope),true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.get_retained_deposit_owner_credit_statement_source(org,property,owner,retained,preview->>'fingerprint') FROM retained_scope$$,'42501',NULL,'unauthorized reader cannot resolve statement source');
SELECT is((SELECT count(*) FROM public.property_account_entries e,retained_scope s WHERE e.organization_id=s.org),0::bigint,'property register does not leak credit to outsider');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.get_retained_deposit_owner_credit_statement_source(org,property,owner,retained,preview->>'fingerprint') FROM retained_scope$$,'28000',NULL,'missing session cannot resolve statement source');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
