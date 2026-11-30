BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE carry AS SELECT '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid org,
  gen_random_uuid() maker, gen_random_uuid() reviewer, gen_random_uuid() property, gen_random_uuid() owner,
  gen_random_uuid() unit, (date_trunc('month',current_date)-interval '1 month')::date boundary,
  NULL::uuid initial, NULL::uuid original, NULL::uuid target, NULL::uuid proposal;
GRANT SELECT,UPDATE ON carry TO authenticated;
CREATE TEMP TABLE opening_parts(component public.owner_balance_component PRIMARY KEY, request_id uuid);
INSERT INTO opening_parts(component) VALUES ('owner_due_to_ips'),('ips_due_to_owner'),('security_deposit_custody');
GRANT SELECT,UPDATE ON opening_parts TO authenticated;
INSERT INTO public.organizations(id,name,slug) SELECT org,'Synthetic opening balance','pilot' FROM carry;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,is_anonymous)
SELECT actor,'authenticated','authenticated',actor::text||'@test.invalid','{}','{}',false
FROM carry CROSS JOIN LATERAL unnest(ARRAY[maker,reviewer]) actor;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at,aal) SELECT gen_random_uuid(),id,now(),now(),'aal1' FROM auth.users;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,actor,'super_admin' FROM carry CROSS JOIN LATERAL unnest(ARRAY[maker,reviewer]) actor;
INSERT INTO public.properties(id,organization_id,name,code,property_type,rental_structure,status)
SELECT property,org,'Synthetic property','CARRY-1','apartment','multi_unit','active' FROM carry;
INSERT INTO public.units(id,organization_id,property_id,unit_number,status)
SELECT unit,org,property,'E1','vacant' FROM carry;
INSERT INTO public.people(id,organization_id,display_name) SELECT owner,org,'Synthetic owner' FROM carry;
INSERT INTO public.person_roles(organization_id,person_id,role,status) SELECT org,owner,'owner','active' FROM carry;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT org,property,owner,100,true,boundary FROM carry;
INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
SELECT org,1,'frozen',boundary FROM carry;
UPDATE app_private.financial_write_controls SET status='open' WHERE organization_id=(SELECT org FROM carry);
CREATE FUNCTION pg_temp.sign_in(actor uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','aud','authenticated',
    'is_anonymous',false,'session_id',id,'exp',extract(epoch FROM now()+interval '1 hour')::bigint)::text,true)
  FROM auth.sessions WHERE user_id=actor;
$$;
SELECT set_config('request.headers','{"x-nestory-financial-generation":"1"}',true);
SELECT pg_temp.sign_in(maker) FROM carry;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
UPDATE carry SET initial=(public.submit_owner_opening_balance(org,property,owner,'USD',boundary,'ips_held_owner_cash',
  0,'Original cash cutover','Reviewed original balance',NULL,repeat('1',64),NULL,'carry-initial')->>'request_id')::uuid;
UPDATE opening_parts SET request_id=(SELECT (public.submit_owner_opening_balance(org,property,owner,'USD',boundary,component,
  0,'Original balance','Reviewed original balance',NULL,repeat('1',64),NULL,'carry-initial-'||component::text)->>'request_id')::uuid FROM carry);
RESET ROLE; RESET SESSION AUTHORIZATION;
SELECT pg_temp.sign_in(reviewer) FROM carry;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT public.review_owner_opening_balance(org,initial,'approve','Reviewed source','carry-approve-initial') FROM carry;
SELECT public.review_owner_opening_balance(org,request_id,'approve','Reviewed source','carry-approve-'||component::text) FROM carry CROSS JOIN opening_parts;
UPDATE carry SET target=(SELECT id FROM public.owner_opening_balance_entries WHERE request_id=carry.initial);
RESET ROLE; RESET SESSION AUTHORIZATION;
SELECT pg_temp.sign_in(maker) FROM carry;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
UPDATE carry SET original=(public.record_owner_contribution(org,property,owner,'USD',boundary,615.38,
  'Prior month balance','carry-record-original',unit)->>'owner_cash_event_id')::uuid;
SELECT public.record_owner_distribution(org,property,owner,'USD',230,boundary+14,'Synthetic paid settlement','carry-used') FROM carry;
SELECT throws_like($$SELECT public.void_owner_contribution(org,original,'Ordinary cancellation','carry-ordinary-void') FROM carry$$,
  'dependent_owner_cash:%','already used cash cannot be cancelled');
SELECT public.record_owner_contribution(org,property,owner,'USD',boundary+1,600,
  'Separate funding after cutover','carry-later-funding',unit) FROM carry;
RESET ROLE; RESET SESSION AUTHORIZATION;
SET LOCAL ROLE postgres;
-- A previously recorded payout that the canonical cash correction must reconcile.
INSERT INTO public.property_withdrawals(organization_id,property_id,owner_person_id,withdrawal_date,amount,currency,reference,idempotency_key,created_by)
SELECT org,property,owner,boundary+16,600,'USD','Historical payout','carry-pending-withdrawal',maker FROM carry;
RESET ROLE;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.submit_owner_opening_balance_correction(org,target,1230.76,'Review carried cash',
  'urn:nestory:owner-contribution:'||original,NULL,repeat('2',64),NULL,'carry-bad-amount') FROM carry$$,
  '23514','owner_carryover_source_changed','the existing cash amount cannot be counted twice');
UPDATE carry SET proposal=(public.submit_owner_opening_balance_correction(org,target,615.38,'Cash held before cutover',
  'urn:nestory:owner-contribution:'||original,NULL,repeat('2',64),NULL,'carry-propose')->>'request_id')::uuid;
