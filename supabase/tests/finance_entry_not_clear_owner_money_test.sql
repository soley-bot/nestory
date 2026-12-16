BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic deposit activity, money from the owner and a payment to the owner.
CREATE TEMP TABLE money_scope AS SELECT
  'c0130000-0000-4000-8000-000000000001'::uuid AS org,
  'c0130000-0000-4000-8000-000000000011'::uuid AS admin,
  'c0130000-0000-4000-8000-000000000013'::uuid AS payments_staff,
  gen_random_uuid() AS staff_role, gen_random_uuid() AS branch,
  gen_random_uuid() AS property, gen_random_uuid() AS unit, gen_random_uuid() AS tenant, gen_random_uuid() AS owner,
  gen_random_uuid() AS lease, gen_random_uuid() AS deposit,
  gen_random_uuid() AS deposit_received, gen_random_uuid() AS deposit_reversed, gen_random_uuid() AS deposit_kept,
  gen_random_uuid() AS contribution, gen_random_uuid() AS corrected_contribution, gen_random_uuid() AS replacement_contribution,
  gen_random_uuid() AS payout, gen_random_uuid() AS reversed_payout,
  (date_trunc('month', current_date) - interval '2 months')::date AS month_start;
GRANT SELECT ON money_scope TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
SELECT admin, 'authenticated', 'authenticated', 'money-admin@test.invalid', '{}'::jsonb, '{}'::jsonb FROM money_scope
UNION ALL SELECT payments_staff, 'authenticated', 'authenticated', 'money-staff@test.invalid', '{}'::jsonb, '{}'::jsonb FROM money_scope;
INSERT INTO public.organizations(id, name, slug) SELECT org, 'Money flag fixture', 'money-flag-fixture' FROM money_scope;
INSERT INTO public.organization_members(organization_id, user_id, role) SELECT org, admin, 'super_admin' FROM money_scope;
INSERT INTO public.organization_authorization_states(organization_id, ordinary_access_enabled) SELECT org, true FROM money_scope;
-- Staff who can record payments but cannot change lease deposits.
INSERT INTO public.organization_roles(id, organization_id, name, created_by, updated_by)
SELECT staff_role, org, 'Money payments staff', admin, admin FROM money_scope;
INSERT INTO public.organization_role_permissions(organization_id, role_id, permission_key, granted_by)
SELECT org, staff_role, permission::public.organization_permission_key, admin
FROM money_scope, unnest(ARRAY['finance.view', 'finance.record_payments']) AS permission;
INSERT INTO public.organization_branches(id, organization_id, name, code, status)
SELECT branch, org, 'Money branch', 'MONEY-B1', 'active' FROM money_scope;
INSERT INTO public.organization_members(organization_id, user_id, role, branch_id, custom_role_id)
SELECT org, payments_staff, 'custom', branch, staff_role FROM money_scope;
INSERT INTO public.properties(id, organization_id, name, code, property_type, branch_id)
SELECT property, org, 'Money flag fixture', 'MONEY-1', 'apartment', branch FROM money_scope;
INSERT INTO public.units(id, organization_id, property_id, unit_number) SELECT unit, org, property, 'C-301' FROM money_scope;
INSERT INTO public.people(id, organization_id, display_name) SELECT tenant, org, 'Synthetic tenant' FROM money_scope
UNION ALL SELECT owner, org, 'Synthetic owner' FROM money_scope;
INSERT INTO public.leases(id, organization_id, property_id, unit_id, primary_tenant_person_id)
SELECT lease, org, property, unit, tenant FROM money_scope;
INSERT INTO public.lease_deposits(id, organization_id, lease_id, amount, currency) SELECT deposit, org, lease, 800, 'USD'::public.currency_code FROM money_scope;
INSERT INTO public.lease_deposit_events(id, organization_id, property_id, lease_deposit_id, event_type, event_date, amount, created_by, reference)
SELECT deposit_received, org, property, deposit, 'received', month_start, 800, admin, 'Opening amount. Not clear: when received?' FROM money_scope
UNION ALL SELECT deposit_reversed, org, property, deposit, 'received', month_start, 50, admin, 'Old entry. Not clear: duplicate?' FROM money_scope
UNION ALL SELECT deposit_kept, org, property, deposit, 'retained', month_start + 14, 100, admin, 'Kept. Not clear: check this' FROM money_scope;
INSERT INTO public.lease_deposit_events(organization_id, property_id, lease_deposit_id, event_type, event_date, amount, created_by, reversal_of_id)
SELECT org, property, deposit, 'reversed', month_start, 50, admin, deposit_reversed FROM money_scope;
INSERT INTO public.owner_cash_events(id, organization_id, property_id, owner_person_id, currency, event_type, event_date, amount,
  reason, idempotency_key, payload_hash, created_by, unit_id)
