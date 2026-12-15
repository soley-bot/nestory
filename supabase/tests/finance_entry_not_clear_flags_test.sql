BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic expense (waiting for review) and rent payments, saved on the 1st because the day is not known.
CREATE TEMP TABLE flag_scope AS SELECT
  'c0120000-0000-4000-8000-000000000001'::uuid AS org,
  'c0120000-0000-4000-8000-000000000011'::uuid AS admin,
  'c0120000-0000-4000-8000-000000000012'::uuid AS outsider,
  'c0120000-0000-4000-8000-000000000013'::uuid AS branch_staff,
  gen_random_uuid() AS branch_one, gen_random_uuid() AS branch_two, gen_random_uuid() AS staff_role,
  gen_random_uuid() AS property, gen_random_uuid() AS unit, gen_random_uuid() AS person,
  gen_random_uuid() AS lease, gen_random_uuid() AS term, gen_random_uuid() AS invoice,
  gen_random_uuid() AS payment, gen_random_uuid() AS reversed_payment, gen_random_uuid() AS mid_month_payment,
  gen_random_uuid() AS expense, gen_random_uuid() AS submission,
  gen_random_uuid() AS property_two, gen_random_uuid() AS unit_two, gen_random_uuid() AS submission_two,
  (date_trunc('month', current_date) - interval '2 months')::date AS month_start;
GRANT SELECT ON flag_scope TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
SELECT admin, 'authenticated', 'authenticated', 'flag-admin@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope
UNION ALL SELECT outsider, 'authenticated', 'authenticated', 'flag-outsider@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope
UNION ALL SELECT branch_staff, 'authenticated', 'authenticated', 'flag-branch@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope;
INSERT INTO public.organizations(id, name, slug) SELECT org, 'Flag fixture', 'flag-fixture' FROM flag_scope;
INSERT INTO public.organization_members(organization_id, user_id, role) SELECT org, admin, 'super_admin' FROM flag_scope;
INSERT INTO public.properties(id, organization_id, name, code, property_type)
SELECT property, org, 'Flag fixture', 'FLAG-1', 'apartment' FROM flag_scope
UNION ALL SELECT property_two, org, 'Flag fixture two', 'FLAG-2', 'apartment' FROM flag_scope;
-- Staff who work only in the first property's branch.
INSERT INTO public.organization_authorization_states(organization_id, ordinary_access_enabled) SELECT org, true FROM flag_scope;
INSERT INTO public.organization_branches(id, organization_id, name, code, status)
SELECT branch_one, org, 'Branch one', 'FLAG-B1', 'active' FROM flag_scope
UNION ALL SELECT branch_two, org, 'Branch two', 'FLAG-B2', 'active' FROM flag_scope;
UPDATE public.properties p SET branch_id = CASE WHEN p.id = s.property THEN s.branch_one ELSE s.branch_two END
FROM flag_scope s WHERE p.id IN (s.property, s.property_two);
INSERT INTO public.organization_roles(id, organization_id, name, created_by, updated_by)
SELECT staff_role, org, 'Flag branch staff', admin, admin FROM flag_scope;
INSERT INTO public.organization_role_permissions(organization_id, role_id, permission_key, granted_by)
SELECT org, staff_role, permission::public.organization_permission_key, admin
FROM flag_scope, unnest(ARRAY['finance.view', 'finance.submit_expenses', 'finance.record_payments']) AS permission;
INSERT INTO public.organization_members(organization_id, user_id, role, branch_id, custom_role_id)
SELECT org, branch_staff, 'custom', branch_one, staff_role FROM flag_scope;
INSERT INTO public.units(id, organization_id, property_id, unit_number) SELECT unit, org, property, 'A-101' FROM flag_scope
UNION ALL SELECT unit_two, org, property_two, 'B-201' FROM flag_scope;
INSERT INTO public.people(id, organization_id, display_name) SELECT person, org, 'Synthetic tenant' FROM flag_scope;
INSERT INTO public.leases(id, organization_id, property_id, primary_tenant_person_id) SELECT lease, org, property, person FROM flag_scope;
INSERT INTO public.tenant_invoices(id, organization_id, invoice_number, property_id, unit_id, lease_id, billing_term_id,
  billing_period_start, billing_period_end, issue_date, due_date, collection_route, recipient_kind, recipient_person_id,
  recipient_label, total_amount, lifecycle)
SELECT invoice, org, 'FLAG-INV-1', property, unit, lease, term, month_start, (month_start + interval '1 month - 1 day')::date,
  month_start, month_start, 'through_ips', 'individual', person, 'Synthetic tenant', 900, 'issued' FROM flag_scope;
