BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Historical repair regression. The compact source fixture matches the forward
-- correction test; all legacy reconstruction is confined to this transaction.
CREATE TEMP TABLE fee_scope (
  org uuid, pilot boolean, property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  owner_id uuid DEFAULT gen_random_uuid(), invoice uuid DEFAULT gen_random_uuid(),
  fee uuid DEFAULT gen_random_uuid(), receipt uuid DEFAULT gen_random_uuid(),
  cash uuid DEFAULT gen_random_uuid(), owner_invoice uuid DEFAULT gen_random_uuid(),
  owner_line uuid DEFAULT gen_random_uuid(), rent_line uuid DEFAULT gen_random_uuid(),
  month_start date DEFAULT DATE '2025-10-01',
  raw_date date, preview jsonb, result jsonb, original_source jsonb, original_set jsonb
);
INSERT INTO fee_scope(org,pilot,raw_date) VALUES
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',true,DATE '2025-11-26');
GRANT ALL ON fee_scope TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES ('9fa60000-0000-4000-8000-000000000001','authenticated','authenticated','fee-month@test.invalid','{}','{}'),
 ('9fa60000-0000-4000-8000-000000000002','authenticated','authenticated','fee-reviewer@test.invalid','{}','{}');
INSERT INTO public.organizations(id,name,slug) SELECT DISTINCT org,'Fee month fixture','fee-month-'||org FROM fee_scope;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,'9fa60000-0000-4000-8000-000000000001','super_admin' FROM (SELECT DISTINCT org FROM fee_scope) organizations;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Fee month fixture','FEE-'||property,'apartment' FROM fee_scope;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit,org,property,'Synthetic St. 65' FROM fee_scope;
INSERT INTO public.people(id,organization_id,display_name) SELECT owner_id,org,'Synthetic owner' FROM fee_scope;
INSERT INTO public.person_roles(organization_id,person_id,role,status) SELECT org,owner_id,'owner','active' FROM fee_scope;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property,owner_id,100,true,month_start-365 FROM fee_scope;
-- Known-zero openings are explicit, approved fixture evidence, not inferred by
-- report preparation. All four components must have an opening authority.
INSERT INTO public.owner_opening_balance_requests (
 organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,request_kind,proposed_amount,status,reason,source_reference,
 evidence_sha256,payload_hash,submitted_by,reviewed_at,reviewed_by,review_reason)
SELECT s.org,s.property,r.owner_person_id,r.property_owner_id,r.ownership_percent,r.ownership_roster_hash,
 'USD',s.month_start,c.component,'initial',0,'approved','Synthetic known-zero opening','fee-month fixture',
 repeat('1',64),repeat('2',64),'9fa60000-0000-4000-8000-000000000001',now(),
 '9fa60000-0000-4000-8000-000000000002','Synthetic approval'
FROM fee_scope s CROSS JOIN LATERAL app_private.validate_owner_roster_on_date(s.org,s.property,s.month_start) r
CROSS JOIN unnest(enum_range(NULL::public.owner_balance_component)) c(component);
INSERT INTO public.owner_opening_balance_entries (
 request_id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,entry_kind,signed_amount,created_by)
SELECT id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,'opening',0,reviewed_by
FROM public.owner_opening_balance_requests WHERE organization_id IN (SELECT org FROM fee_scope);
INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount)
SELECT invoice,org,'FEE-'||invoice,property,unit,gen_random_uuid(),gen_random_uuid(),
 month_start,(month_start+interval '1 month - 1 day')::date,raw_date,
 raw_date,'through_ips','individual',owner_id,'Synthetic tenant',
 700 FROM fee_scope;
INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,income_item_id,property_id,unit_id,line_type,customer_label,amount,sort_order,currency,recognized_on)
SELECT rent_line,org,invoice,gen_random_uuid(),property,unit,'rent','Rent',
 700,1,'USD',month_start FROM fee_scope;
INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,billing_term_id,fee_date,amount,fee_mode,fee_value,settlement_status)
SELECT s.fee,s.org,s.property,i.lease_id,i.id,i.billing_term_id,
 s.raw_date,70,'percentage',10,'held_cash'
FROM fee_scope s JOIN public.tenant_invoices i ON i.id=s.invoice;
INSERT INTO public.owner_invoices(id,organization_id,property_id,owner_person_id,invoice_number,billing_period_start,issue_date,due_date)
SELECT owner_invoice,org,property,owner_id,'OWNER-'||owner_invoice,month_start,month_start,month_start FROM fee_scope;
INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
SELECT owner_line,org,owner_invoice,property,'management_fee',fee,'Management fee',70,1,raw_date FROM fee_scope;
INSERT INTO public.owner_charge_cash_allocations(id,organization_id,property_id,owner_invoice_line_id,allocation_date,amount)
SELECT cash,org,property,owner_line,
 raw_date,70 FROM fee_scope;
INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
SELECT receipt,org,invoice,'RECEIPT-'||receipt,month_start,
 700,gen_random_uuid() FROM fee_scope;
INSERT INTO public.tenant_invoice_payment_allocations(organization_id,payment_id,invoice_id,invoice_line_id,income_item_id,finance_receipt_id,amount,allocation_order)
SELECT s.org,s.receipt,s.invoice,s.rent_line,l.income_item_id,gen_random_uuid(),l.amount,1 FROM fee_scope s JOIN public.tenant_invoice_lines l ON l.id=s.rent_line;
SET LOCAL session_replication_role=origin;
SELECT set_config('request.jwt.claim.sub','9fa60000-0000-4000-8000-000000000001',true);

-- Keep the deployed function intact outside this rolled-back historical fixture.
CREATE TEMP TABLE original_correction_function AS
SELECT pg_get_functiondef('app_private.run_fee_payment_date_correction(uuid,uuid,date,text,text,text,boolean)'::regprocedure) AS definition;
SELECT ok(position('v_original_event_date,-v_original.amount' IN definition)>0,
 'historical fixture pins the current correction INSERT before restoring its old behavior')
FROM original_correction_function;
DO $$ DECLARE definition text; BEGIN
 SELECT f.definition INTO definition FROM original_correction_function f;
 IF position('v_original_event_date,-v_original.amount' IN definition)=0 THEN
   RAISE EXCEPTION 'historical_fee_reversal_fixture_predecessor_changed';
 END IF;
 EXECUTE replace(definition,'v_original_event_date,-v_original.amount',
   'v_original.allocation_date,-v_original.amount');
END $$;
SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,
 'historical-fee-october-before') FROM fee_scope;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,DATE '2025-11-01',
 'historical-fee-november-before') FROM fee_scope;
UPDATE fee_scope SET preview=public.preview_fee_payment_date_correction(org,cash,month_start);
SELECT ok((preview->>'canApply')::boolean,'legacy date correction can be reconstructed: '||coalesce(preview->>'blockers','')) FROM fee_scope;
UPDATE fee_scope SET result=public.correct_fee_payment_date(org,cash,month_start,
 'Historical October deduction correction',preview->>'previewHash','historical-fee-correction');
RESET ROLE;
DO $$ DECLARE definition text; BEGIN
 SELECT f.definition INTO definition FROM original_correction_function f;
 EXECUTE definition;
END $$;
SELECT is(a.event_date,DATE '2025-11-26','legacy reversal is incorrectly assigned in the later raw month')
FROM fee_scope s JOIN public.fee_payment_date_corrections f ON f.id=(s.result->>'correctionId')::uuid
JOIN public.owner_event_allocation_sets a ON a.source_type='reversal' AND a.source_line_id=f.reversal_allocation_id;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash' AND m.event_date<=DATE '2025-10-31'),
 560::numeric,'legacy October demonstrates the duplicate 70 cash debit') FROM fee_scope s;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='owner_due_to_ips' AND m.event_date<=DATE '2025-10-31'),
 (-70)::numeric,'legacy October demonstrates negative owner due before repair') FROM fee_scope s;

CREATE TEMP TABLE immutable_history AS
SELECT 'cash'::text kind,c.id,to_jsonb(c) payload FROM public.owner_charge_cash_allocations c JOIN fee_scope s ON s.property=c.property_id
UNION ALL SELECT 'allocation',a.id,to_jsonb(a) FROM public.owner_event_allocation_sets a JOIN fee_scope s ON s.property=a.property_id
UNION ALL SELECT 'movement',m.id,to_jsonb(m) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
UNION ALL SELECT 'correction',f.id,to_jsonb(f) FROM public.fee_payment_date_corrections f JOIN fee_scope s ON s.property=f.property_id;
CREATE TEMP TABLE original_consumptions AS
SELECT c.* FROM public.owner_cash_source_consumptions c
JOIN public.owner_component_movements m ON m.id=c.consumer_movement_id JOIN fee_scope s ON s.property=m.property_id;
-- Reconstruct ready report caches so the repair must invalidate both the affected
-- October report and its dependent November opening. No financial history changes.
SET LOCAL session_replication_role=replica;
UPDATE public.owner_balance_periods p SET status='ready',stale_at=NULL,stale_reason=NULL FROM fee_scope s WHERE s.property=p.property_id;
SET LOCAL session_replication_role=origin;
-- Snapshot every repair-owned output, including audit and report cache state.
CREATE FUNCTION pg_temp.fee_repair_state() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
  'cash',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.owner_charge_cash_allocations c JOIN fee_scope s ON s.property=c.property_id),
  'sets',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.owner_event_allocation_sets a JOIN fee_scope s ON s.property=a.property_id),
  'movements',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id),
  'consumptions',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.owner_cash_source_consumptions c
    JOIN public.owner_component_movements m ON m.id=c.consumer_movement_id JOIN fee_scope s ON s.property=m.property_id),
  'periods',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.owner_balance_periods p JOIN fee_scope s ON s.property=p.property_id),
  'corrections',(SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.fee_payment_date_corrections f JOIN fee_scope s ON s.property=f.property_id),
  'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.activity_logs a JOIN fee_scope s ON a.entity_id=(s.result->>'correctionId')::uuid)
 );
