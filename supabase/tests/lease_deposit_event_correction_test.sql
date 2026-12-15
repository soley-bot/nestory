BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(28);

CREATE TEMP TABLE deposit_fix_state (
  property_id uuid DEFAULT gen_random_uuid(),
  person_id uuid,
  creation jsonb,
  deposit_id uuid
);
INSERT INTO deposit_fix_state DEFAULT VALUES;
GRANT SELECT, UPDATE ON deposit_fix_state TO authenticated;

CREATE FUNCTION pg_temp.fix_record(p_type text, p_amount numeric, p_date date, p_key text)
RETURNS uuid LANGUAGE sql AS $$
  SELECT public.record_lease_deposit_event_idempotent(
    '00000000-0000-0000-0000-000000000001', state.deposit_id, role.account_id,
    p_type, p_date, p_amount, p_key, p_key)
  FROM deposit_fix_state AS state
  JOIN public.finance_account_roles AS role
    ON role.organization_id = '00000000-0000-0000-0000-000000000001'
   AND role.role_code = 'security_deposits';
$$;

CREATE FUNCTION pg_temp.fix_event(p_reference text) RETURNS uuid LANGUAGE sql AS $$
  SELECT event.id FROM public.lease_deposit_events AS event
  WHERE event.lease_deposit_id = (SELECT deposit_id FROM deposit_fix_state)
    AND event.reference = p_reference;
$$;

CREATE FUNCTION pg_temp.fix_account() RETURNS uuid LANGUAGE sql AS $$
  SELECT account_id FROM public.finance_account_roles
  WHERE organization_id = '00000000-0000-0000-0000-000000000001' AND role_code = 'security_deposits';
$$;

CREATE FUNCTION pg_temp.fix_held() RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(CASE WHEN event.event_type = 'received' THEN event.amount ELSE -event.amount END), 0)
  FROM public.lease_deposit_events AS event
  WHERE event.lease_deposit_id = (SELECT deposit_id FROM deposit_fix_state)
    AND event.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events AS reversal WHERE reversal.reversal_of_id = event.id);
$$;

-- Run a probe in a subtransaction and report its error, rolling it back.
CREATE FUNCTION pg_temp.fix_rejection(p_command text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_command;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'probe_accepted' USING ERRCODE = 'P0001';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000101', true);
SET LOCAL ROLE authenticated;
UPDATE deposit_fix_state SET property_id = public.create_property_minimal(
  '00000000-0000-0000-0000-000000000001',
  (SELECT branch_id FROM public.properties WHERE id = '10000000-0000-0000-0000-000000000001'),
  'Deposit fix fixture', 'DF-' || left(property_id::text, 8), 'house', NULL,
  current_date - 90, 'deposit-fix-property:' || property_id::text, NULL, NULL, NULL);
SELECT public.set_property_rental_structure(
  '00000000-0000-0000-0000-000000000001', property_id, 'single_space')
FROM deposit_fix_state;
UPDATE deposit_fix_state SET person_id = public.create_person(
  '00000000-0000-0000-0000-000000000001', 'Deposit fix tenant', NULL,
  'individual', NULL, NULL, NULL, NULL, ARRAY['tenant'],
  (SELECT branch_id FROM public.properties WHERE id = property_id));
UPDATE deposit_fix_state SET creation = public.create_property_lease(
  '00000000-0000-0000-0000-000000000001', property_id, person_id,
  current_date - 90, current_date + 335, 1100, 'USD', 1, 'monthly',
  'draft', 500, 'USD', 'draft', 'deposit-fix-create');
UPDATE deposit_fix_state SET deposit_id = (
  SELECT id FROM public.lease_deposits WHERE lease_id = (creation ->> 'leaseId')::uuid);

SELECT has_function('public', 'correct_lease_deposit_event',
  ARRAY['uuid', 'uuid', 'text', 'text', 'date', 'numeric', 'text', 'uuid', 'text'],
  'deposit entries have one checked fix/remove command');
SELECT ok(has_function_privilege('authenticated',
  'public.correct_lease_deposit_event(uuid,uuid,text,text,date,numeric,text,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon',
  'public.correct_lease_deposit_event(uuid,uuid,text,text,date,numeric,text,uuid,text)', 'EXECUTE'),
  'only signed-in staff can call the fix/remove command');

SELECT ok(
  strpos(pg_get_functiondef('public.correct_lease_deposit_event(uuid,uuid,text,text,date,numeric,text,uuid,text)'::regprocedure), 'lock_open_financial_month')
  < strpos(pg_get_functiondef('public.correct_lease_deposit_event(uuid,uuid,text,text,date,numeric,text,uuid,text)'::regprocedure), 'FROM public.lease_deposits AS deposit'),
  'the command locks the financial month before the deposit, like the other deposit writers');

-- 1. Fix a full receipt that was entered with the wrong date and amount.
SELECT lives_ok($$SELECT pg_temp.fix_record('received', 500, current_date - 40, 'DF-RECEIPT')$$,
  'a full receipt is recorded');
SELECT lives_ok($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT'), 'Wrong date, Wrong amount',
  'received', current_date - 60, 450, 'DF-RECEIPT-FIXED', pg_temp.fix_account(), 'deposit-fix-1')$$,
  'a full receipt can be fixed even though a second receipt would exceed the deposit amount');
SELECT is((SELECT event_date FROM public.lease_deposit_events
  WHERE reversal_of_id = pg_temp.fix_event('DF-RECEIPT')), current_date - 40,
  'the cancel uses the original entry date, not today');
SELECT is((SELECT reference FROM public.lease_deposit_events
  WHERE reversal_of_id = pg_temp.fix_event('DF-RECEIPT')), 'Fixed: Wrong date, Wrong amount',
  'the cancel keeps the reason');