INSERT INTO public.tenant_invoice_payments(id, organization_id, invoice_id, receipt_number, received_date, amount, reconciliation_source_id, created_by)
SELECT payment, org, invoice, 'R-1', month_start, 900, gen_random_uuid(), admin FROM flag_scope
UNION ALL SELECT reversed_payment, org, invoice, 'R-2', month_start, 100, gen_random_uuid(), admin FROM flag_scope
UNION ALL SELECT mid_month_payment, org, invoice, 'R-3', month_start + 9, 50, gen_random_uuid(), admin FROM flag_scope;
INSERT INTO public.tenant_invoice_payments(organization_id, invoice_id, receipt_number, received_date, amount, reconciliation_source_id,
  created_by, reversal_of_id, reversal_reason)
SELECT org, invoice, 'R-2-REV', month_start, 100, gen_random_uuid(), admin, reversed_payment, 'Entered twice' FROM flag_scope;
INSERT INTO public.expense_transactions(id, organization_id, external_payee_label, payee_label, expense_date, pay_from_account_id,
  reconciliation_source_id, supporting_document_id, idempotency_key, request_payload_hash, submitted_by, status)
SELECT expense, org, 'Synthetic plumber', 'Synthetic plumber', month_start, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  'flag-expense-1', repeat('a', 64), admin, 'submitted' FROM flag_scope;
INSERT INTO public.expense_submissions(id, organization_id, property_id, unit_id, source_type, customer_category, vendor_label,
  expense_date, internal_cost_amount, responsibility, reconciliation_source_id, idempotency_key, request_payload_hash, submitted_by, status)
SELECT submission, org, property, unit, 'general', 'repairs', 'Synthetic plumber', month_start, 75.5, 'owner', gen_random_uuid(),
  'flag-expense-1-line', repeat('b', 64), admin, 'submitted' FROM flag_scope;
-- The same expense also covers a second property.
INSERT INTO public.expense_submissions(id, organization_id, property_id, unit_id, source_type, customer_category, vendor_label,
  expense_date, internal_cost_amount, responsibility, reconciliation_source_id, idempotency_key, request_payload_hash, submitted_by, status)
SELECT submission_two, org, property_two, unit_two, 'general', 'repairs', 'Synthetic plumber', month_start, 20, 'owner', gen_random_uuid(),
  'flag-expense-1-line-2', repeat('d', 64), admin, 'submitted' FROM flag_scope;
INSERT INTO public.expense_transaction_lines(organization_id, transaction_id, submission_id, category_account_id, sort_order, description)
SELECT org, expense, submission, gen_random_uuid(), 1, 'Fix the sink' FROM flag_scope
UNION ALL SELECT org, expense, submission_two, gen_random_uuid(), 2, 'Fix the tap' FROM flag_scope;
INSERT INTO public.expense_transaction_scopes(organization_id, transaction_id, property_id)
SELECT org, expense, property FROM flag_scope UNION ALL SELECT org, expense, property_two FROM flag_scope;
-- The company already locked that month.
INSERT INTO public.financial_month_locks(organization_id, month_start, is_locked, reason, locked_by)
SELECT org, month_start, true, 'Flag fixture lock', admin FROM flag_scope;
SET LOCAL session_replication_role = origin;

SELECT ok(NOT has_function_privilege('anon', 'public.flag_finance_entry_not_clear(uuid,text,uuid,boolean,text)', 'EXECUTE'),
  'signed-out callers cannot flag entries');
SELECT ok(NOT has_function_privilege('anon', 'public.clear_finance_entry_flag(uuid,uuid,date)', 'EXECUTE'),
  'signed-out callers cannot clear flags');
SELECT ok(NOT has_table_privilege('authenticated', 'public.finance_entry_flags', 'INSERT'),
  'staff cannot write flags directly');

SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000012', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', payment, true, NULL) FROM flag_scope$$,
  '42501', NULL, 'a user outside the organization is refused');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', payment, false, ' ') FROM flag_scope$$,
  '22023', 'Say what is not clear', 'a flag needs a missing day or a note');
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', mid_month_payment, true, NULL) FROM flag_scope$$,
  '22023', NULL, 'a day-unknown entry must be saved on the 1st');
SELECT throws_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', reversed_payment, true, NULL) FROM flag_scope$$,
  'P0002', 'Entry not found', 'a cancelled payment cannot be flagged');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', mid_month_payment, false, 'Paid by owner or tenant?') FROM flag_scope$$,
  'a payment with a known day can carry a note');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', payment, true, NULL) FROM flag_scope$$,
  'a payment saved on the 1st can be marked day not known');
SELECT is((SELECT public.flag_finance_entry_not_clear(org, 'tenant_invoice_payment', payment, false, 'Check the amount') FROM flag_scope),
  (SELECT id FROM public.finance_entry_flags WHERE source_id = (SELECT payment FROM flag_scope)),
  'flagging the same entry again updates the open flag');
SELECT lives_ok($$SELECT public.flag_finance_entry_not_clear(org, 'expense_transaction', expense, true, NULL) FROM flag_scope$$,
  'an expense saved on the 1st can be marked day not known');

