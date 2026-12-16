BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic historical evidence; fixture-only trigger bypass follows finance_entry_not_clear_flags_test.sql.
CREATE TEMP TABLE flag_scope AS SELECT
  'c0190000-0000-4000-8000-000000000001'::uuid AS org,
  'c0190000-0000-4000-8000-000000000011'::uuid AS admin,
  'c0190000-0000-4000-8000-000000000012'::uuid AS outsider,
  'c0190000-0000-4000-8000-000000000013'::uuid AS branch_staff,
  gen_random_uuid() AS branch_one, gen_random_uuid() AS branch_two, gen_random_uuid() AS staff_role,
  gen_random_uuid() AS property, gen_random_uuid() AS unit, gen_random_uuid() AS person,
  gen_random_uuid() AS lease, gen_random_uuid() AS term, gen_random_uuid() AS invoice,
  gen_random_uuid() AS property_two, gen_random_uuid() AS unit_two,
  (date_trunc('month', current_date) - interval '2 months')::date AS month_start;
GRANT SELECT ON flag_scope TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
SELECT admin, 'authenticated', 'authenticated', 'review-admin@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope
UNION ALL SELECT outsider, 'authenticated', 'authenticated', 'review-outsider@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope
UNION ALL SELECT branch_staff, 'authenticated', 'authenticated', 'review-branch@test.invalid', '{}'::jsonb, '{}'::jsonb FROM flag_scope;
INSERT INTO public.organizations(id, name, slug) SELECT org, 'Flag fixture', 'review-fixture' FROM flag_scope;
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
INSERT INTO public.leases(id, organization_id, property_id, unit_id, primary_tenant_person_id)
SELECT lease, org, property, unit, person FROM flag_scope;
INSERT INTO public.tenant_invoices(id, organization_id, invoice_number, property_id, unit_id, lease_id, billing_term_id,
  billing_period_start, billing_period_end, issue_date, due_date, collection_route, recipient_kind, recipient_person_id,
  recipient_label, total_amount, lifecycle)
SELECT invoice, org, 'FLAG-INV-1', property, unit, lease, term, month_start, (month_start + interval '1 month - 1 day')::date,
  month_start, month_start, 'through_ips', 'individual', person, 'Synthetic tenant', 900, 'issued' FROM flag_scope;

CREATE TEMP TABLE review_ids AS SELECT gen_random_uuid() AS void_invoice,
  gen_random_uuid() AS void_lease, gen_random_uuid() AS void_term,
  gen_random_uuid() AS correction, gen_random_uuid() AS line_correction, gen_random_uuid() AS line,
  gen_random_uuid() AS reversed_line, gen_random_uuid() AS occupancy,
  gen_random_uuid() AS event;
GRANT SELECT ON review_ids TO authenticated;
INSERT INTO public.leases(id, organization_id, property_id, unit_id, primary_tenant_person_id)
SELECT r.void_lease, s.org, s.property_two, s.unit_two, s.person FROM flag_scope s CROSS JOIN review_ids r;
UPDATE public.leases SET status = 'ended' WHERE id = (SELECT lease FROM flag_scope);
INSERT INTO public.lease_occupancies(id, organization_id, lease_id, property_id, unit_id)
SELECT r.occupancy, s.org, s.lease, s.property, s.unit FROM flag_scope s CROSS JOIN review_ids r;
INSERT INTO public.tenant_invoices(id, organization_id, invoice_number, property_id, unit_id, lease_id, billing_term_id,
  billing_period_start, billing_period_end, issue_date, due_date, collection_route, recipient_kind, recipient_person_id,
  recipient_label, total_amount, lifecycle, voided_at, voided_by)
SELECT r.void_invoice, s.org, 'FLAG-VOID-1', s.property_two, s.unit_two, r.void_lease, r.void_term,
  s.month_start, (s.month_start + interval '1 month - 1 day')::date, s.month_start, s.month_start,
  'through_ips', 'individual', s.person, 'Synthetic tenant', 900, 'void', now(), s.admin
FROM flag_scope s CROSS JOIN review_ids r;
INSERT INTO public.tenant_invoice_corrections(id, organization_id, tenant_invoice_id, action,
  property_id, unit_id, currency, evidence_recognized_on, affected_line_count, reason,
  idempotency_key, payload_hash, source_identity, created_by)
SELECT r.correction, s.org, r.void_invoice, 'void', s.property_two, s.unit_two, 'USD', s.month_start + 5,
  1, 'Voided duplicate. Not clear: confirm the original charge.', 'review-void-fixture', repeat('a',64),
  '{"fixture":true}'::jsonb, s.admin FROM flag_scope s CROSS JOIN review_ids r;
