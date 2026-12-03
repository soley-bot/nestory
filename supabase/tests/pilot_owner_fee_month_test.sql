BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic historical inputs, followed by the real allocation and period APIs.
CREATE TEMP TABLE fee_scope (
  org uuid, pilot boolean, property uuid DEFAULT gen_random_uuid(), unit uuid DEFAULT gen_random_uuid(),
  owner_id uuid DEFAULT gen_random_uuid(), invoice uuid DEFAULT gen_random_uuid(),
  fee uuid DEFAULT gen_random_uuid(), receipt uuid DEFAULT gen_random_uuid(),
  cash uuid DEFAULT gen_random_uuid(), owner_invoice uuid DEFAULT gen_random_uuid(),
  owner_line uuid DEFAULT gen_random_uuid(), rent_line uuid DEFAULT gen_random_uuid(),
  month_start date DEFAULT (date_trunc('month',current_date)-interval '2 months')::date,
  scenario text DEFAULT 'late_rent'
);
INSERT INTO fee_scope(org,pilot) VALUES ('752a87b8-bd04-4a45-9cb8-00687af66e73',true),(gen_random_uuid(),false);
INSERT INTO fee_scope(org,pilot,scenario) VALUES
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',false,'same_month'),
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',false,'non_rent'),
 ('752a87b8-bd04-4a45-9cb8-00687af66e73',false,'bellavita');
GRANT SELECT ON fee_scope TO authenticated;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
VALUES ('9fa40000-0000-4000-8000-000000000001','authenticated','authenticated','fee-month@test.invalid','{}','{}'),
 ('9fa40000-0000-4000-8000-000000000002','authenticated','authenticated','fee-reviewer@test.invalid','{}','{}');
INSERT INTO public.organizations(id,name,slug) SELECT DISTINCT org,'Fee month fixture','fee-month-'||org FROM fee_scope;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,'9fa40000-0000-4000-8000-000000000001','super_admin' FROM (SELECT DISTINCT org FROM fee_scope) organizations;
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
 repeat('1',64),repeat('2',64),'9fa40000-0000-4000-8000-000000000001',now(),
 '9fa40000-0000-4000-8000-000000000002','Synthetic approval'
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
 month_start,(month_start+interval '1 month - 1 day')::date,(month_start+interval '1 month 25 days')::date,
 (month_start+interval '1 month 25 days')::date,'through_ips','individual',owner_id,'Synthetic tenant',
 CASE WHEN scenario='bellavita' THEN 450 ELSE 700 END FROM fee_scope;
INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,income_item_id,property_id,unit_id,line_type,customer_label,amount,sort_order,currency,recognized_on)
SELECT rent_line,org,invoice,gen_random_uuid(),property,unit,'rent','Rent',
 CASE WHEN scenario='bellavita' THEN 450 ELSE 700 END,1,'USD',month_start FROM fee_scope WHERE scenario<>'non_rent';
INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,billing_term_id,fee_date,amount,fee_mode,fee_value,settlement_status)
SELECT s.fee,s.org,s.property,i.lease_id,i.id,i.billing_term_id,
 CASE WHEN s.scenario='late_rent' THEN (s.month_start+interval '1 month 25 days')::date ELSE s.month_start END,70,'percentage',10,'held_cash'
FROM fee_scope s JOIN public.tenant_invoices i ON i.id=s.invoice WHERE s.scenario<>'bellavita';
INSERT INTO public.owner_invoices(id,organization_id,property_id,owner_person_id,invoice_number,billing_period_start,issue_date,due_date)
SELECT owner_invoice,org,property,owner_id,'OWNER-'||owner_invoice,month_start,month_start,month_start FROM fee_scope;
INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
SELECT owner_line,org,owner_invoice,property,'management_fee',fee,'Management fee',70,1,(month_start+interval '1 month 25 days')::date FROM fee_scope WHERE scenario<>'bellavita';
INSERT INTO public.owner_charge_cash_allocations(id,organization_id,property_id,owner_invoice_line_id,allocation_date,amount)
SELECT cash,org,property,owner_line,
 CASE WHEN scenario='same_month' THEN month_start+14 ELSE (month_start+interval '1 month 25 days')::date END,70 FROM fee_scope WHERE scenario<>'bellavita';
INSERT INTO public.tenant_invoice_payments(id,organization_id,invoice_id,receipt_number,received_date,amount,reconciliation_source_id)
SELECT receipt,org,invoice,'RECEIPT-'||receipt,month_start,
 CASE WHEN scenario='bellavita' THEN 450 ELSE 700 END,gen_random_uuid() FROM fee_scope;
