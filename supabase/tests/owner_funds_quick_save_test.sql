BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES('ef190000-0000-4000-8000-000000000010','authenticated','authenticated',
 'owner-funds-save@test.invalid','{"provider":"email","providers":["email"]}','{}');
INSERT INTO public.organizations(id,name,slug)
VALUES('752a87b8-bd04-4a45-9cb8-00687af66e73','Owner date test','owner-funds-save-test');
INSERT INTO public.organization_members(organization_id,user_id,role)
VALUES('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000010','super_admin');
INSERT INTO public.people(id,organization_id,display_name)
VALUES('ef190000-0000-4000-8000-000000000003','752a87b8-bd04-4a45-9cb8-00687af66e73','Owner test');
INSERT INTO public.person_roles(organization_id,person_id,role,status)
VALUES('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000003','owner','active');
INSERT INTO public.organization_branches(id,organization_id,name,code,status) VALUES
 ('ef190000-0000-4000-8000-000000000020','752a87b8-bd04-4a45-9cb8-00687af66e73','Open target','CORRECT-OPEN','active'),
 ('ef190000-0000-4000-8000-000000000021','752a87b8-bd04-4a45-9cb8-00687af66e73','Locked other','CORRECT-LOCKED','active');
SELECT set_config('app.property_branch_assignment_context',(SELECT capability_token FROM app_private.property_branch_assignment_context_capability WHERE singleton),true);
INSERT INTO public.properties(id,organization_id,name,code,property_type,branch_id)
VALUES('ef190000-0000-4000-8000-000000000002','752a87b8-bd04-4a45-9cb8-00687af66e73','Test property','CONTRIB-CORRECTION','Apartment','ef190000-0000-4000-8000-000000000020');
SELECT set_config('app.property_branch_assignment_context','',true);
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,started_on,is_primary)
VALUES('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002',
 'ef190000-0000-4000-8000-000000000003',100,current_date-365,true);
CREATE TEMP TABLE owner_date_state(original jsonb, later jsonb, corrected jsonb);
INSERT INTO owner_date_state DEFAULT VALUES;
GRANT ALL ON owner_date_state TO authenticated;
SELECT set_config('request.jwt.claim.sub','ef190000-0000-4000-8000-000000000010',true);
INSERT INTO public.units(id,organization_id,property_id,unit_number) VALUES ('ef190000-0000-4000-8000-000000000040','752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','8F-D2');
SET LOCAL ROLE authenticated;

-- A save is one authenticated database transaction. No separate allocation call.
UPDATE owner_date_state SET original=public.record_owner_contribution_checked(
 '752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002',
 'ef190000-0000-4000-8000-000000000003','USD',current_date-10,1000,'Bank reference',
 'funds-original','ef190000-0000-4000-8000-000000000040');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash'),1000::numeric,'add allocates exactly once');
SELECT is(public.record_owner_contribution_checked('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',current_date-10,1000,'Bank reference','funds-original','ef190000-0000-4000-8000-000000000040')-'status',(SELECT original-'status' FROM owner_date_state),'add retry returns same financial receipt');
SELECT throws_ok($$SELECT public.record_owner_contribution_checked('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',current_date-10,1000,'Another reference','funds-duplicate',NULL)$$,'23505','owner_contribution_duplicate','different key and unit cannot double count same receipt');
SELECT throws_ok($$SELECT public.record_owner_contribution_checked('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',current_date-10,1001,'Bank reference','funds-original','ef190000-0000-4000-8000-000000000040')$$,'22023',NULL,'add key cannot be reused with changed payload');
RESET ROLE;
CREATE FUNCTION pg_temp.save_fund(id uuid, day date, amount numeric, expected numeric, expected_day date, key text)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.correct_owner_contribution_for_review('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003',id,day,amount,expected,expected_day,'Correct bank statement',key);
$$;
SELECT ok(NOT has_function_privilege('anon','public.correct_owner_contribution_for_review(uuid,uuid,uuid,uuid,date,numeric,numeric,date,text,text)','EXECUTE'),'anonymous callers cannot execute review correction');
SELECT ok(NOT has_function_privilege('service_role','public.record_owner_contribution_checked(uuid,uuid,uuid,public.currency_code,date,numeric,text,text,uuid)','EXECUTE'),'service role cannot execute checked receipt command');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_owner_contribution_for_review('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000099','ef190000-0000-4000-8000-000000000003',(original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'Correct bank statement','funds-wrong-property') FROM owner_date_state$$,'42501',NULL,'correction cannot escape the selected property');
SELECT throws_ok($$SELECT public.correct_owner_contribution_for_review('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000099',(original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'Correct bank statement','funds-wrong-owner') FROM owner_date_state$$,'42501',NULL,'correction cannot escape the selected owner');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,0,1000,current_date-10,'funds-zero') FROM owner_date_state$$,'22023',NULL,'zero correction rejected');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900.005,1000,current_date-10,'funds-cents') FROM owner_date_state$$,'22023',NULL,'fractional cents rejected');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date+2,900,1000,current_date-10,'funds-future') FROM owner_date_state$$,'22023',NULL,'future correction rejected');
RESET ROLE;
-- Fail after reversal insertion to prove the whole edit rolls back.
CREATE FUNCTION pg_temp.reject_fund_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.corrects_event_id IS NOT NULL AND current_setting('test.reject_fund',true)='yes' THEN
  RAISE EXCEPTION 'replacement rejected' USING ERRCODE='PFT01';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER reject_fund_replacement BEFORE INSERT ON public.owner_cash_events FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_fund_replacement();