INSERT INTO public.tenant_invoice_lines(id, organization_id, invoice_id, income_item_id,
  property_id, unit_id, currency, recognized_on, line_type, customer_label, description, amount, sort_order, created_by)
SELECT r.line, s.org, s.invoice, gen_random_uuid(), s.property, s.unit, 'USD'::public.currency_code, s.month_start + 3,
  'rent', 'Rent', 'Not clear: confirm the rent period.', 500, 1, s.admin
FROM flag_scope s CROSS JOIN review_ids r
UNION ALL SELECT r.reversed_line, s.org, s.invoice, gen_random_uuid(), s.property, s.unit, 'USD', s.month_start,
  'rent', 'Reversed rent', 'Not clear: reversed source must be excluded.', 100, 2, s.admin
FROM flag_scope s CROSS JOIN review_ids r
UNION ALL SELECT gen_random_uuid(), s.org, s.invoice, gen_random_uuid(), s.property, s.unit, 'USD', s.month_start,
  'rent', 'Ordinary prose', 'The receipt was not clear: this is ordinary prose.', 100, 3, s.admin FROM flag_scope s
UNION ALL SELECT gen_random_uuid(), s.org, s.invoice, gen_random_uuid(), s.property, s.unit, 'USD', s.month_start,
  'rent', 'No author', 'Not clear: missing source author.', 100, 4, NULL::uuid FROM flag_scope s;
INSERT INTO public.tenant_invoice_corrections(id, organization_id, tenant_invoice_id, action, target_invoice_line_id,
  property_id, unit_id, currency, evidence_recognized_on, affected_line_count, reason,
  idempotency_key, payload_hash, source_identity, created_by)
SELECT r.line_correction, s.org, s.invoice, 'line_correction', r.reversed_line,
  s.property, s.unit, 'USD', s.month_start, 1, 'Duplicate charge removed.', 'review-line-fixture', repeat('b',64),
  '{"fixture":true}'::jsonb, s.admin FROM flag_scope s CROSS JOIN review_ids r;
INSERT INTO public.tenant_invoice_lines(organization_id, invoice_id, property_id, unit_id, currency,
  recognized_on, line_type, customer_label, description, amount, sort_order, created_by, reversal_of_id, correction_occurrence_id)
SELECT s.org, s.invoice, s.property, s.unit, 'USD', s.month_start, 'rent', 'Reversal',
  'Not clear: reversal is not a separate question.', -100, 5, s.admin, r.reversed_line, r.line_correction
FROM flag_scope s CROSS JOIN review_ids r;
INSERT INTO public.lease_lifecycle_events(id, organization_id, lease_id, transition, from_status,
  to_status, expected_occupancy_id, occupancy_id, effective_date, reason, idempotency_key, created_by)
SELECT r.event, s.org, s.lease, 'end', 'active', 'ended', r.occupancy, r.occupancy,
  s.month_start + 15, 'Lease ended. Not clear: verify the move-out date.', 'review-end-fixture', s.admin
FROM flag_scope s CROSS JOIN review_ids r;
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE review_money_before AS
SELECT (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoices i WHERE i.organization_id = s.org) AS invoices,
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.tenant_invoice_lines l WHERE l.organization_id = s.org) AS lines,
  (SELECT count(*) FROM public.tenant_invoice_payments p WHERE p.organization_id = s.org) AS payments
FROM flag_scope s;
SELECT ok(NOT has_function_privilege('authenticated', 'app_private.flag_finance_review_questions(uuid)', 'EXECUTE'),
  'clients cannot run the historical review backfill');
SELECT ok(NOT has_function_privilege('anon', 'app_private.flag_finance_review_questions(uuid)', 'EXECUTE'),
  'anonymous callers cannot run the historical review backfill');
SELECT is(app_private.flag_finance_review_questions((SELECT org FROM flag_scope)), 3,
  'only the active line, void correction and ended lease question are flagged');
SELECT is(app_private.flag_finance_review_questions((SELECT org FROM flag_scope)), 0,
  'repeating the backfill does not duplicate open questions');
SELECT results_eq($$SELECT source_type, source_id FROM public.finance_entry_flags
  WHERE organization_id = (SELECT org FROM flag_scope) ORDER BY source_type$$,
  $$SELECT 'lease_lifecycle_event'::text, event FROM review_ids
    UNION ALL SELECT 'tenant_invoice_correction', correction FROM review_ids
    UNION ALL SELECT 'tenant_invoice_line', line FROM review_ids$$,
  'reversed lines, ordinary prose, missing authors and correction lines are excluded');