INSERT INTO public.tenant_invoice_payment_allocations(organization_id,payment_id,invoice_id,invoice_line_id,income_item_id,finance_receipt_id,amount,allocation_order)
SELECT s.org,s.receipt,s.invoice,s.rent_line,l.income_item_id,gen_random_uuid(),l.amount,1 FROM fee_scope s JOIN public.tenant_invoice_lines l ON l.id=s.rent_line;
-- An owner expense and its cash settlement, matching the reported $85 cleaning.
WITH expenses AS (
 INSERT INTO public.finance_expense_items(organization_id,property_id,unit_id,expense_type,vendor_label,invoice_date,amount,category,status)
 SELECT org,property,unit,'vendor_bill','Synthetic vendor',month_start+1,cost.amount,'cleaning','paid'
 FROM fee_scope CROSS JOIN LATERAL (
 SELECT amount FROM (VALUES(207),(45),(15),(325)) v(amount) WHERE scenario='bellavita'
 UNION ALL SELECT 85 WHERE scenario<>'bellavita') cost RETURNING *
), responsibilities AS (
 INSERT INTO public.ips_expense_responsibilities(organization_id,property_id,finance_expense_item_id,responsibility,responsible_person_id,
 customer_category,customer_label,internal_cost_amount,customer_total_amount,held_cash_amount,ips_advance_amount,idempotency_key,owner_invoice_line_id)
 SELECT e.organization_id,e.property_id,e.id,'owner',s.owner_id,'cleaning',
 CASE WHEN s.scenario='bellavita' THEN 'Property cost' ELSE 'Cleaning' END,e.amount,e.amount,
 CASE WHEN s.scenario='bellavita' AND e.amount=207 THEN 110 WHEN s.scenario='bellavita' AND e.amount=45 THEN 0 ELSE e.amount END,
 CASE WHEN s.scenario='bellavita' AND e.amount=207 THEN 97 WHEN s.scenario='bellavita' AND e.amount=45 THEN 45 ELSE 0 END,
 'fixture-'||e.id,gen_random_uuid()
 FROM expenses e JOIN fee_scope s ON s.org=e.organization_id AND s.property=e.property_id RETURNING *
), lines AS (
 INSERT INTO public.owner_invoice_lines(id,organization_id,invoice_id,property_id,source_type,source_id,customer_label,amount,sort_order,recognized_on)
 SELECT r.owner_invoice_line_id,r.organization_id,s.owner_invoice,r.property_id,'owner_expense',r.id,r.customer_label,r.customer_total_amount,2,s.month_start+1
 FROM responsibilities r JOIN fee_scope s ON s.org=r.organization_id AND s.property=r.property_id RETURNING *
)
INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount)
SELECT l.organization_id,l.property_id,l.id,s.month_start+1,
 CASE WHEN s.scenario='bellavita' AND l.amount=207 THEN 110 ELSE l.amount END
FROM lines l JOIN fee_scope s ON s.org=l.organization_id AND s.property=l.property_id
WHERE NOT (s.scenario='bellavita' AND l.amount=45);
SET LOCAL session_replication_role=origin;
SELECT set_config('request.jwt.claim.sub','9fa40000-0000-4000-8000-000000000001',true);

SELECT is((SELECT e.event_date FROM fee_scope s CROSS JOIN LATERAL
 app_private.resolve_owner_event_source(s.org,'management_fee_occurrence',s.fee) e WHERE s.pilot),
 (SELECT month_start FROM fee_scope WHERE pilot),'late Pilot fee resolves in its rental month');
SELECT is((SELECT sum(e.balance_effect) FROM fee_scope s JOIN public.property_account_entries e ON e.property_id=s.property
 WHERE s.pilot AND e.event_date<(s.month_start+interval '1 month')::date),545::numeric,
 'P&L closing account balance is 700 rent less 85 cleaning less 70 fee');
SELECT is((SELECT sum(e.balance_effect) FROM fee_scope s JOIN public.property_account_entries e ON e.property_id=s.property
 WHERE s.org<>'752a87b8-bd04-4a45-9cb8-00687af66e73' AND e.event_date<(s.month_start+interval '1 month')::date),615::numeric,
 'other organizations keep their original fee date');
SELECT is((SELECT count(*) FROM fee_scope s CROSS JOIN LATERAL public.get_owner_event_allocation_queue(
 s.org,s.property,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date) q
 WHERE s.pilot AND q.source_line_id=s.fee),1::bigint,'the October preparation queue includes the late fee');
SELECT is((SELECT count(*) FROM fee_scope s CROSS JOIN LATERAL public.get_owner_event_allocation_queue(
 s.org,s.property,'USD',s.month_start,(s.month_start+interval '1 month - 1 day')::date) q
 WHERE s.pilot AND q.source_line_id=s.cash),1::bigint,'the October preparation queue includes its held-cash settlement');

SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,'fee-month-prepare') FROM fee_scope WHERE pilot;
SELECT is((SELECT sum(e.balance_effect) FROM fee_scope s JOIN public.property_account_entries e ON e.property_id=s.property
 WHERE s.pilot AND e.event_date<(s.month_start+interval '1 month')::date),545::numeric,
 'the authenticated report reader sees the corrected balance through the invoker view');