SELECT contribution, org, property, owner, 'USD'::public.currency_code, 'owner_contribution', month_start, 120, 'Owner topped up', 'money-flag-1', repeat('a', 64), admin, unit FROM money_scope
UNION ALL SELECT corrected_contribution, org, property, owner, 'USD'::public.currency_code, 'owner_contribution', month_start, 30, 'Wrong amount', 'money-flag-2', repeat('b', 64), admin, NULL FROM money_scope;
INSERT INTO public.owner_cash_events(id, organization_id, property_id, owner_person_id, currency, event_type, event_date, amount,
  reason, idempotency_key, payload_hash, created_by, corrects_event_id)
SELECT replacement_contribution, org, property, owner, 'USD'::public.currency_code, 'owner_contribution', month_start, 35, 'Right amount', 'money-flag-3', repeat('c', 64), admin, corrected_contribution FROM money_scope;
INSERT INTO public.property_withdrawals(id, organization_id, property_id, owner_person_id, withdrawal_date, amount, reference, idempotency_key, created_by)
SELECT payout, org, property, owner, month_start, 400, 'October payout', 'money-flag-payout-1', admin FROM money_scope
UNION ALL SELECT reversed_payout, org, property, owner, month_start, 10, 'Typo', 'money-flag-payout-2', admin FROM money_scope;
INSERT INTO public.property_withdrawals(organization_id, property_id, owner_person_id, withdrawal_date, amount, idempotency_key, created_by,
  reversal_of_id, reversal_reason)
SELECT org, property, owner, month_start, 10, 'money-flag-payout-2-rev', admin, reversed_payout, 'Entered twice' FROM money_scope;
INSERT INTO public.financial_month_locks(organization_id, month_start, is_locked, reason, locked_by)
SELECT org, month_start, true, 'Money fixture lock', admin FROM money_scope;
SET LOCAL session_replication_role = origin;

SELECT set_config('request.jwt.claim.sub', 'c0130000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'lease_deposit_event', deposit_received, true, 'Received date from the control file') FROM money_scope$$,
  'deposit activity saved on the 1st can be marked day not known');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'lease_deposit_event', deposit_kept, false, 'Why was it kept?') FROM money_scope$$,
  'kept deposit can carry a note');
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'lease_deposit_event', deposit_reversed, false, 'x1') FROM money_scope$$,
  'P0002', 'Entry not found', 'cancelled deposit activity cannot be flagged');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'owner_cash_event', contribution, true, NULL) FROM money_scope$$,
  'money from the owner can be marked day not known');
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'owner_cash_event', corrected_contribution, false, 'Old one') FROM money_scope$$,
  'P0002', 'Entry not found', 'replaced money from the owner cannot be flagged');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'property_withdrawal', payout, false, 'Paid from which account?') FROM money_scope$$,
  'a payment to the owner can carry a note');
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'property_withdrawal', reversed_payout, false, 'Gone') FROM money_scope$$,
  'P0002', 'Entry not found', 'a cancelled payment to the owner cannot be flagged');