SELECT set_config('request.jwt.claim.sub', 'c0190000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))), 3::bigint,
  'authorized staff can see all three review questions');
SELECT ok((SELECT bool_and(amount IS NULL AND open_id IS NULL AND NOT day_unknown)
  FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))),
  'review questions have no money amount, edit target or unknown payment day');
SELECT is((SELECT count(*) FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property, s.month_start + 20)),
  2::bigint, 'property and month filtering includes the line and lease question');
SELECT is((SELECT count(*) FROM flag_scope s, public.list_open_finance_entry_flags(s.org, s.property_two, s.month_start)),
  1::bigint, 'the void correction belongs only to its own property');
SELECT is((SELECT count(*) FROM flag_scope s, public.list_open_finance_entry_flags(s.org, NULL, (s.month_start + interval '1 month')::date)),
  0::bigint, 'another month has no review questions');
SELECT results_eq($$SELECT source_type, booked_date FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope)) ORDER BY source_type$$,
  $$SELECT 'lease_lifecycle_event'::text, month_start + 15 FROM flag_scope
    UNION ALL SELECT 'tenant_invoice_correction', month_start FROM flag_scope
    UNION ALL SELECT 'tenant_invoice_line', month_start FROM flag_scope$$,
  'invoice questions use billing month and lease questions use effective date');
RESET ROLE;

CREATE TEMP TABLE review_flag_ids AS SELECT id, source_id FROM public.finance_entry_flags
WHERE organization_id = (SELECT org FROM flag_scope);
GRANT SELECT ON review_flag_ids TO authenticated;
SELECT set_config('request.jwt.claim.sub', 'c0190000-0000-4000-8000-000000000013', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$SELECT source_id FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))$$,
  $$SELECT line FROM review_ids$$,
  'branch staff see their bill but neither the other branch nor restricted lease history');
SELECT results_eq($$SELECT source_id FROM public.finance_entry_flags WHERE organization_id = (SELECT org FROM flag_scope)$$,
  $$SELECT line FROM review_ids$$, 'direct flag reads preserve the same source restrictions');
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(s.org, f.id, NULL)
  FROM flag_scope s, review_flag_ids f, review_ids r WHERE f.source_id = r.line$$,
  '42501', NULL, 'permission to collect payments alone does not allow clearing bill questions');
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(s.org, f.id, NULL)
  FROM flag_scope s, review_flag_ids f, review_ids r WHERE f.source_id = r.correction$$,
  '42501', NULL, 'branch staff cannot clear a question outside their property');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c0190000-0000-4000-8000-000000000012', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.finance_entry_flags), 0::bigint, 'outsiders cannot read review notes directly');
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))), 0::bigint,
  'outsiders cannot list review questions');
SELECT throws_ok($$SELECT public.clear_finance_entry_flag(s.org, f.id, NULL)
  FROM flag_scope s, review_flag_ids f, review_ids r WHERE f.source_id = r.line$$,
  '42501', NULL, 'outsiders cannot clear review questions');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c0190000-0000-4000-8000-000000000011', true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.clear_finance_entry_flag(s.org, f.id, NULL)
  FROM flag_scope s, review_flag_ids f, review_ids r WHERE f.source_id = r.line$$,
  'the authorized admin can mark a review question clear');
SELECT is((SELECT count(*) FROM public.list_open_finance_entry_flags((SELECT org FROM flag_scope))), 2::bigint,
  'cleared review questions leave the open list');
RESET ROLE;
SELECT is(app_private.flag_finance_review_questions((SELECT org FROM flag_scope)), 0,
  'backfill never reopens a cleared historical question');
SELECT is((SELECT count(*) FROM public.finance_entry_flags WHERE organization_id = (SELECT org FROM flag_scope)),
  3::bigint, 'cleared history remains without duplicate flags');
SELECT is((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoices i WHERE i.organization_id = (SELECT org FROM flag_scope)),
  (SELECT invoices FROM review_money_before), 'review and clearing do not change invoice headers');
SELECT is((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.tenant_invoice_lines l WHERE l.organization_id = (SELECT org FROM flag_scope)),
  (SELECT lines FROM review_money_before), 'review and clearing do not change charge evidence');
SELECT is((SELECT count(*) FROM public.tenant_invoice_payments WHERE organization_id = (SELECT org FROM flag_scope)),
  (SELECT payments FROM review_money_before), 'review questions never create a payment');

SELECT * FROM finish();
ROLLBACK;