SELECT is((SELECT event_date || '/' || amount FROM public.lease_deposit_events
  WHERE id = pg_temp.fix_event('DF-RECEIPT-FIXED')), (current_date - 60) || '/450.00',
  'the corrected receipt is saved with the new date and amount');
SELECT is(pg_temp.fix_held(), 450::numeric, 'the held balance follows the fix');
SELECT ok((SELECT count(*) = 2 FROM public.ledger_entries WHERE source_id IN (
  (SELECT id FROM public.lease_deposit_events WHERE reversal_of_id = pg_temp.fix_event('DF-RECEIPT')),
  pg_temp.fix_event('DF-RECEIPT-FIXED'))), 'the cancel and the corrected entry both reach the Ledger');

-- 2. A double click replays the same result and changes nothing more.
SELECT is((SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT'), 'Wrong date, Wrong amount',
  'received', current_date - 60, 450, 'DF-RECEIPT-FIXED', pg_temp.fix_account(), 'deposit-fix-1') ->> 'newEventId')::uuid,
  pg_temp.fix_event('DF-RECEIPT-FIXED'), 'a repeated submit replays the first result');
SELECT is((SELECT count(*) FROM public.lease_deposit_events
  WHERE lease_deposit_id = (SELECT deposit_id FROM deposit_fix_state)), 3::bigint,
  'a repeated submit adds no entries');

-- 3. Fixing with nothing changed is refused before anything is written.
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED'), 'Wrong date',
  'received', current_date - 60, 450, 'DF-RECEIPT-FIXED', pg_temp.fix_account(), 'deposit-fix-2')$$),
  'deposit_correction_no_change', 'a fix with no change is refused');
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED'), 'Wrong account',
  'received', current_date - 60, 450, 'DF-RECEIPT-FIXED', gen_random_uuid(), 'deposit-fix-6')$$),
  '^(?!deposit_correction_no_change)', 'a different deposit account counts as a change');

-- 4. Fix a receipt that already had money refunded from it: the corrected
--    receipt is recorded first so the balance never dips below zero.
SELECT lives_ok($$SELECT pg_temp.fix_record('refunded', 400, current_date - 5, 'DF-REFUND')$$,
  'part of the deposit is refunded');
SELECT lives_ok($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED'), 'Wrong amount',
  'received', current_date - 50, 450, 'DF-RECEIPT-FIXED-2', pg_temp.fix_account(), 'deposit-fix-3')$$,
  'a receipt with a later refund can still be fixed');
SELECT is(pg_temp.fix_held(), 50::numeric, 'the held balance is the fixed receipt less the refund');
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), 'Wrong amount',
  'received', current_date - 50, 500, 'DF-RECEIPT-FIXED-2', pg_temp.fix_account(), 'deposit-fix-5')$$),
  'deposit_correction_blocked_by_later_entry', 'a bigger receipt behind a refund asks staff to remove the refund first');

-- 5. Removing that receipt would strand the refund, so it is refused.
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), 'Entered twice',
  NULL, NULL, NULL, NULL, NULL, 'deposit-remove-1')$$),
  'negative held deposit balance', 'removing a receipt that funded a refund is refused');

-- 6. Remove the refund (entered by mistake) with a reason, on its own date.
SELECT lives_ok($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-REFUND'), 'Entered twice',
  NULL, NULL, NULL, NULL, NULL, 'deposit-remove-2')$$, 'a refund can be removed');
SELECT is((SELECT event_date || '/' || reference FROM public.lease_deposit_events
  WHERE reversal_of_id = pg_temp.fix_event('DF-REFUND')), (current_date - 5) || '/Removed: Entered twice',
  'the removal is dated on the refund date and keeps the reason');
SELECT is(pg_temp.fix_held(), 450::numeric, 'removing the refund restores the held balance');
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-REFUND'), 'Entered twice',
  NULL, NULL, NULL, NULL, NULL, 'deposit-remove-3')$$),
  'already reversed', 'an entry cannot be removed twice');

-- 7. Input checks.
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), '  ',
  NULL, NULL, NULL, NULL, NULL, 'deposit-remove-4')$$),
  'deposit_correction_invalid', 'a reason is required');
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), 'Entered twice',
  NULL, current_date, NULL, NULL, NULL, 'deposit-remove-5')$$),
  'deposit_correction_invalid', 'a removal cannot carry new entry details');

-- 8. A closed month blocks the change before anything is written.
RESET ROLE;
INSERT INTO public.financial_month_locks (organization_id, month_start, is_locked, locked_at, locked_by, reason)
VALUES ('00000000-0000-0000-0000-000000000001', date_trunc('month', current_date - 50)::date, true, now(),
  '00000000-0000-0000-0000-000000000101', 'Deposit fix test close');
SET LOCAL ROLE authenticated;
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), 'Wrong amount',
  'received', current_date - 50, 440, NULL, pg_temp.fix_account(), 'deposit-fix-4')$$),
  'Financial month is locked', 'an entry in a closed month cannot be fixed');
SELECT is((SELECT count(*) FROM public.lease_deposit_events
  WHERE lease_deposit_id = (SELECT deposit_id FROM deposit_fix_state)), 7::bigint,
  'refused changes leave no entries');

-- 9. Only super admins may cancel deposit entries.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000501', true);
SELECT matches(pg_temp.fix_rejection($$SELECT public.correct_lease_deposit_event(
  '00000000-0000-0000-0000-000000000001', pg_temp.fix_event('DF-RECEIPT-FIXED-2'), 'Entered twice',
  NULL, NULL, NULL, NULL, NULL, 'deposit-remove-6')$$),
  'Not authorized', 'staff who are not super admins cannot remove deposit entries');

SELECT * FROM finish();
ROLLBACK;