SELECT results_eq($$SELECT coalesce(unit_label, '-'), entry_label, amount, day_unknown, note FROM public.list_open_finance_entry_flags((SELECT org FROM money_scope)) ORDER BY unit_label NULLS LAST, entry_label$$,
  $$VALUES ('C-301'::text, 'Deposit kept'::text, 100.00::numeric, false, 'Why was it kept?'::text),
    ('C-301', 'Deposit received', 800.00, true, 'Received date from the control file'),
    ('C-301', 'Money from owner', 120.00, true, NULL),
    ('-', 'Payment to owner', 400.00, false, 'Paid from which account?')$$,
  'the list shows deposit and owner money entries, unit first');
SELECT is((SELECT l.open_id FROM money_scope s, public.list_open_finance_entry_flags(s.org) l WHERE l.source_id = s.deposit_received),
  (SELECT lease FROM money_scope), 'Fix on deposit activity opens the lease');
SELECT is((SELECT array_agg(DISTINCT l.open_id) FROM money_scope s, public.list_open_finance_entry_flags(s.org) l
    WHERE l.source_type IN ('owner_cash_event', 'property_withdrawal')),
  (SELECT ARRAY[owner] FROM money_scope), 'Fix on owner money opens the owner');
SELECT is((SELECT count(*) FROM money_scope s, public.list_open_finance_entry_flags(s.org, s.property, s.month_start)), 4::bigint,
  'the owner statement for that month sees all four');
RESET ROLE;

-- Staff who can record payments may flag owner money but not deposit activity.
SELECT set_config('request.jwt.claim.sub', 'c0130000-0000-4000-8000-000000000013', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'lease_deposit_event', deposit_received, false, 'Check it') FROM money_scope$$,
  '42501', NULL, 'deposit activity needs the lease deposit permission');
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM money_scope))), 4::bigint,
  'finance staff can still see every entry in the list');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'c0130000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.deposit_received), (s.month_start - 1)) FROM money_scope s$$,
  '22023', 'The day must be in the same month', 'the deposit''s real day stays in its month');
SELECT lives_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.deposit_received), s.month_start + 6) FROM money_scope s$$,
  'the deposit''s real day can be saved in a locked month');
SELECT lives_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.payout), NULL) FROM money_scope s$$,
  'a payment to the owner can be marked clear');
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM money_scope))), 2::bigint,
  'cleared entries leave the list');
RESET ROLE;

SELECT is((SELECT event_date FROM public.lease_deposit_events e JOIN money_scope s ON e.id = s.deposit_received),
  (SELECT month_start FROM money_scope), 'the posted deposit date is unchanged');
SELECT is((SELECT withdrawal_date FROM public.property_withdrawals w JOIN money_scope s ON w.id = s.payout),
  (SELECT month_start FROM money_scope), 'the posted payout date is unchanged');

-- Money from the owner that is later cancelled drops out of the list.
SET LOCAL session_replication_role = replica;
INSERT INTO public.owner_cash_events(organization_id, property_id, owner_person_id, currency, event_type, event_date, amount,
  reason, idempotency_key, payload_hash, created_by, reversal_of_id)
SELECT org, property, owner, 'USD'::public.currency_code, 'owner_contribution', month_start, -120, 'Entered twice', 'money-flag-1-rev', repeat('d', 64), admin, contribution FROM money_scope;
SET LOCAL session_replication_role = origin;
SELECT set_config('request.jwt.claim.sub', 'c0130000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$SELECT entry_label FROM public.list_open_finance_entry_flags((SELECT org FROM money_scope))$$,
  $$VALUES ('Deposit kept'::text)$$, 'cancelled money from the owner leaves the list');
RESET ROLE;

