BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE adj_scope AS SELECT
 gen_random_uuid() AS org, gen_random_uuid() AS admin, gen_random_uuid() AS reviewer, gen_random_uuid() AS manager,
 gen_random_uuid() AS property, gen_random_uuid() AS owner,
 (date_trunc('month',current_date)-interval '2 months')::date AS month_start,
 NULL::uuid AS contribution, NULL::uuid AS minus_id, NULL::uuid AS plus_id, NULL::uuid AS edited_id,
 NULL::jsonb AS result;
GRANT ALL ON adj_scope TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT admin,'authenticated','authenticated','adj-admin@test.invalid','{}'::jsonb,'{}'::jsonb FROM adj_scope
UNION ALL SELECT reviewer,'authenticated','authenticated','adj-reviewer@test.invalid','{}'::jsonb,'{}'::jsonb FROM adj_scope
UNION ALL SELECT manager,'authenticated','authenticated','adj-manager@test.invalid','{}'::jsonb,'{}'::jsonb FROM adj_scope;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Adjustment test','owner-adjustment-test' FROM adj_scope;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,admin,'super_admin' FROM adj_scope UNION ALL SELECT org,reviewer,'super_admin' FROM adj_scope
UNION ALL SELECT org,manager,'finance_manager' FROM adj_scope;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Adjustment property','ADJ-1','Apartment' FROM adj_scope;
INSERT INTO public.people(id,organization_id,display_name) SELECT owner,org,'Adjustment owner' FROM adj_scope;
INSERT INTO public.person_roles(organization_id,person_id,role,status) SELECT org,owner,'owner','active' FROM adj_scope;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,started_on,is_primary)
SELECT org,property,owner,100,month_start-365,true FROM adj_scope;

SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM adj_scope),true);
SET LOCAL ROLE authenticated;
SELECT public.submit_owner_opening_balance(s.org,s.property,s.owner,'USD',s.month_start,
 c::public.owner_balance_component,0,'Known zero opening for adjustment test','Reviewed source evidence',NULL,repeat('a',64),NULL,'adj-opening-'||c)
 FROM adj_scope s CROSS JOIN unnest(ARRAY['ips_held_owner_cash','owner_due_to_ips','ips_due_to_owner','security_deposit_custody']) c;
SELECT set_config('request.jwt.claim.sub',(SELECT reviewer::text FROM adj_scope),true);
SELECT public.review_owner_opening_balance(r.organization_id,r.id,'approve','Verified opening','adj-review-'||r.component::text)
 FROM public.owner_opening_balance_requests r,adj_scope s WHERE r.organization_id=s.org;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM adj_scope),true);
UPDATE adj_scope SET contribution=(public.record_owner_contribution(org,property,owner,'USD',month_start+4,300,'Owner paid in','adj-contribution-1')->>'owner_cash_event_id')::uuid;
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',month_start,'adj-before')->>'status' FROM adj_scope),'ready','month is ready before any adjustment');

-- Only a Super Admin can adjust.
SELECT set_config('request.jwt.claim.sub',(SELECT manager::text FROM adj_scope),true);
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+9,-500,'Excel balance','adj-manager-try') FROM adj_scope$$,
 '42501',NULL,'finance manager cannot add a balance adjustment');
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM adj_scope),true);
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,current_date+40,-5,'Future day','adj-future') FROM adj_scope$$,
 '22023','owner_balance_adjustment_date_in_future','future date is refused');
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+9,0,'Zero','adj-zero') FROM adj_scope$$,
 '22023','owner_balance_adjustment_amount_invalid','zero amount is refused');

-- Minus 500 when the owner has 300 cash: 300 from cash, 200 owed to IPS.
UPDATE adj_scope SET result=public.record_owner_balance_adjustment(org,property,owner,month_start+9,-500,'Excel balance end of month','adj-minus-500');
UPDATE adj_scope SET minus_id=(result->>'adjustment_id')::uuid;
SELECT is((SELECT jsonb_build_array(result->>'owner_cash',result->>'owed_to_ips',result->>'status') FROM adj_scope),'["-300.00", "200.00", "recorded"]'::jsonb,'minus takes free cash first and the rest is owed');
SELECT is((SELECT sum(r.consumed_amount) FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.organization_id=r.organization_id AND m.id=r.consumer_movement_id
 JOIN adj_scope s ON s.org=m.organization_id AND m.property_id=s.property AND m.owner_person_id=s.owner
 WHERE m.signed_amount=-300),300::numeric,'only the cash portion reserves actual funding');
SELECT is((SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+9,-500,'Excel balance end of month','adj-minus-500')->>'adjustment_id' FROM adj_scope),
 (SELECT minus_id::text FROM adj_scope),'exact retry returns the same adjustment');
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+9,-400,'Other amount','adj-minus-500') FROM adj_scope$$,
 '22023','idempotency_key_reused','same key with other details is refused');
SELECT is((SELECT status FROM public.owner_balance_periods p,adj_scope s WHERE p.organization_id=s.org AND p.month_start=s.month_start),'stale','open month becomes stale after an adjustment');

-- Plus 150 pays down what the minus left owed before adding cash.
UPDATE adj_scope SET result=public.record_owner_balance_adjustment(org,property,owner,month_start+11,150,'Owner settled part','adj-plus-150');
UPDATE adj_scope SET plus_id=(result->>'adjustment_id')::uuid;
SELECT is((SELECT jsonb_build_array(result->>'owner_cash',result->>'owed_to_ips') FROM adj_scope),'["0.00", "-150.00"]'::jsonb,'plus pays down adjustment debt first');

SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',month_start,'adj-after')->>'status' FROM adj_scope),'ready','month is ready again with adjustments');
SELECT is((SELECT jsonb_object_agg(l.component,l.closing_amount) FROM adj_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',s.month_start,s.month_start) l
 WHERE l.component IN ('ips_held_owner_cash','owner_due_to_ips')),'{"owner_due_to_ips": "50.00", "ips_held_owner_cash": "0.00"}'::jsonb,'balance is 300 - 500 + 150 = -50, shown as owed');
SELECT is((SELECT count(*) FROM adj_scope s CROSS JOIN LATERAL public.get_owner_event_allocation_queue(s.org,s.property,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date) q
 WHERE q.source_type='owner_balance_adjustment' AND q.allocation_state='allocated'),2::bigint,'both adjustments are allocated sources of the month');
RESET ROLE;
SELECT is((SELECT app_private.owner_statement_source_description(s.org,a.id) FROM public.owner_event_allocation_sets a,adj_scope s
 WHERE a.organization_id=s.org AND a.source_line_id=s.minus_id),'Balance adjustment: Excel balance end of month','statement line shows the reason');
SELECT throws_ok($$UPDATE public.owner_balance_adjustments SET reason='changed' WHERE organization_id=(SELECT org FROM adj_scope)$$,
 '42501',NULL,'adjustment history is immutable');
SET LOCAL ROLE authenticated;

-- Remove the minus on its original date: owner gets the 500 back.
UPDATE adj_scope SET result=public.remove_owner_balance_adjustment(org,minus_id,'Entered by mistake','adj-remove-minus');
SELECT is((SELECT jsonb_build_array(result->'removed'->>'owner_cash',result->'removed'->>'owed_to_ips',result->'removed'->>'date') FROM adj_scope),
 (SELECT jsonb_build_array('450.00','-50.00',(month_start+9)::text) FROM adj_scope),'removal posts the opposite on the original date');
SELECT throws_ok($$SELECT public.remove_owner_balance_adjustment(org,minus_id,'Again','adj-remove-again') FROM adj_scope$$,
 '23505','owner_balance_adjustment_already_removed','an adjustment can be removed once');

-- Edit the plus 150 to plus 100 on a later day.
UPDATE adj_scope SET result=public.correct_owner_balance_adjustment(org,plus_id,month_start+14,100,'Owner settled less','adj-edit-plus');
SELECT is((SELECT result->>'status' FROM adj_scope),'edited','edit removes and adds in one step');
SELECT is((SELECT public.correct_owner_balance_adjustment(org,plus_id,month_start+14,100,'Owner settled less','adj-edit-plus')->>'adjustment_id' FROM adj_scope),
 (SELECT result->>'adjustment_id' FROM adj_scope),'edit replay identifies the replacement, not its removal');
SELECT is((SELECT corrects_id FROM public.owner_balance_adjustments a,adj_scope s WHERE a.id=(s.result->>'adjustment_id')::uuid),
 (SELECT plus_id FROM adj_scope),'replacement points to the edited adjustment');
SELECT is((SELECT public.generate_owner_balance_period(org,property,owner,'USD',month_start,'adj-final')->>'status' FROM adj_scope),'ready','month is ready after remove and edit');
SELECT is((SELECT jsonb_object_agg(l.component,l.closing_amount) FROM adj_scope s CROSS JOIN LATERAL public.get_owner_balance_ledger(s.org,s.property,s.owner,'USD',s.month_start,s.month_start) l
 WHERE l.component IN ('ips_held_owner_cash','owner_due_to_ips')),'{"owner_due_to_ips": "0.00", "ips_held_owner_cash": "400.00"}'::jsonb,'balance is 300 + 100 after remove and edit');
SELECT is((SELECT count(*) FROM public.owner_component_movements m,adj_scope s WHERE m.organization_id=s.org AND m.signed_amount<0 AND m.component='ips_held_owner_cash'
 AND m.event_date>current_date),0::bigint,'no movement lands in the future');

SAVEPOINT next_month;
UPDATE adj_scope SET edited_id=(result->>'adjustment_id')::uuid;
SELECT is((SELECT public.correct_owner_balance_adjustment(org,edited_id,(month_start+interval '1 month')::date,90,
 repeat('a',500),'adj-cross-month')->>'status' FROM adj_scope),'edited','cross-month edit accepts the full reason length');
ROLLBACK TO next_month;

SAVEPOINT old_session;
RESET ROLE;
INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
 SELECT org,1,'frozen',month_start-365 FROM adj_scope ON CONFLICT(organization_id) DO NOTHING;
UPDATE app_private.financial_write_controls SET status='open' WHERE organization_id=(SELECT org FROM adj_scope);
SELECT set_config('request.headers','{}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+9,-500,
 'Excel balance end of month','adj-minus-500') FROM adj_scope$$,'22023','financial_generation_required',
 'replaying an adjustment still requires a current financial session');
SELECT throws_ok($$SELECT public.correct_owner_balance_adjustment(org,plus_id,month_start+14,100,
 'Owner settled less','adj-edit-plus') FROM adj_scope$$,'22023','financial_generation_required',
 'replaying an edit also checks the financial session');
ROLLBACK TO old_session;

-- A locked month is refused.
RESET ROLE;
INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,month_start,true,'Closed month',admin FROM adj_scope;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.record_owner_balance_adjustment(org,property,owner,month_start+3,-10,'Locked month','adj-locked') FROM adj_scope$$,
 NULL,NULL,'a locked month is refused');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