SET LOCAL ROLE authenticated;
SELECT set_config('test.reject_fund','yes',true);
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'funds-edit-fail') FROM owner_date_state$$,'PFT01','replacement rejected','replacement failure rolls back the edit');
SELECT is((SELECT count(*) FROM public.owner_cash_events WHERE property_id='ef190000-0000-4000-8000-000000000002'),1::bigint,'failed edit leaves no reversal or replacement');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash'),1000::numeric,'failed edit preserves allocated cash');
SELECT set_config('test.reject_fund','no',true);
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,999,current_date-10,'funds-stale-amt') FROM owner_date_state$$,'40001','owner_contribution_changed','stale displayed amount cannot overwrite');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-11,'funds-stale-day') FROM owner_date_state$$,'40001','owner_contribution_changed','stale displayed date cannot overwrite');
UPDATE owner_date_state SET corrected=pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'funds-edit-fail');
SELECT is((SELECT public.correct_owner_contribution_for_review('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003',(original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'Correct bank statement','funds-edit-fail') FROM owner_date_state),(SELECT corrected FROM owner_date_state),'failed key remains retryable and success replays exact receipt');
SELECT is((SELECT count(*) FROM public.owner_cash_events WHERE property_id='ef190000-0000-4000-8000-000000000002'),3::bigint,'one edit creates only a reversal and replacement');
SELECT is((SELECT amount FROM public.owner_cash_events WHERE id=(SELECT (original->>'owner_cash_event_id')::uuid FROM owner_date_state)),1000::numeric,'original amount remains immutable');
SELECT is((SELECT reference FROM public.owner_cash_events WHERE id=(SELECT (corrected->>'replacementId')::uuid FROM owner_date_state)),(SELECT coalesce(reference,reason) FROM public.owner_cash_events WHERE id=(SELECT (original->>'owner_cash_event_id')::uuid FROM owner_date_state)),'edit preserves owner-facing reference');
SELECT is((SELECT count(*) FROM public.owner_cash_events WHERE property_id='ef190000-0000-4000-8000-000000000002' AND unit_id='ef190000-0000-4000-8000-000000000040'),3::bigint,'edit preserves unit through reversal and replacement');
SELECT is((SELECT sum(balance_effect) FROM public.property_account_entries WHERE property_id='ef190000-0000-4000-8000-000000000002'),900::numeric,'register nets to edited amount');
SELECT is((SELECT running_balance FROM public.property_finance_positions WHERE property_id='ef190000-0000-4000-8000-000000000002'),900::numeric,'property report matches edited amount');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash' AND event_date=current_date-10),0::numeric,'old date nets to zero');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash' AND event_date=current_date-9),900::numeric,'new date reports replacement cash');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-8,950,1000,current_date-10,'funds-edit-twice') FROM owner_date_state$$,'23514','owner_contribution_already_reversed','old receipt cannot be edited twice');
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,901,1000,current_date-10,'funds-edit-fail') FROM owner_date_state$$,'22023',NULL,'edit key rejects changed payload');
SELECT public.set_financial_month_lock('752a87b8-bd04-4a45-9cb8-00687af66e73',current_date-9,true,'Protect test month');
SELECT throws_ok($$SELECT pg_temp.save_fund((corrected->>'replacementId')::uuid,current_date-9,950,900,current_date-9,'funds-locked') FROM owner_date_state$$,'55000','Financial month is locked','locked month blocks edit');
SELECT public.set_financial_month_lock('752a87b8-bd04-4a45-9cb8-00687af66e73',current_date-9,false,'Release test month');
UPDATE owner_date_state SET later=public.record_owner_distribution('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',100,current_date,'Used contribution','funds-consumer');
SELECT throws_like($$SELECT pg_temp.save_fund((corrected->>'replacementId')::uuid,current_date-9,950,900,current_date-9,'funds-consumed') FROM owner_date_state$$,'dependent_owner_cash:%','consumed contribution cannot be edited');
SELECT is((SELECT count(*) FROM public.owner_cash_events WHERE property_id='ef190000-0000-4000-8000-000000000002'),3::bigint,'locked and consumed failures leave history intact');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash'),800::numeric,'failed edits preserve remaining cash');
-- Pending cash deductions must not be swept into this unrelated receipt save.
RESET ROLE;
INSERT INTO public.property_withdrawals(id,organization_id,property_id,owner_person_id,withdrawal_date,amount,currency,reference,idempotency_key,created_by)
VALUES('ef190000-0000-4000-8000-000000000050','752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003',current_date-2,5000,'USD','Unassigned deduction','funds-pending-deduction','ef190000-0000-4000-8000-000000000010');
SET LOCAL ROLE authenticated;
UPDATE owner_date_state SET later=public.record_owner_contribution_checked('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',current_date-3,2000,'New bank receipt','funds-pending-add',NULL);
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash'),2800::numeric,'add succeeds despite larger unassigned deduction');
SELECT throws_ok($$SELECT pg_temp.save_fund((later->>'owner_cash_event_id')::uuid,current_date-9,900,2000,current_date-3,'funds-edit-duplicate') FROM owner_date_state$$,'23505','owner_contribution_duplicate','editing into an existing receipt is rejected');
UPDATE owner_date_state SET later=pg_temp.save_fund((later->>'owner_cash_event_id')::uuid,current_date-4,2100,2000,current_date-3,'funds-pending-edit');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE property_id='ef190000-0000-4000-8000-000000000002' AND component='ips_held_owner_cash'),2900::numeric,'edit succeeds despite larger unassigned deduction');
SELECT is((SELECT count(*) FROM public.get_owner_event_allocation_queue('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','USD',DATE '0001-01-01',DATE '9999-12-31') WHERE source_line_id='ef190000-0000-4000-8000-000000000050' AND allocation_state='pending' AND allocation_set_id IS NULL),1::bigint,'unrelated deduction remains unassigned after add and edit');
SELECT set_config('request.jwt.claim.sub','ef190000-0000-4000-8000-000000000099',true);
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'funds-edit-fail') FROM owner_date_state$$,'42501',NULL,'unauthorized edit replay is rejected');
SELECT throws_ok($$SELECT public.record_owner_contribution_checked('752a87b8-bd04-4a45-9cb8-00687af66e73','ef190000-0000-4000-8000-000000000002','ef190000-0000-4000-8000-000000000003','USD',current_date-10,1000,'Bank reference','funds-original','ef190000-0000-4000-8000-000000000040')$$,'42501',NULL,'unauthorized add replay is rejected');
RESET ROLE;
INSERT INTO app_private.privileged_email_step_up_policies(organization_id,enforcement_enabled,enabled_at,enabled_by)
VALUES('752a87b8-bd04-4a45-9cb8-00687af66e73',true,now(),'ef190000-0000-4000-8000-000000000010');
SELECT set_config('request.jwt.claim.sub','ef190000-0000-4000-8000-000000000010',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.save_fund((original->>'owner_cash_event_id')::uuid,current_date-9,900,1000,current_date-10,'funds-edit-fail') FROM owner_date_state$$,'42501','privileged_email_step_up_required','step up checked before successful edit replay');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