-- Entries where staff wrote "Not clear: ..." before the tick box existed.
SET LOCAL session_replication_role = replica;
INSERT INTO public.lease_deposit_events(organization_id, property_id, lease_deposit_id, event_type, event_date, amount, created_by, reference)
SELECT org, property, deposit, 'received', month_start + 2, 25, admin, '  Not clear: pet deposit or security?' FROM money_scope;
INSERT INTO public.property_withdrawals(organization_id, property_id, owner_person_id, withdrawal_date, amount, reference, idempotency_key, created_by)
SELECT org, property, owner, month_start + 3, 60, 'not clear - which bank account', 'money-flag-payout-3', admin FROM money_scope
UNION ALL SELECT org, property, owner, month_start + 3, 70, 'Clear payout, not clear later', 'money-flag-payout-4', admin FROM money_scope;
SET LOCAL session_replication_role = origin;
SELECT is((SELECT app_private.flag_entries_written_not_clear(org) FROM money_scope), 2,
  'entries whose reference starts with "Not clear" are added to the list');
SELECT is((SELECT app_private.flag_entries_written_not_clear(org) FROM money_scope), 0,
  'running it again adds nothing');
SELECT set_config('request.jwt.claim.sub', 'c0130000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$SELECT entry_label, note FROM public.list_open_finance_entry_flags((SELECT org FROM money_scope)) ORDER BY amount$$,
  $$VALUES ('Deposit received'::text, 'Not clear: pet deposit or security?'::text),
    ('Payment to owner', 'not clear - which bank account'),
    ('Deposit kept', 'Why was it kept?')$$,
  'their text becomes the note');
RESET ROLE;

-- Older deposit notes also put an explicit question after the explanation.
-- The fixtures above include an already cleared receipt, a reversed receipt
-- and a retention with a newer open note. Leave all three alone.
SET LOCAL session_replication_role = replica;
INSERT INTO public.lease_deposit_events(organization_id, property_id, lease_deposit_id, event_type, event_date, amount, created_by, reference)
SELECT org, property, deposit, 'received', month_start, 35, admin, 'Held earlier. Not clear: which day?' FROM money_scope
UNION ALL SELECT org, property, deposit, 'retained', month_start + 5, 15, admin, 'Moved to owner. NOT CLEAR: already credited?' FROM money_scope
UNION ALL SELECT org, property, deposit, 'received', month_start, 45, admin, 'The payment did not clear: bank rejected it' FROM money_scope
UNION ALL SELECT org, property, deposit, 'received', month_start, 55, admin, 'Bank note. Not clear later' FROM money_scope;
SET LOCAL session_replication_role = origin;
SELECT ok(NOT has_function_privilege('authenticated', 'app_private.flag_inline_deposit_questions(uuid)', 'EXECUTE'),
  'the deposit backfill is not callable by staff');
SELECT is(app_private.flag_inline_deposit_questions(gen_random_uuid()), 0,
  'the backfill stays within the selected organization');
SELECT is((SELECT app_private.flag_inline_deposit_questions(org) FROM money_scope), 2,
  'only new live entries with explicit inline questions are flagged');
SELECT is((SELECT app_private.flag_inline_deposit_questions(org) FROM money_scope), 0,
  'the backfill never duplicates an open flag or reopens a cleared one');
SET LOCAL ROLE authenticated;
SELECT results_eq(
  $$SELECT entry_label, amount, booked_date - s.month_start, note FROM money_scope s,
    public.list_open_finance_entry_flags(s.org, s.property, s.month_start) f
    WHERE source_type = 'lease_deposit_event' ORDER BY amount$$,
  $$VALUES ('Deposit kept'::text, 15::numeric, 5, 'Moved to owner. NOT CLEAR: already credited?'::text),
    ('Deposit received', 25, 2, 'Not clear: pet deposit or security?'),
    ('Deposit received', 35, 0, 'Held earlier. Not clear: which day?'),
    ('Deposit kept', 100, 14, 'Why was it kept?')$$,
  'statement review keeps the original amounts, dates, context and staff notes');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
