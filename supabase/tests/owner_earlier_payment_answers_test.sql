BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- One owner with two properties, and a second owner without money.
CREATE TEMP TABLE paid_scope AS SELECT
  'c0410000-0000-4000-8000-000000000001'::uuid AS org,
  'c0410000-0000-4000-8000-000000000011'::uuid AS admin,
  'c0410000-0000-4000-8000-000000000012'::uuid AS viewer,
  gen_random_uuid() AS viewer_role, gen_random_uuid() AS branch,
  gen_random_uuid() AS home_a, gen_random_uuid() AS home_b, gen_random_uuid() AS home_c, gen_random_uuid() AS owner, gen_random_uuid() AS other_owner,
  gen_random_uuid() AS wrong_payment,
  (date_trunc('month', current_date) - interval '3 months')::date AS m1,
  (date_trunc('month', current_date) - interval '2 months')::date AS m2,
  date_trunc('month', current_date)::date AS now_month;
GRANT SELECT ON paid_scope TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
SELECT person, 'authenticated', 'authenticated', person || '@test.invalid', '{}'::jsonb, '{}'::jsonb
FROM paid_scope, unnest(ARRAY[admin, viewer]) AS person;
INSERT INTO public.organizations(id, name, slug) SELECT org, 'Paid before fixture', 'paid-before-fixture' FROM paid_scope;
INSERT INTO public.organization_members(organization_id, user_id, role) SELECT org, admin, 'super_admin' FROM paid_scope;
INSERT INTO public.organization_authorization_states(organization_id, ordinary_access_enabled) SELECT org, true FROM paid_scope;
INSERT INTO public.organization_roles(id, organization_id, name, created_by, updated_by)
SELECT viewer_role, org, 'Finance viewer', admin, admin FROM paid_scope;
INSERT INTO public.organization_role_permissions(organization_id, role_id, permission_key, granted_by)
SELECT org, viewer_role, 'finance.view', admin FROM paid_scope;
INSERT INTO public.organization_branches(id, organization_id, name, code, status)
SELECT branch, org, 'Branch', 'PAID-B1', 'active' FROM paid_scope;
INSERT INTO public.organization_members(organization_id, user_id, role, branch_id, custom_role_id)
SELECT org, viewer, 'custom', branch, viewer_role FROM paid_scope;
INSERT INTO public.properties(id, organization_id, name, code, property_type, branch_id)
SELECT home, org, 'Home ' || n, 'PAID-' || n, 'apartment', branch
FROM paid_scope, unnest(ARRAY[home_a, home_b]) WITH ORDINALITY AS homes(home, n);
INSERT INTO public.people(id, organization_id, display_name) SELECT owner, org, 'Synthetic owner' FROM paid_scope
UNION ALL SELECT other_owner, org, 'Synthetic other owner' FROM paid_scope;

-- Home A has two units and one that was removed; home B has none.
INSERT INTO public.units(organization_id, property_id, unit_number, archived_at)
SELECT org, home_a, unit.label, unit.gone FROM paid_scope,
  (VALUES ('A2', NULL::timestamptz), ('A1', NULL), ('A9', now())) AS unit(label, gone);

-- Money received: home A in two ended months and this month, home B in one month.
INSERT INTO public.owner_component_movements(id, organization_id, owner_event_owner_allocation_id, property_id, owner_person_id,
  currency, event_date, month_start, component, signed_amount, movement_order, created_by)
SELECT gen_random_uuid(), org, gen_random_uuid(), item.home, owner, 'USD', item.month + 9, item.month,
  item.component::public.owner_balance_component, item.amount, 1, admin
FROM paid_scope, LATERAL (VALUES
  (home_a, m1, 'ips_held_owner_cash', 400), (home_a, m2, 'ips_held_owner_cash', 400), (home_a, now_month, 'ips_held_owner_cash', 400),
  (home_b, m1, 'ips_held_owner_cash', 300),
  -- A fee the owner owes and money going out are not money to pay the owner.
  (home_b, m2, 'owner_due_to_ips', 40), (home_b, m2, 'ips_held_owner_cash', -40)
) AS item(home, month, component, amount);
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.asked(p_home uuid, p_owner uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(CASE month_start WHEN m1 THEN 'm1' WHEN m2 THEN 'm2' ELSE 'other' END
    || ':' || coalesce(answer, 'ask'), ' ' ORDER BY month_start), 'none')
  FROM paid_scope, public.list_owner_months_without_payment(org, p_home, p_owner) $$;

-- The Balances list, as "property/units month:answer".
CREATE FUNCTION pg_temp.listed() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(property_label || '/' || array_to_string(unit_labels, '+') || ' '
    || CASE month_start WHEN m1 THEN 'm1' WHEN m2 THEN 'm2' ELSE 'other' END || ':' || coalesce(answer, 'ask'),
    ', ' ORDER BY property_label, month_start), 'none')
  FROM paid_scope, public.list_unpaid_owner_months(org) $$;