$$;
SET LOCAL ROLE authenticated;
SELECT public.set_financial_month_lock(org,month_start,true,'Protect October before historical repair') FROM fee_scope;
RESET ROLE;
CREATE TEMP TABLE refused_repair_state AS SELECT pg_temp.fee_repair_state() AS snapshot;
SELECT throws_ok($$SELECT app_private.realign_pilot_fee_reversal((result->>'correctionId')::uuid) FROM fee_scope$$,
 '55000','Financial month is locked','historical repair refuses a locked target October');
SELECT is(pg_temp.fee_repair_state(),snapshot,'locked target refusal leaves all repair outputs unchanged') FROM refused_repair_state;
SET LOCAL ROLE authenticated;
SELECT public.set_financial_month_lock(org,month_start,false,'Release October test lock') FROM fee_scope;
SELECT public.set_financial_month_lock(org,DATE '2025-11-01',true,'Protect November before historical repair') FROM fee_scope;
RESET ROLE;
UPDATE refused_repair_state SET snapshot=pg_temp.fee_repair_state();
SELECT throws_ok($$SELECT app_private.realign_pilot_fee_reversal((result->>'correctionId')::uuid) FROM fee_scope$$,
 '55000','Financial month is locked','historical repair also refuses a locked later source month');
SELECT is(pg_temp.fee_repair_state(),snapshot,'locked source refusal leaves all repair outputs unchanged') FROM refused_repair_state;
SET LOCAL ROLE authenticated;
SELECT public.set_financial_month_lock(org,DATE '2025-11-01',false,'Release November test lock') FROM fee_scope;
RESET ROLE;
SELECT is((SELECT count(*) FROM public.fee_payment_date_corrections f
 WHERE f.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'
 AND encode(extensions.digest(f.id::text,'sha256'),'hex') IN (
 '4af112c162b8bbfd966f107924d823022da5402506043574efe699747f3cc7a1',
 '9a9b53d3521830bbe33ab783a52d998a3003335fe0db46d8cdc605ae263de843')),
 0::bigint,'local fixture contains neither correction pinned by the October 2026 batch');
UPDATE refused_repair_state SET snapshot=pg_temp.fee_repair_state();
SELECT throws_ok($$SELECT app_private.realign_pilot_october_2026_fee_reversals()$$,
 'P0001','pilot_fee_reversal_scope_incomplete','empty operator batch fails closed instead of reporting success');
SELECT is(pg_temp.fee_repair_state(),snapshot,'empty batch refusal leaves synthetic correction and all repair outputs untouched') FROM refused_repair_state;

SELECT ok(app_private.realign_pilot_fee_reversal((result->>'correctionId')::uuid),
 'historical repair appends compensation for the misdated reversal') FROM fee_scope;
SELECT is((SELECT count(*) FROM public.owner_balance_periods p JOIN fee_scope s ON s.property=p.property_id
 WHERE p.month_start IN (DATE '2025-10-01',DATE '2025-11-01') AND p.status='stale'),
 2::bigint,'repair invalidates October and the dependent November report');
SELECT ok(NOT EXISTS (
 SELECT 1 FROM immutable_history old LEFT JOIN (
 SELECT 'cash'::text kind,c.id,to_jsonb(c) payload FROM public.owner_charge_cash_allocations c JOIN fee_scope s ON s.property=c.property_id
 UNION ALL SELECT 'allocation',a.id,to_jsonb(a) FROM public.owner_event_allocation_sets a JOIN fee_scope s ON s.property=a.property_id
 UNION ALL SELECT 'movement',m.id,to_jsonb(m) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
 UNION ALL SELECT 'correction',f.id,to_jsonb(f) FROM public.fee_payment_date_corrections f JOIN fee_scope s ON s.property=f.property_id
 ) current USING(kind,id) WHERE current.payload IS DISTINCT FROM old.payload),
 'repair preserves every original source allocation movement and correction row');
SELECT is((SELECT count(*) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
 WHERE NOT EXISTS (SELECT 1 FROM immutable_history h WHERE h.kind='movement' AND h.id=m.id)),
 4::bigint,'repair appends two dated compensations for each affected component');