SELECT results_eq($$SELECT unit_label, property_label, entry_label, amount, day_unknown, note FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope)) ORDER BY entry_label, unit_label, booked_date$$,
  $$VALUES ('A-101'::text, 'FLAG-1'::text, 'Expense · Synthetic plumber'::text, 75.50::numeric, true, NULL::text),
    ('B-201', 'FLAG-2', 'Expense · Synthetic plumber', 20.00, true, NULL),
    ('A-101', 'FLAG-1', 'Rent payment · FLAG-INV-1', 900.00, true, 'Check the amount'),
    ('A-101', 'FLAG-1', 'Rent payment · FLAG-INV-1', 50.00, false, 'Paid by owner or tenant?')$$,
  'the list shows each open entry with its unit first');
SELECT is((SELECT count(*) FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property, s.month_start + 20)), 3::bigint,
  'an owner statement sees its property and month');
SELECT is((SELECT count(*) FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property, (s.month_start + interval '1 month')::date)), 0::bigint,
  'another month shows nothing');
SELECT is((SELECT array_agg(DISTINCT l.open_id) FROM flag_scope s, public.list_open_finance_entry_flags(s.org) l WHERE l.source_type = 'tenant_invoice_payment'),
  (SELECT ARRAY[invoice] FROM flag_scope), 'Fix on a rent payment opens its rent bill');
SELECT is((SELECT l.open_id FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property) l WHERE l.source_type = 'expense_transaction'),
  (SELECT submission FROM flag_scope), 'Fix on an expense opens the expense');
SELECT results_eq($$SELECT unit_label, amount FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property_two, s.month_start)$$,
  $$VALUES ('B-201'::text, 20.00::numeric)$$, 'the second property''s statement sees the expense with its own amount');

RESET ROLE;
CREATE TEMP TABLE flag_ids AS SELECT id AS expense_flag FROM public.finance_entry_flags
WHERE source_id = (SELECT expense FROM flag_scope);
GRANT SELECT ON flag_ids TO authenticated;
-- Branch staff see the property they work on, but never an expense that also
-- covers a property outside their branch.
SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000013', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$SELECT entry_label FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope)) ORDER BY amount$$,
  $$VALUES ('Rent payment · FLAG-INV-1'::text), ('Rent payment · FLAG-INV-1')$$,
  'branch staff do not see an expense that covers another branch');
SELECT is((SELECT count(*) FROM public.finance_entry_flags WHERE source_type = 'expense_transaction'), 0::bigint,
  'branch staff cannot read that expense''s note directly');
SELECT throws_ok(format('SELECT public.clear_finance_entry_flag(%L, %L, NULL)',
    (SELECT org FROM flag_scope), (SELECT expense_flag FROM flag_ids)),
  '42501', NULL, 'branch staff cannot clear that expense either');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.payment), (s.month_start + interval '1 month')::date) FROM flag_scope s$$,
  '22023', 'The day must be in the same month', 'the real day cannot move the entry to another month');
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.mid_month_payment), s.month_start + 3) FROM flag_scope s$$,
  '22023', 'This entry already has its day', 'an entry with a known day keeps it');
SELECT lives_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.payment), s.month_start + 11) FROM flag_scope s$$,
  'the real day can be saved in a locked month, because nothing posted changes');
SELECT lives_ok($$SELECT public.clear_finance_entry_flag(org, (SELECT id FROM public.finance_entry_flags WHERE source_id = s.mid_month_payment), NULL) FROM flag_scope s$$,
  'a note can be marked clear');
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))), 2::bigint,
  'cleared entries leave the list');
RESET ROLE;

SELECT is((SELECT actual_date FROM public.finance_entry_flags f JOIN flag_scope s ON f.source_id = s.payment),
  (SELECT month_start + 11 FROM flag_scope), 'the real day is kept beside the payment');
SELECT is((SELECT received_date FROM public.tenant_invoice_payments p JOIN flag_scope s ON p.id = s.payment),
  (SELECT month_start FROM flag_scope), 'the posted payment date is unchanged');
SELECT is((SELECT expense_date FROM public.expense_transactions t JOIN flag_scope s ON t.id = s.expense),
  (SELECT month_start FROM flag_scope), 'the posted expense date is unchanged');

-- An expense that was later rejected drops out of the list; its flag stays as history.
SET LOCAL session_replication_role = replica;
UPDATE public.expense_transactions SET status = 'rejected', reviewed_at = now(), reviewed_by = admin,
  review_reason = 'Duplicate', review_idempotency_key = 'flag-review-1', review_payload_hash = repeat('c', 64)
FROM flag_scope WHERE id = flag_scope.expense;
SET LOCAL session_replication_role = origin;
SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))), 0::bigint,
  'a rejected expense leaves the list');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c0120000-0000-4000-8000-000000000012', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.finance_entry_flags), 0::bigint, 'outsiders cannot read flags');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