SELECT set_config('request.jwt.claim.sub', admin::text, true) FROM paid_scope;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.asked(home_a, owner), 'm1:ask m2:ask', 'asks about ended months with money, never the current month') FROM paid_scope;
SELECT is(pg_temp.asked(home_b, owner), 'm1:ask', 'a second unit of the same owner is asked on its own') FROM paid_scope;
SELECT is(pg_temp.asked(home_a, other_owner), 'none', 'an owner without money is not asked about') FROM paid_scope;
SELECT is(pg_temp.listed(), 'PAID-1/A1+A2 m1:ask, PAID-1/A1+A2 m2:ask, PAID-2/ m1:ask', 'the Balances list shows every month to check, with its units');

SELECT lives_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[m1, m2], 'not_paid_yet') FROM paid_scope$$, 'one tap answers every month');
SELECT lives_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[m1, m2], 'not_paid_yet') FROM paid_scope$$, 'saving twice is safe');
SELECT is(pg_temp.asked(home_a, owner), 'm1:not_paid_yet m2:not_paid_yet', 'the answers are kept') FROM paid_scope;
SELECT is(pg_temp.asked(home_b, owner), 'm1:ask', 'an answer for one unit does not answer the other') FROM paid_scope;
SELECT is(pg_temp.listed(), 'PAID-2/ m1:ask', 'months answered "not paid yet" leave the Balances list');
SELECT is((SELECT count(*)::int FROM public.owner_earlier_payment_answers a, paid_scope s
  WHERE a.organization_id = s.org AND a.answered_by = s.admin AND a.answered_at IS NOT NULL), 2, 'one saved answer per month, with who and when');
SELECT lives_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[m1], 'already_paid') FROM paid_scope$$, 'staff can change an answer');
SELECT is(pg_temp.asked(home_a, owner), 'm1:already_paid m2:not_paid_yet', 'a paid answer stays listed until the payment is recorded') FROM paid_scope;
SELECT is(pg_temp.listed(), 'PAID-1/A1+A2 m1:already_paid, PAID-2/ m1:ask', 'the Balances list keeps a paid month until its payment is recorded');
SELECT lives_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[now_month], 'not_paid_yet') FROM paid_scope$$, 'the current month needs no answer');
SELECT is((SELECT count(*)::int FROM public.owner_earlier_payment_answers a, paid_scope s WHERE a.organization_id = s.org), 2, 'nothing is saved for the current month');
SELECT throws_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[m1], 'maybe') FROM paid_scope$$, '22023', 'Choose an answer', 'only the two answers are accepted');
SELECT throws_ok($$INSERT INTO public.owner_earlier_payment_answers SELECT org, home_a, owner, m1, 'not_paid_yet', now(), admin FROM paid_scope$$, '42501', NULL, 'answers cannot be written directly');
RESET ROLE;

-- Record the old payment, then cancel it.
SET LOCAL session_replication_role = replica;
INSERT INTO public.property_withdrawals(id, organization_id, property_id, owner_person_id, withdrawal_date, amount, reference, idempotency_key, created_by)
SELECT wrong_payment, org, home_a, owner, m1 + 19, 360, 'Old payment', 'paid-before-1', admin FROM paid_scope;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.asked(home_a, owner), 'm2:not_paid_yet', 'a recorded payment settles its month') FROM paid_scope;
SELECT is(pg_temp.listed(), 'PAID-2/ m1:ask', 'a recorded payment leaves the Balances list');
SELECT throws_ok($$SELECT public.record_old_owner_payment(org, home_a, owner, 'USD', 10, m1 + 19, 'Again', 'paid-before-again', m1) FROM paid_scope$$,
  '23514', 'old_owner_payment_already_recorded', 'a month that has a payment does not take another old payment');
SELECT throws_ok($$SELECT public.record_old_owner_payment(org, home_a, owner, 'USD', 10, m2 + 19, 'Again', 'paid-before-again', m1) FROM paid_scope$$,
  '22023', 'old_owner_payment_month_mismatch', 'an old payment must be dated in its own month');
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.property_withdrawals(organization_id, property_id, owner_person_id, withdrawal_date, amount, idempotency_key, created_by, reversal_of_id, reversal_reason)
SELECT org, home_a, owner, m1 + 19, 360, 'paid-before-1-rev', admin, wrong_payment, 'Entered by mistake' FROM paid_scope;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.asked(home_a, owner), 'm1:already_paid m2:not_paid_yet', 'a cancelled payment does not count as paid') FROM paid_scope;
RESET ROLE;