SELECT is((SELECT sum(m.signed_amount) FROM fee_scope s JOIN public.owner_component_movements m ON m.property_id=s.property
 WHERE s.pilot AND m.component='ips_held_owner_cash' AND m.event_date<(s.month_start+interval '1 month')::date),545::numeric,
 'preparing the real owner statement includes the $70 fee once');
SELECT is((SELECT sum(c.closing_amount) FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE s.pilot AND p.month_start=s.month_start AND c.component='ips_held_owner_cash'),545::numeric,
 'the generated statement period closes at $545');
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,'fee-month-prepare-again') FROM fee_scope WHERE pilot;
SELECT is((SELECT sum(m.signed_amount) FROM fee_scope s JOIN public.owner_component_movements m ON m.property_id=s.property
 WHERE s.pilot AND m.component='ips_held_owner_cash'),545::numeric,'preparing again does not deduct the fee twice');
SELECT is((SELECT count(*) FROM fee_scope s CROSS JOIN LATERAL public.get_owner_event_allocation_queue(
 s.org,s.property,'USD',(s.month_start+interval '1 month')::date,(s.month_start+interval '2 months - 1 day')::date) q
 WHERE s.pilot AND q.source_line_id IN (s.fee,s.cash)),0::bigint,'the same fee and settlement do not reappear in November');
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,(month_start+interval '1 month')::date,'fee-month-next') FROM fee_scope WHERE pilot;
SELECT is((SELECT sum(c.opening_amount) FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE s.pilot AND p.month_start=(s.month_start+interval '1 month')::date AND c.component='ips_held_owner_cash'),545::numeric,
 'November carries forward the corrected October closing balance');
RESET ROLE;
SELECT is((SELECT f.fee_date FROM fee_scope s JOIN public.management_fee_occurrences f ON f.id=s.fee WHERE s.pilot),
 (SELECT (month_start+interval '1 month 25 days')::date FROM fee_scope WHERE pilot),'raw posting evidence is retained');
SELECT is((SELECT app_private.owner_fee_cash_event_date(c) FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE s.scenario='same_month'),
 (SELECT month_start+14 FROM fee_scope WHERE scenario='same_month'),'same-month fee settlements keep their actual date');
SELECT is((SELECT app_private.owner_fee_cash_event_date(jsonb_populate_record(c,
 jsonb_build_object('allocation_date',(s.month_start+interval '1 month 25 days')::date)))
 FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE s.scenario='same_month'),
 (SELECT (month_start+interval '1 month 25 days')::date FROM fee_scope WHERE scenario='same_month'),
 'a fee already dated to its rental month keeps a later cash settlement date');
SELECT is((SELECT app_private.owner_fee_cash_event_date(c) FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE s.scenario='non_rent'),
 (SELECT (month_start+interval '1 month 25 days')::date FROM fee_scope WHERE scenario='non_rent'),'non-rent fee settlements keep their actual date');
SELECT is((SELECT app_private.owner_fee_cash_event_date(jsonb_populate_record(c,jsonb_build_object('id',gen_random_uuid(),'reversal_of_id',c.id)))
 FROM fee_scope s JOIN public.owner_charge_cash_allocations c ON c.id=s.cash WHERE s.pilot),
 (SELECT (month_start+interval '1 month 25 days')::date FROM fee_scope WHERE pilot),'an explicit cash reversal retains its correction date');
-- Bellavita has an empty draft despite real rent/cost sources. Preparation must
-- assign those sources even though held cash returns to zero after spending.
SET LOCAL ROLE authenticated;
SELECT public.prepare_pilot_owner_statement_draft(org,property,owner_id,month_start,'bellavita-prepare') FROM fee_scope WHERE scenario='bellavita';
SELECT is((SELECT sum(e.balance_effect) FROM fee_scope s JOIN public.property_account_entries e ON e.property_id=s.property
 WHERE s.scenario='bellavita' AND e.event_date<(s.month_start+interval '1 month')::date),(-142)::numeric,
 'Bellavita account retains 450 rent less 592 costs');
SELECT is((SELECT count(*) FROM fee_scope s JOIN public.owner_component_movements m ON m.property_id=s.property
 WHERE s.scenario='bellavita' AND m.component='ips_held_owner_cash'),4::bigint,
 'Bellavita statement shows the receipt and three held-cash expense payments');
SELECT is((SELECT sum(c.closing_amount) FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE s.scenario='bellavita' AND c.component='ips_held_owner_cash'),0::numeric,
 'Bellavita held cash closes at zero after all 450 received is spent');
SELECT is((SELECT sum(c.closing_amount) FROM fee_scope s JOIN public.owner_balance_periods p ON p.property_id=s.property
 JOIN public.owner_balance_period_components c ON c.owner_balance_period_id=p.id
 WHERE s.scenario='bellavita' AND c.component='owner_due_to_ips'),142::numeric,
 'Bellavita retains the separate 142 advanced by IPS');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