SELECT ok(NOT EXISTS (
 SELECT 1 FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
 JOIN public.fee_payment_date_corrections f ON f.id=(s.result->>'correctionId')::uuid
 JOIN public.owner_event_allocation_sets a ON a.source_type='reversal' AND a.source_line_id=f.reversal_allocation_id
 JOIN public.owner_event_owner_allocations own ON own.allocation_set_id=a.id
 WHERE NOT EXISTS (SELECT 1 FROM immutable_history h WHERE h.kind='movement' AND h.id=m.id)
 AND (m.owner_event_owner_allocation_id<>own.id OR m.reversal_of_movement_id IS NULL
 OR (m.event_date,m.signed_amount) NOT IN ((s.raw_date,-70::numeric),(DATE '2025-10-31',70::numeric)))),
 'appended movements retain reversal allocation identity and explicit reversal chains');
SELECT is((SELECT count(*) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
 WHERE m.component='ips_held_owner_cash' AND m.signed_amount>0 AND m.reversal_of_movement_id IS NULL
 AND NOT EXISTS (SELECT 1 FROM immutable_history h WHERE h.kind='movement' AND h.id=m.id)),
 0::bigint,'repair creates no additional spendable cash source');
SELECT is((SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM original_consumptions c),
 (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.owner_cash_source_consumptions c
 JOIN public.owner_component_movements m ON m.id=c.consumer_movement_id JOIN fee_scope s ON s.property=m.property_id),
 'repair neither consumes cash nor rewrites existing reservations');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash' AND m.event_date<=DATE '2025-10-31'),
 630::numeric,'repaired October contains exactly one net fee debit') FROM fee_scope s;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash' AND m.event_date BETWEEN DATE '2025-11-01' AND DATE '2025-11-30'),
 0::numeric,'later November reversal and compensation are neutral') FROM fee_scope s;
SELECT ok(NOT EXISTS (
 SELECT 1 FROM (SELECT event_date,sum(sum(signed_amount)) OVER (ORDER BY event_date) balance
 FROM public.owner_component_movements WHERE property_id=s.property AND component='owner_due_to_ips'
 GROUP BY event_date) running WHERE balance<0),
 'repair removes negative owner due at every reporting date') FROM fee_scope s;
SELECT ok(NOT app_private.realign_pilot_fee_reversal((result->>'correctionId')::uuid),
 'repair retry is an explicit no-op') FROM fee_scope;
SELECT is((SELECT count(*) FROM public.owner_component_movements m JOIN fee_scope s ON s.property=m.property_id
 WHERE NOT EXISTS (SELECT 1 FROM immutable_history h WHERE h.kind='movement' AND h.id=m.id)),
 4::bigint,'repair retry adds no movements');
SELECT ok(NOT has_function_privilege('authenticated','app_private.realign_pilot_fee_reversal(uuid)','EXECUTE')
 AND NOT has_function_privilege('authenticated','app_private.realign_pilot_october_2026_fee_reversals()','EXECUTE')
 AND NOT has_function_privilege('anon','app_private.realign_pilot_october_2026_fee_reversals()','EXECUTE')
 AND NOT has_function_privilege('service_role','app_private.realign_pilot_october_2026_fee_reversals()','EXECUTE')
 AND NOT has_function_privilege('anon','app_private.realign_pilot_fee_reversal(uuid)','EXECUTE')
 AND NOT has_function_privilege('service_role','app_private.realign_pilot_fee_reversal(uuid)','EXECUTE'),
 'historical repair is unavailable to API roles');
SET LOCAL ROLE authenticated;
SELECT is((SELECT sum(l.signed_amount::numeric) FROM public.get_owner_balance_source_ledger(
 s.org,s.property,s.owner_id,'USD',s.month_start,s.month_start) l WHERE l.component='ips_held_owner_cash'),
 630::numeric,'October draft ledger contains the corrected reversal in the same month as the debit') FROM fee_scope s;
SELECT is((SELECT sum(l.signed_amount::numeric) FROM public.get_owner_balance_source_ledger(
 s.org,s.property,s.owner_id,'USD','2025-11-01','2025-11-01') l WHERE l.component='ips_held_owner_cash'),
 0::numeric,'later draft ledger includes only the neutral pair') FROM fee_scope s;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,
 'historical-fee-october-after') FROM fee_scope;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,DATE '2025-11-01',
 'historical-fee-november-after') FROM fee_scope;
SELECT ok(c.opening_amount=630 AND c.closing_amount=630,
 'reprepared November carries repaired October cash without another fee')
FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property AND p.month_start=DATE '2025-11-01'
JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id AND c.component='ips_held_owner_cash';
SELECT is(c.closing_amount,0::numeric,'reprepared October and November owner due is zero')
FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property
JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id AND c.component='owner_due_to_ips';
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