SELECT is((SELECT count(*) FROM public.pilot_owner_opening_activity),0::bigint,'submitted requests do not change the books');
SELECT throws_ok($$SELECT public.review_owner_opening_balance(org,proposal,'approve','Same actor','carry-self') FROM carry$$,
 NULL,NULL,'a correction requires a different reviewer');
RESET ROLE; RESET SESSION AUTHORIZATION;
SELECT pg_temp.sign_in(reviewer) FROM carry;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT public.review_owner_opening_balance(org,proposal,'approve','Reviewed the prior month balance','carry-final') FROM carry;
SELECT is((SELECT sum(amount) FROM public.owner_cash_events WHERE id=(SELECT original FROM carry) OR reversal_of_id=(SELECT original FROM carry)),
  0::numeric,'the reclassified contribution nets to zero');
SELECT is((SELECT sum(amount) FROM public.pilot_owner_opening_activity WHERE unit_id=(SELECT unit FROM carry)),
  615.38::numeric,'the reviewed first-day cash belongs to the selected unit');
SELECT is((SELECT running_balance FROM public.property_finance_positions WHERE property_id=(SELECT property FROM carry)),
  385.38::numeric,'the paid settlement still reduces cash held');
SELECT is((SELECT sum(balance_effect) FROM public.property_account_entries WHERE property_id=(SELECT property FROM carry)),
  385.38::numeric,'the closing balance includes the opening and settlement once');
SELECT public.review_owner_opening_balance(org,proposal,'approve','Reviewed the prior month balance','carry-final') FROM carry;
SELECT is((SELECT count(*) FROM public.owner_cash_events WHERE reversal_of_id=(SELECT original FROM carry)),1::bigint,'retry cannot reverse the contribution twice');
SELECT throws_ok($$SELECT public.record_owner_distribution(org,property,owner,'USD',400,boundary+16,'Over available cash','carry-over-capacity') FROM carry$$,
  '23514',NULL,'cannot spend the same reserved cash again');
RESET ROLE; RESET SESSION AUTHORIZATION;
-- A historical cash source still waiting to be assigned to the owner account.
SET LOCAL ROLE postgres;
SELECT set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
INSERT INTO public.owner_cash_events(organization_id,property_id,owner_person_id,unit_id,currency,event_type,event_date,amount,reason,idempotency_key,payload_hash,created_by)
SELECT org,property,owner,unit,'USD','owner_contribution',boundary+17,25,'Separate contribution','carry-pending',repeat('a',64),maker FROM carry;
SELECT set_config('app.owner_balance_write_context','',true);
RESET ROLE;
SET SESSION AUTHORIZATION authenticator;
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM carry CROSS JOIN LATERAL public.get_owner_event_allocation_queue(org,property,'USD',boundary,boundary+27)
   WHERE allocation_state='pending' AND allocation_set_id IS NULL),1::bigint,'existing unassigned cash is visible before preparation');
SELECT throws_ok($$SELECT public.prepare_pilot_owner_statement_draft(org,property,gen_random_uuid(),boundary,'wrong-owner') FROM carry$$,
  '22023','owner_statement_draft_scope_invalid','cannot prepare a statement for a different owner');
SELECT throws_ok($$SELECT public.prepare_pilot_owner_statement_draft(gen_random_uuid(),property,owner,boundary,'wrong-organization') FROM carry$$,
  '42501','owner_balance_generation_forbidden','draft preparation is scoped to Pilot');
SELECT throws_ok($$SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,(boundary+interval '2 months')::date,'future-period') FROM carry$$,
  '22023','owner_statement_draft_month_invalid','a future month cannot be prepared');
SELECT is((SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,boundary,'carry-first-draft')->>'status' FROM carry),
  'ready','the owner can review an open-month draft');
SELECT is((SELECT public.prepare_pilot_owner_statement_draft(org,property,owner,boundary,'carry-first-draft')->>'status' FROM carry),
  'ready','reopening the draft is safe');
SELECT is((SELECT count(*) FROM public.owner_balance_periods WHERE month_start=(SELECT boundary FROM carry)),1::bigint,'only one monthly owner period is prepared');
SELECT is((SELECT count(*) FROM public.owner_statement_publications),0::bigint,'preparing a draft does not issue an owner statement');
SELECT is((SELECT count(*) FROM public.financial_month_locks WHERE organization_id=(SELECT org FROM carry) AND is_locked),0::bigint,'the financial month stays open');
SELECT is((SELECT count(*) FROM carry CROSS JOIN LATERAL public.get_owner_event_allocation_queue(org,property,'USD',boundary,boundary+27)
  WHERE allocation_state='pending' AND allocation_set_id IS NULL),0::bigint,'preparation resolves the pending cash source');
RESET ROLE; RESET SESSION AUTHORIZATION;
SELECT is((SELECT sum(consumed_amount) FROM app_private.owner_carryover_cash_reservations WHERE source_opening_entry_id IS NOT NULL),
  615.38::numeric,'an opening can only fund its available balance while reconciling historical payouts');
SELECT is((SELECT sum(c.consumed_amount) FROM public.owner_cash_source_consumptions c JOIN public.owner_component_movements m
  ON m.id=c.source_movement_id AND m.organization_id=c.organization_id JOIN public.owner_event_owner_allocations a
  ON a.id=m.owner_event_owner_allocation_id AND a.organization_id=m.organization_id JOIN public.owner_event_allocation_sets s
  ON s.id=a.allocation_set_id AND s.organization_id=a.organization_id WHERE s.source_line_id=(SELECT original FROM carry)),
  230::numeric,'the original reservation is retained for audit');
SELECT * FROM finish();
ROLLBACK;