-- A real old payment: money received in the first month, then paid to the owner.
SET LOCAL session_replication_role = replica;
INSERT INTO public.properties(id, organization_id, name, code, property_type, branch_id)
SELECT home_c, org, 'Home 3', 'PAID-3', 'apartment', branch FROM paid_scope;
INSERT INTO public.person_roles(organization_id, person_id, role, status) SELECT org, owner, 'owner', 'active' FROM paid_scope;
INSERT INTO public.property_owners(organization_id, property_id, person_id, ownership_percent, is_primary, started_on)
SELECT org, home_c, owner, 100, true, m1 - 365 FROM paid_scope;
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.old_payment(p_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.record_old_owner_payment(org, home_c, owner, 'USD', 100, m1 + 19, 'Old payment', p_key, m1) FROM paid_scope $$;
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.record_owner_contribution(org, home_c, owner, 'USD', m1 + 9, 300, 'Money received', 'paid-before-money') FROM paid_scope$$, 'money arrives in the first month');
SELECT is(pg_temp.asked(home_c, owner), 'm1:ask', 'that month needs checking') FROM paid_scope;
SELECT is(pg_temp.old_payment('paid-before-real')->>'status', 'recorded', 'the old payment is recorded');
SELECT is(pg_temp.asked(home_c, owner), 'none', 'and its month is settled') FROM paid_scope;
SELECT lives_ok($$SELECT pg_temp.old_payment('paid-before-real')$$, 'sending the same request again is safe');
SELECT throws_ok($$SELECT pg_temp.old_payment('paid-before-second')$$, '23514', 'old_owner_payment_already_recorded', 'a second person cannot record it again');
SELECT is((SELECT count(*)::int FROM public.property_withdrawals w, paid_scope s WHERE w.property_id = s.home_c), 1, 'only one payment is saved');
SELECT throws_ok($$SELECT public.record_old_owner_payment(org, home_c, other_owner, 'USD', 10, m1 + 19, 'Old', 'paid-before-wrong-owner', m1) FROM paid_scope$$,
  '23514', 'old_owner_payment_already_recorded', 'an owner with no money in that month is refused');
SELECT throws_ok($$SELECT public.record_old_owner_payment(gen_random_uuid(), home_c, owner, 'USD', 10, m1 + 19, 'Old', 'paid-before-wrong-org', m1) FROM paid_scope$$,
  '42501', NULL, 'another organization is refused');
SELECT lives_ok($$SELECT public.reverse_property_withdrawal(p_organization_id => s.org, p_withdrawal_id => w.id, p_reversal_date => current_date,
  p_reason => 'Entered by mistake', p_idempotency_key => 'paid-before-real-undo')
  FROM paid_scope s JOIN public.property_withdrawals w ON w.property_id = s.home_c$$, 'the old payment is cancelled');
SELECT is(pg_temp.asked(home_c, owner), 'm1:ask', 'a cancelled old payment opens its month again') FROM paid_scope;
SELECT is(pg_temp.old_payment('paid-before-second')->>'status', 'recorded', 'and the month takes the right payment');
RESET ROLE;

-- The books start in Nestory in the second month: the first month cannot be asked.
SET LOCAL session_replication_role = replica;
INSERT INTO app_private.financial_write_controls(organization_id, generation, status, financial_start_date)
SELECT org, 1, 'open', m2 FROM paid_scope;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.asked(home_a, owner), 'm2:not_paid_yet', 'months before the first month in Nestory are not asked') FROM paid_scope;

SELECT set_config('request.jwt.claim.sub', viewer::text, true) FROM paid_scope;
SELECT throws_ok($$SELECT * FROM paid_scope, public.list_owner_months_without_payment(org, home_a, owner)$$, '42501', NULL, 'staff who cannot record payments are not asked');
SELECT throws_ok($$SELECT public.answer_owner_earlier_payment(org, home_a, owner, ARRAY[m2], 'not_paid_yet') FROM paid_scope$$, '42501', NULL, 'staff who cannot record payments cannot answer');
SELECT is(pg_temp.listed(), 'none', 'staff who cannot record payments see no list');
SELECT throws_ok($$SELECT public.record_old_owner_payment(org, home_a, owner, 'USD', 10, m2 + 19, 'Old', 'paid-before-viewer', m2) FROM paid_scope$$,
  '42501', NULL, 'staff who cannot record payments cannot record an old one');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.owner_earlier_payment_answers'::regclass AND tgname LIKE '%financial_reset%'), 0, 'the answers are not part of the financial reset');
SELECT lives_ok($$SELECT app_private.assert_financial_reset_checkpoint_coverage()$$, 'the old reset check accepts that');
SELECT * FROM finish();
ROLLBACK;
