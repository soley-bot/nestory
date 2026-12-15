BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- October rental-month fee corrections use real preparation and correction APIs.
-- Raw November/December evidence is intentionally preserved throughout.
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
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',true,DATE '2025-11-26'),
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',true,DATE '2025-12-02'),
 (gen_random_uuid(),false,DATE '2025-11-26');
GRANT ALL ON fee_scope TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES ('9fa50000-0000-4000-8000-000000000001','authenticated','authenticated','fee-month@test.invalid','{}','{}'),
 ('9fa50000-0000-4000-8000-000000000002','authenticated','authenticated','fee-reviewer@test.invalid','{}','{}');
INSERT INTO public.organizations(id,name,slug) SELECT DISTINCT org,'Fee month fixture','fee-month-'||org FROM fee_scope;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,'9fa50000-0000-4000-8000-000000000001','super_admin' FROM (SELECT DISTINCT org FROM fee_scope) organizations;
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
 repeat('1',64),repeat('2',64),'9fa50000-0000-4000-8000-000000000001',now(),
 '9fa50000-0000-4000-8000-000000000002','Synthetic approval'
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
SELECT set_config('request.jwt.claim.sub','9fa50000-0000-4000-8000-000000000001',true);

SELECT is(app_private.owner_fee_cash_event_date(c),s.raw_date,
 'non-Pilot fee cash retains its raw payment date')
FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE NOT s.pilot;
SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,
 'fee-reversal-before-'||cash) FROM fee_scope WHERE pilot;
SELECT is(a.event_date,DATE '2025-10-31',
 'late fee payment is already assigned to October 31 before correction')
FROM fee_scope s JOIN public.owner_event_allocation_sets a ON a.source_line_id=s.cash
 AND a.source_type='owner_invoice_payment' WHERE s.pilot;
UPDATE fee_scope s SET original_source=to_jsonb(c),original_set=to_jsonb(a)
FROM public.owner_charge_cash_allocations c,public.owner_event_allocation_sets a
WHERE s.pilot AND c.id=s.cash AND a.source_line_id=s.cash AND a.source_type='owner_invoice_payment';
UPDATE fee_scope SET preview=public.preview_fee_payment_date_correction(org,cash,month_start) WHERE pilot;
SELECT ok((preview->>'canApply')::boolean,
 'moving a rental-month fee payment to October 1 previews successfully: '||coalesce(preview->>'blockers',''))
FROM fee_scope WHERE pilot;
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations c WHERE c.property_id=s.property),
 1::bigint,'preview does not leave reversal or replacement sources') FROM fee_scope s WHERE pilot;
UPDATE fee_scope SET result=public.correct_fee_payment_date(org,cash,month_start,
 'Correct actual October deduction date',preview->>'previewHash','fee-reversal-correct-'||cash) WHERE pilot;
SELECT ok(result->>'correctionId' IS NOT NULL,'correction returns an audit identity') FROM fee_scope WHERE pilot;
SELECT is(to_jsonb(c),s.original_source,'original cash source is byte-for-byte unchanged')
FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE s.pilot;
SELECT is(to_jsonb(a),s.original_set,'original allocation date and fingerprint remain unchanged')
FROM fee_scope s JOIN public.owner_event_allocation_sets a ON a.source_line_id=s.cash
 AND a.source_type='owner_invoice_payment' WHERE s.pilot;
SELECT ok(f.old_date=s.raw_date AND f.new_date=s.month_start AND r.allocation_date=DATE '2025-10-31'
 AND r.reversal_of_id=s.cash AND r.amount=-70 AND p.allocation_date=s.month_start AND p.amount=70,
 'audit retains the stored original date while reversal records October 31 and replacement October 1')
FROM fee_scope s JOIN public.fee_payment_date_corrections f ON f.id=(s.result->>'correctionId')::uuid
JOIN public.owner_charge_cash_allocations r ON r.id=f.reversal_allocation_id
JOIN public.owner_charge_cash_allocations p ON p.id=f.replacement_allocation_id WHERE s.pilot;
SELECT is(a.event_date,DATE '2025-10-31','reversal reports on original assigned October 31')
FROM fee_scope s JOIN public.fee_payment_date_corrections f ON f.id=(s.result->>'correctionId')::uuid
JOIN public.owner_event_allocation_sets a ON a.source_type='reversal' AND a.source_line_id=f.reversal_allocation_id WHERE s.pilot;
SELECT is(a.event_date,DATE '2025-10-01','replacement reports on corrected October 1')
FROM fee_scope s JOIN public.fee_payment_date_corrections f ON f.id=(s.result->>'correctionId')::uuid
JOIN public.owner_event_allocation_sets a ON a.source_type='owner_invoice_payment' AND a.source_line_id=f.replacement_allocation_id WHERE s.pilot;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='ips_held_owner_cash' AND m.event_date<=DATE '2025-10-31'),
 630::numeric,'October holds 700 rent less exactly one 70 fee') FROM fee_scope s WHERE pilot;
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 WHERE m.property_id=s.property AND m.component='owner_due_to_ips' AND m.event_date<=DATE '2025-10-31'),
 0::numeric,'October owner due is fully settled without a duplicate fee credit') FROM fee_scope s WHERE pilot;
SELECT ok(NOT EXISTS (
 SELECT 1 FROM (SELECT event_date,sum(sum(signed_amount)) OVER (ORDER BY event_date) balance
 FROM public.owner_component_movements WHERE property_id=s.property AND component='owner_due_to_ips'
 GROUP BY event_date) running WHERE balance<0),
 'no reporting date has negative owner due after correction') FROM fee_scope s WHERE pilot;
SELECT is((SELECT count(*) FROM public.get_owner_event_allocation_queue(
 s.org,s.property,'USD',DATE '2025-10-01',DATE '2025-10-31') q
 JOIN public.owner_charge_cash_allocations c ON c.id=q.source_line_id
 WHERE c.owner_invoice_line_id=s.owner_line AND q.allocation_state='allocated'),
 3::bigint,'October queue retains the allocated original reversal and replacement') FROM fee_scope s WHERE pilot;
SELECT is((SELECT count(*) FROM public.get_owner_event_allocation_queue(
 s.org,s.property,'USD',DATE '2025-11-01',DATE '2025-12-31') q
 JOIN public.owner_charge_cash_allocations c ON c.id=q.source_line_id WHERE c.owner_invoice_line_id=s.owner_line),
 0::bigint,'November and December queues contain none of the corrected payment chain') FROM fee_scope s WHERE pilot;
SELECT is(public.correct_fee_payment_date(org,cash,month_start,
 'Correct actual October deduction date',preview->>'previewHash','fee-reversal-correct-'||cash)->>'correctionId',
 result->>'correctionId','idempotent retry returns the existing correction') FROM fee_scope WHERE pilot;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,
 'fee-reversal-after-'||cash) FROM fee_scope WHERE pilot;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,
 'fee-reversal-again-'||cash) FROM fee_scope WHERE pilot;
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations c WHERE c.property_id=s.property),
 3::bigint,'retry and repeated preparation keep exactly three cash source rows') FROM fee_scope s WHERE pilot;
SELECT is((SELECT sum(c.closing_amount) FROM public.owner_balance_periods p
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE p.property_id=s.property AND p.month_start=s.month_start AND c.component='ips_held_owner_cash'),
 630::numeric,'repeated preparation closes October with one net fee debit') FROM fee_scope s WHERE pilot;
SELECT is((SELECT sum(c.closing_amount) FROM public.owner_balance_periods p
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE p.property_id=s.property AND p.month_start=s.month_start AND c.component='owner_due_to_ips'),
 0::numeric,'repeated preparation keeps October owner due at zero') FROM fee_scope s WHERE pilot;
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
