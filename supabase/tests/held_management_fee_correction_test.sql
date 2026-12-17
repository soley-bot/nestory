BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

-- Synthetic Pilot property. Each lease has one paid invoice. The first fee
-- has not yet been assigned to the owner, the second is already on the ledger.
CREATE TEMP TABLE lease_rent_state (
 organization_id uuid DEFAULT '752a87b8-bd04-4a45-9cb8-00687af66e73',
 super_admin_id uuid DEFAULT gen_random_uuid(), finance_manager_id uuid DEFAULT gen_random_uuid(),
 property_id uuid DEFAULT gen_random_uuid(), owner_id uuid DEFAULT gen_random_uuid(),
 current_period_start date, source_id uuid
) ON COMMIT DROP;
INSERT INTO lease_rent_state DEFAULT VALUES;
GRANT SELECT ON lease_rent_state TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT actor,'authenticated','authenticated',actor||'@test.invalid','{}','{}'
FROM lease_rent_state s CROSS JOIN LATERAL unnest(ARRAY[s.super_admin_id,s.finance_manager_id]) actor;
INSERT INTO public.organizations(id,name,slug)
SELECT organization_id,'Synthetic fee cases','held-fee-pilot-test' FROM lease_rent_state ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT organization_id,super_admin_id,'super_admin' FROM lease_rent_state
UNION ALL SELECT organization_id,finance_manager_id,'finance_manager' FROM lease_rent_state;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property_id,organization_id,'Synthetic property','TEST-HELD','apartment' FROM lease_rent_state;
INSERT INTO public.people(id,organization_id,display_name)
SELECT owner_id,organization_id,'Synthetic owner' FROM lease_rent_state;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT organization_id,owner_id,'owner','active' FROM lease_rent_state;
INSERT INTO public.property_owners(organization_id,property_id,person_id,ownership_percent,is_primary,started_on)
SELECT organization_id,property_id,owner_id,100,true,current_date-730 FROM lease_rent_state;
INSERT INTO public.rent_policy_versions(organization_id,version_number,effective_from,supported_frequencies,
 rent_calculation_timezone,due_day_source,policy_default_due_day,short_month_due_day_rule,lease_start_proration_rule,
 lease_end_proration_rule,notice_period_charging_rule,mid_period_rent_change_rule,concessions_support_state,
 rent_free_support_state,waivers_support_state,lifecycle,created_by,updated_by,approved_at,approved_by)
SELECT s.organization_id,(SELECT coalesce(max(p.version_number),0)+1 FROM public.rent_policy_versions p
 WHERE p.organization_id=s.organization_id),current_date-365,ARRAY['monthly']::text[],'Asia/Bangkok',
 'policy_default',5,'last_calendar_day','actual_days','actual_days','through_lease_end','prorate_actual_days',
 'unsupported','unsupported','unsupported','approved',s.super_admin_id,s.super_admin_id,now(),s.super_admin_id
FROM lease_rent_state s ON CONFLICT (organization_id,effective_from) WHERE lifecycle='approved' DO NOTHING;
UPDATE lease_rent_state SET current_period_start=date_trunc('month',app_private.rent_business_date(organization_id))::date;

CREATE TEMP TABLE held_cases(name text PRIMARY KEY,month_start date,rent numeric,previous numeric,target numeric,
 unit_id uuid DEFAULT gen_random_uuid(), tenant_id uuid DEFAULT gen_random_uuid(), lease_id uuid DEFAULT gen_random_uuid(),
 invoice_id uuid,payment_id uuid,fee_id uuid,cash_id uuid,payment_date date,preview jsonb,result jsonb,
 original_tenant jsonb,original_fee jsonb,original_cash jsonb);
INSERT INTO held_cases(name,month_start,rent,previous,target)
 SELECT 'reduce',(current_period_start-interval '2 months')::date,1900,190,155 FROM lease_rent_state
 UNION ALL SELECT 'zero',(current_period_start-interval '1 month')::date,1000,100,0 FROM lease_rent_state;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit_id,organization_id,property_id,name FROM held_cases CROSS JOIN lease_rent_state;
INSERT INTO public.people(id,organization_id,display_name)
SELECT tenant_id,organization_id,'Tenant '||name FROM held_cases CROSS JOIN lease_rent_state;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT organization_id,tenant_id,'tenant','active' FROM held_cases CROSS JOIN lease_rent_state;
SET LOCAL session_replication_role=replica;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,created_by,updated_by)
SELECT lease_id,organization_id,property_id,unit_id,tenant_id,'active',super_admin_id,super_admin_id
FROM held_cases CROSS JOIN lease_rent_state;
SET LOCAL session_replication_role=origin;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
 rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT organization_id,lease_id,2,current_period_start-200,current_period_start+90,rent,'USD',5,'monthly','active',
 'authoritative',now(),super_admin_id,super_admin_id,super_admin_id FROM held_cases CROSS JOIN lease_rent_state;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,
 collection_route,management_fee_mode,management_fee_value,charge_management_fee_when_active,
 full_management_fee_during_proration,billing_recipient_kind,billing_recipient_person_id,
 rent_calculation_timezone,short_month_due_day_rule,lease_start_proration_rule,lease_end_proration_rule,
 mid_period_rent_change_rule,charge_through_lease_end,rule_source,confirmed_at,confirmed_by,created_by,updated_by)
SELECT organization_id,lease_id,property_id,current_period_start-200,current_period_start+90,
 'through_ips','percentage',10,true,false,'individual',tenant_id,'Asia/Bangkok','last_calendar_day',
 'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),super_admin_id,super_admin_id,super_admin_id
FROM held_cases CROSS JOIN lease_rent_state;

-- Explicit, approved zero balances allow a real statement rebuild below.
SET LOCAL session_replication_role = replica;
INSERT INTO public.owner_opening_balance_requests (
 organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,request_kind,proposed_amount,status,reason,source_reference,
 evidence_sha256,payload_hash,submitted_by,reviewed_at,reviewed_by,review_reason)
SELECT s.organization_id,s.property_id,r.owner_person_id,r.property_owner_id,r.ownership_percent,r.ownership_roster_hash,
 'USD',d.start_on,c.component,'initial',0,'approved','Synthetic known-zero opening','held fee fixture',
 repeat('1',64),repeat('2',64),s.super_admin_id,now(),s.finance_manager_id,'Synthetic approval'
FROM lease_rent_state s CROSS JOIN LATERAL (SELECT (s.current_period_start-interval '2 months')::date start_on) d
CROSS JOIN LATERAL app_private.validate_owner_roster_on_date(s.organization_id,s.property_id,d.start_on) r
CROSS JOIN unnest(enum_range(NULL::public.owner_balance_component)) c(component);
INSERT INTO public.owner_opening_balance_entries (
 request_id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,entry_kind,signed_amount,created_by)
SELECT id,organization_id,property_id,owner_person_id,property_owner_id,ownership_percent_snapshot,ownership_roster_hash,
 currency,effective_date,component,'opening',0,reviewed_by
FROM public.owner_opening_balance_requests WHERE property_id=(SELECT property_id FROM lease_rent_state);
SET LOCAL session_replication_role = origin;

-- Generation, payments, cash application and corrections run all triggers.
SELECT set_config('request.jwt.claim.sub',(SELECT super_admin_id::text FROM lease_rent_state),true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
UPDATE lease_rent_state SET source_id=public.create_financial_reconciliation_source(
 organization_id,'HELDFEE','Held fee correction bank','bank','organization_pooled','USD',NULL,'****1130');
UPDATE held_cases c SET payment_date=c.month_start+7,
 invoice_id=app_private.generate_simple_lease_rent_invoice(s.organization_id,
 c.lease_id,
 c.month_start,CASE c.name WHEN 'reduce' THEN s.current_period_start ELSE c.month_start END,
 'manual_recovery',s.super_admin_id) FROM lease_rent_state s;
UPDATE held_cases c SET payment_id=public.record_tenant_invoice_payment_with_account(s.organization_id,
 c.invoice_id,c.rent,c.payment_date,
 (SELECT account_id FROM public.finance_account_source_links WHERE organization_id=s.organization_id AND source_id=s.source_id),
 'Original tenant receipt',jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',c.rent)),
 'held-fee-receipt-'||c.name)
FROM lease_rent_state s,public.tenant_invoice_lines l WHERE l.invoice_id=c.invoice_id AND l.line_type='rent';
SELECT public.allocate_owner_event(s.organization_id,'tenant_rent_receipt',a.id,'held-receipt-owner-'||a.id::text)
FROM public.tenant_invoice_payment_allocations a JOIN held_cases c ON c.payment_id=a.payment_id
CROSS JOIN lease_rent_state s;
SELECT app_private.apply_available_owner_cash(s.organization_id,s.property_id,c.payment_date,s.super_admin_id)
FROM held_cases c CROSS JOIN lease_rent_state s ORDER BY c.payment_date;
SELECT public.allocate_owner_event(s.organization_id,'management_fee_occurrence',f.id,'held-fee-owner-'||f.id::text)
FROM public.management_fee_occurrences f JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
CROSS JOIN lease_rent_state s WHERE c.name='zero' ORDER BY f.fee_date;
SELECT public.allocate_owner_event(s.organization_id,'owner_invoice_payment',a.id,'held-payment-owner-'||a.id::text)
FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
CROSS JOIN lease_rent_state s WHERE a.organization_id=s.organization_id AND c.name='zero';
UPDATE held_cases c SET fee_id=f.id FROM public.management_fee_occurrences f WHERE f.tenant_invoice_id=c.invoice_id;
UPDATE held_cases c SET cash_id=a.id,payment_date=a.allocation_date
FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
WHERE l.source_type='management_fee' AND l.source_id=c.fee_id AND a.reversal_of_id IS NULL;

CREATE FUNCTION pg_temp.held_preview(p_name text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.preview_historical_rent_correction(s.organization_id,c.invoice_id,c.rent,
 extract(day from i.due_date)::integer,c.target) FROM held_cases c CROSS JOIN lease_rent_state s
 JOIN public.tenant_invoices i ON i.organization_id=s.organization_id WHERE c.name=p_name AND i.id=c.invoice_id;
$$;
CREATE FUNCTION pg_temp.held_apply(p_name text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.correct_historical_rent(s.organization_id,c.invoice_id,c.rent,
 extract(day from i.due_date)::integer,'Verified one month held management fee correction',
 c.preview->>'previewHash','held-fee-correction-'||c.name,c.target)
 FROM held_cases c CROSS JOIN lease_rent_state s JOIN public.tenant_invoices i ON i.organization_id=s.organization_id
 WHERE c.name=p_name AND i.id=c.invoice_id;
$$;
CREATE FUNCTION pg_temp.held_tenant_evidence(p_invoice uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
 'invoice',(SELECT to_jsonb(i) FROM public.tenant_invoices i WHERE i.id=p_invoice),
 'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.tenant_invoice_lines l WHERE l.invoice_id=p_invoice),
 'payments',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.tenant_invoice_payments p WHERE p.invoice_id=p_invoice),
 'allocations',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.tenant_invoice_payment_allocations a
 JOIN public.tenant_invoice_payments p ON p.id=a.payment_id WHERE p.invoice_id=p_invoice),
 'income',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.finance_income_items i
 JOIN public.tenant_invoice_lines l ON l.income_item_id=i.id WHERE l.invoice_id=p_invoice),
 'receiptOwnerEvents',(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.owner_event_allocation_sets e
 JOIN public.tenant_invoice_payment_allocations a ON a.id=e.source_line_id
 JOIN public.tenant_invoice_payments p ON p.id=a.payment_id WHERE p.invoice_id=p_invoice AND e.source_type='tenant_rent_receipt'));
$$;
UPDATE held_cases c SET original_tenant=pg_temp.held_tenant_evidence(c.invoice_id),
 original_fee=(SELECT to_jsonb(f) FROM public.management_fee_occurrences f WHERE f.id=c.fee_id),
 original_cash=(SELECT to_jsonb(a) FROM public.owner_charge_cash_allocations a WHERE a.id=c.cash_id);
GRANT SELECT,UPDATE ON held_cases TO authenticated;
SELECT ok(NOT has_function_privilege('authenticated',
 'app_private.pilot_held_fee_plan(public.management_fee_occurrences,numeric,date)','EXECUTE'),
 'the private settlement reader is not callable by staff');
-- Simulate a concurrent extra deduction and roll the fixture back after checking the block.
DO $guard$
BEGIN
  BEGIN
    INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
    SELECT a.organization_id,a.property_id,a.owner_invoice_line_id,a.allocation_date,1,a.created_by
    FROM public.owner_charge_cash_allocations a JOIN held_cases c ON c.cash_id=a.id WHERE c.name='reduce';
    IF NOT (pg_temp.held_preview('reduce')->'blockers' @> '[{"code":"management_fee_held_review"}]'::jsonb) THEN
      RAISE EXCEPTION 'A second active debit must block the fee edit';
    END IF;
    RAISE EXCEPTION USING ERRCODE='PFT01';
  EXCEPTION WHEN SQLSTATE 'PFT01' THEN NULL;
  END;
END;
$guard$;
SET LOCAL ROLE authenticated;
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE
 property_id=(SELECT property_id FROM lease_rent_state) AND component='ips_held_owner_cash'),2800::numeric,
 'tenant receipts and the assigned 100 fee are in the ledger; original 190 fee is still unassigned');
SELECT ok((SELECT bool_and(c.cash_id IS NOT NULL AND a.amount=c.previous) FROM held_cases c
 LEFT JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id),'both original fees are fully settled from held cash');

SELECT ok(NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets e JOIN held_cases c
 ON e.source_line_id IN (c.fee_id,c.cash_id) WHERE c.name='reduce'),
 '190 fee and its held payment have not yet been allocated into owner events');
SELECT is((SELECT sum(c.rent) FROM held_cases c)-(SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a
 WHERE a.property_id=(SELECT property_id FROM lease_rent_state)),2610::numeric,
 'cash evidence proves 2610 available before correction, including the unassigned held fee');
UPDATE held_cases SET preview=pg_temp.held_preview(name);
SELECT ok((SELECT bool_and((preview->>'canApply')::boolean) FROM held_cases),'fully held fees can be reduced, including to zero');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.owner_event_allocation_sets e JOIN held_cases c
 ON e.source_line_id IN (c.fee_id,c.cash_id) WHERE c.name='reduce'),
 'checking an amount leaves the unassigned owner events untouched');
SELECT is((SELECT preview->'heldFeeCorrection' FROM held_cases WHERE name='reduce'),
 (SELECT jsonb_build_object('previousAmount',190,'correctedAmount',155,'ownerBalanceIncrease',35,'paymentDate',payment_date)
 FROM held_cases WHERE name='reduce'),'preview explains the 35 cash release and original payment date');
SELECT is((SELECT (preview->'heldFeeCorrection'->>'ownerBalanceIncrease')::numeric FROM held_cases WHERE name='zero'),100::numeric,
 'zero fee preview releases the full 100');
UPDATE held_cases SET target=100000 WHERE name='reduce';
SELECT ok((pg_temp.held_preview('reduce')->'blockers') @> '[{"code":"management_fee_held_insufficient_cash"}]'::jsonb,
 'an increase beyond available held funds is blocked');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='reduce';
SELECT throws_ok($$SELECT pg_temp.held_apply('reduce')$$,'55000','historical_rent_correction_blocked','apply cannot bypass insufficient held funds');
UPDATE held_cases SET target=155,preview=NULL WHERE name='reduce';
UPDATE held_cases SET preview=pg_temp.held_preview(name);
SELECT public.set_financial_month_lock((SELECT organization_id FROM lease_rent_state),
 (SELECT month_start FROM held_cases WHERE name='reduce'),true,'Held fee locked month test');
SELECT ok((pg_temp.held_preview('reduce')->'blockers') @> '[{"code":"financial_month_locked"}]'::jsonb,
 'a locked original month blocks held fee correction');
SELECT public.set_financial_month_lock((SELECT organization_id FROM lease_rent_state),
 (SELECT month_start FROM held_cases WHERE name='reduce'),false,'Reopen held fee fixture');
UPDATE held_cases SET preview=pg_temp.held_preview(name);
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='reduce'$$,'190 held fee is corrected to 155');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE
 property_id=(SELECT property_id FROM lease_rent_state) AND component='ips_held_owner_cash'),2645::numeric,
 '35 becomes available to the owner without another tenant receipt');

SELECT is((SELECT sum(c.rent) FROM held_cases c)-(SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a
 WHERE a.property_id=(SELECT property_id FROM lease_rent_state)),2645::numeric,
 'held settlement evidence proves the 35 increase in available owner cash');
SELECT is((SELECT f.settlement_status FROM public.management_fee_occurrences f JOIN held_cases c
 ON f.supersedes_occurrence_id=c.fee_id WHERE c.name='reduce'),'held_cash'::text,
 '155 successor is visibly settled from held cash');
SELECT throws_ok($$SELECT pg_temp.held_apply('zero')$$,'40001','historical_rent_preview_stale',
 'a changed owner balance invalidates a previously checked amount');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='zero';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='zero'$$,'100 held fee is fully reversed to zero');
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE
 property_id=(SELECT property_id FROM lease_rent_state) AND component='ips_held_owner_cash'),2745::numeric,
 'zero correction releases the remaining 100');
SELECT is(pg_temp.held_apply(name),result,name||' duplicate submission returns the original result') FROM held_cases;
SELECT is((SELECT sum(signed_amount) FROM public.owner_component_movements WHERE
 property_id=(SELECT property_id FROM lease_rent_state) AND component='ips_held_owner_cash'),2745::numeric,
 'duplicate submits do not release cash twice');
SELECT ok((SELECT bool_and(original_tenant=pg_temp.held_tenant_evidence(invoice_id)) FROM held_cases),
 'tenant invoice, income, paid 1900/1000 receipts and owner receipt allocation evidence are unchanged');
SELECT ok((SELECT bool_and(c.original_fee=to_jsonb(f) AND c.original_cash=to_jsonb(a)) FROM held_cases c
 JOIN public.management_fee_occurrences f ON f.id=c.fee_id JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id),
 'original fee and held cash evidence remain byte-equivalent');
SELECT is((SELECT count(*) FROM public.tenant_invoice_corrections WHERE tenant_invoice_id IN (SELECT invoice_id FROM held_cases)
 AND action='management_fee'),2::bigint,'one correction per invoice survives retries');
SELECT is((SELECT sum(f.amount) FROM public.management_fee_occurrences f WHERE f.tenant_invoice_id=c.invoice_id),c.target,
 c.name||' signed fee occurrences net to corrected amount') FROM held_cases c;
SELECT is((SELECT sum(l.amount) FROM public.owner_invoice_lines l JOIN public.management_fee_occurrences f ON f.id=l.source_id
 WHERE l.source_type='management_fee' AND f.tenant_invoice_id=c.invoice_id),c.target,
 c.name||' owner charges net to corrected amount') FROM held_cases c;
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id WHERE l.source_type='management_fee' AND f.tenant_invoice_id=c.invoice_id),c.target,
 c.name||' held fee settlements net to corrected amount') FROM held_cases c;
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id WHERE l.source_type='management_fee' AND f.tenant_invoice_id=c.invoice_id
 AND a.amount>0 AND a.reversal_of_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=a.id)),
 CASE c.name WHEN 'reduce' THEN 1 ELSE 0 END::bigint,c.name||' has exactly the expected active held settlement') FROM held_cases c;
SELECT ok(NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE l.source_type='management_fee' AND a.allocation_date<>c.payment_date),
 'reversal and corrected fee retain the original historical payment date');
SELECT is((SELECT sum(e.signed_amount) FROM lease_rent_state s CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(
 s.organization_id,s.property_id,'USD',c.month_start,(c.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE e.economic_class='owner_expense'),c.target,c.name||' owner report shows corrected fee') FROM held_cases c;
SELECT is((SELECT sum(e.signed_amount) FROM lease_rent_state s CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 s.organization_id,s.property_id,'USD',c.month_start,(c.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_expense'),c.target,c.name||' P&L shows corrected fee') FROM held_cases c;
SELECT is((SELECT sum(e.signed_amount) FROM lease_rent_state s CROSS JOIN LATERAL public.get_report_profit_loss_events_page(
 s.organization_id,s.property_id,'USD',c.month_start,(c.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE e.economic_class='owner_income'),c.rent,c.name||' P&L rent income stays unchanged') FROM held_cases c;
SELECT public.prepare_pilot_owner_statement_draft(s.organization_id,s.property_id,s.owner_id,c.month_start,
 'held-fee-review-'||c.invoice_id) FROM lease_rent_state s CROSS JOIN held_cases c WHERE c.name='reduce';
SELECT public.prepare_pilot_owner_statement_draft(s.organization_id,s.property_id,s.owner_id,c.month_start,
 'held-fee-recheck-'||c.invoice_id) FROM lease_rent_state s CROSS JOIN held_cases c WHERE c.name='reduce';
SELECT is((SELECT sum(b.closing_amount) FROM public.owner_balance_periods p
 JOIN public.owner_balance_period_components b ON b.owner_balance_period_id=p.id
 WHERE p.property_id=s.property_id AND p.month_start=c.month_start AND b.component='ips_held_owner_cash'),
 1745::numeric,'draft after two refreshes leaves 1900 less exactly one 155 deduction')
 FROM lease_rent_state s CROSS JOIN held_cases c WHERE c.name='reduce';
SELECT is((SELECT sum(b.closing_amount) FROM public.owner_balance_periods p
 JOIN public.owner_balance_period_components b ON b.owner_balance_period_id=p.id
 WHERE p.property_id=s.property_id AND p.month_start=c.month_start AND b.component='owner_due_to_ips'),
 0::numeric,'the statement does not ask the owner to pay the fee again')
 FROM lease_rent_state s CROSS JOIN held_cases c WHERE c.name='reduce';
SELECT is((SELECT sum(l.signed_amount::numeric) FROM public.get_owner_balance_source_ledger(
 s.organization_id,s.property_id,s.owner_id,'USD',c.month_start,c.month_start) l
 WHERE l.component='ips_held_owner_cash'),1745::numeric,'owner ledger agrees with refreshed statement')
 FROM lease_rent_state s CROSS JOIN held_cases c WHERE c.name='reduce';
SELECT is((SELECT sum(r.consumed_amount) FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.id=r.consumer_movement_id
 WHERE m.property_id=s.property_id AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements rev
 WHERE rev.reversal_of_movement_id=m.id)),155::numeric,'only 155 remains reserved from real owner receipts')
 FROM lease_rent_state s;
-- A November-style fee was issued on day 26, after rent arrived on day 6,
-- and deducted on December 8. Keep accrual in November and cash in December.
RESET ROLE;
INSERT INTO held_cases(name,month_start,rent,previous,target,unit_id,tenant_id,lease_id)
SELECT 'late',(month_start+interval '1 month')::date,rent,previous,target,unit_id,tenant_id,lease_id
FROM held_cases WHERE name='reduce';
-- A separate current-month fee uses the same cash date. That month's
-- unpaid rent must stay unpaid even after both fee corrections.
INSERT INTO held_cases(name,month_start,rent,previous,target,unit_id,tenant_id,lease_id)
SELECT 'current',(month_start+interval '1 month')::date,rent,previous,target,unit_id,tenant_id,lease_id
FROM held_cases WHERE name='late';
UPDATE held_cases c SET invoice_id=app_private.generate_simple_lease_rent_invoice(s.organization_id,
 c.lease_id,c.month_start,CASE c.name WHEN 'late' THEN c.month_start+25 ELSE c.month_start END,
 'manual_recovery',s.super_admin_id)
FROM lease_rent_state s WHERE c.name IN ('late','current');
UPDATE held_cases c SET fee_id=f.id FROM public.management_fee_occurrences f
WHERE c.name IN ('late','current') AND f.tenant_invoice_id=c.invoice_id;
-- Reproduce the imported issued dates without disabling triggers for the save.
SET LOCAL session_replication_role=replica;
UPDATE public.management_fee_occurrences f SET fee_date=c.month_start+25
FROM held_cases c WHERE c.name='late' AND f.id=c.fee_id;
UPDATE public.owner_invoice_lines l SET recognized_on=c.month_start+25
FROM held_cases c WHERE c.name='late' AND l.source_type='management_fee' AND l.source_id=c.fee_id;
SET LOCAL session_replication_role=origin;
UPDATE held_cases c SET payment_id=public.record_tenant_invoice_payment_with_account(s.organization_id,
 c.invoice_id,c.rent,c.month_start+5,
 (SELECT account_id FROM public.finance_account_source_links WHERE organization_id=s.organization_id AND source_id=s.source_id),
 'Rent before the later fee deduction',jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',c.rent)),
 'held-fee-receipt-late')
FROM lease_rent_state s,public.tenant_invoice_lines l
WHERE c.name='late' AND l.invoice_id=c.invoice_id AND l.line_type='rent';
SELECT public.allocate_owner_event(s.organization_id,'tenant_rent_receipt',a.id,'held-receipt-owner-'||a.id::text)
FROM public.tenant_invoice_payment_allocations a JOIN held_cases c ON c.payment_id=a.payment_id
CROSS JOIN lease_rent_state s WHERE c.name='late';
SELECT app_private.apply_available_owner_cash(s.organization_id,s.property_id,
 (c.month_start+interval '1 month')::date+7,s.super_admin_id)
FROM held_cases c CROSS JOIN lease_rent_state s WHERE c.name='late';
UPDATE held_cases c SET cash_id=a.id,payment_date=a.allocation_date
FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
WHERE c.name IN ('late','current') AND l.source_type='management_fee' AND l.source_id=c.fee_id AND a.reversal_of_id IS NULL;
UPDATE held_cases c SET original_tenant=pg_temp.held_tenant_evidence(c.invoice_id),
 original_fee=(SELECT to_jsonb(f) FROM public.management_fee_occurrences f WHERE f.id=c.fee_id),
 original_cash=(SELECT to_jsonb(a) FROM public.owner_charge_cash_allocations a WHERE a.id=c.cash_id)
WHERE name IN ('late','current');
SELECT is((SELECT app_private.owner_management_fee_event_date(f) FROM public.management_fee_occurrences f
 JOIN held_cases c ON c.fee_id=f.id WHERE c.name='late'),
 (SELECT month_start FROM held_cases WHERE name='late'),'late fee accrues in its rental month');
SELECT is((SELECT payment_date FROM held_cases WHERE name='late'),
 (SELECT (month_start+interval '1 month')::date+7 FROM held_cases WHERE name='late'),
 'late fee fixture has the original deduction on the eighth of the following month');
-- The expanded rule must still reject an earlier or non-adjacent deduction.
DO $guard$
DECLARE delta integer;
BEGIN
  FOREACH delta IN ARRAY ARRAY[-1,2] LOOP
    BEGIN
      SET LOCAL session_replication_role=replica;
      UPDATE public.owner_charge_cash_allocations a
        SET allocation_date=(c.month_start+make_interval(months=>delta))::date+7
        FROM held_cases c WHERE c.name='late' AND a.id=c.cash_id;
      SET LOCAL session_replication_role=origin;
      IF NOT (pg_temp.held_preview('late')->'blockers' @> '[{"code":"management_fee_held_review"}]'::jsonb) THEN
        RAISE EXCEPTION 'A non-adjacent or earlier deduction must stay blocked';
      END IF;
      RAISE EXCEPTION USING ERRCODE='PFT01';
    EXCEPTION WHEN SQLSTATE 'PFT01' THEN NULL;
    END;
  END LOOP;
END;
$guard$;
SET LOCAL ROLE authenticated;
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='late';
SELECT ok((SELECT (preview->>'canApply')::boolean FROM held_cases WHERE name='late'),
 'a fully held fee paid in the following month can be reduced');
SELECT is((SELECT preview->'heldFeeCorrection' FROM held_cases WHERE name='late'),
 (SELECT jsonb_build_object('previousAmount',190,'correctedAmount',155,'ownerBalanceIncrease',35,'paymentDate',payment_date)
 FROM held_cases WHERE name='late'),'late fee preview explains the 35 release on the original deduction date');
SELECT public.set_financial_month_lock((SELECT organization_id FROM lease_rent_state),
 (SELECT date_trunc('month',payment_date)::date FROM held_cases WHERE name='late'),true,'Lock late fee settlement month');
SELECT ok(NOT (pg_temp.held_preview('late')->>'canApply')::boolean,
 'locking the later cash month blocks the correction');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='late';
SELECT throws_ok($$SELECT pg_temp.held_apply('late')$$,'55000','Financial month is locked',
 'save cannot bypass the locked later cash month');
SELECT public.set_financial_month_lock((SELECT organization_id FROM lease_rent_state),
 (SELECT date_trunc('month',payment_date)::date FROM held_cases WHERE name='late'),false,'Reopen late fee settlement month');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='late';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='late'$$,
 '190 fee with a later deduction is corrected to 155');
SELECT is(pg_temp.held_apply(name),result,'late fee duplicate save returns the existing correction')
FROM held_cases WHERE name='late';
SELECT is((SELECT count(*) FROM public.tenant_invoice_corrections t JOIN held_cases c ON c.invoice_id=t.tenant_invoice_id
 WHERE c.name='late' AND t.action='management_fee'),1::bigint,'later deduction has one correction after retry');
SELECT ok((SELECT original_tenant=pg_temp.held_tenant_evidence(invoice_id) FROM held_cases WHERE name='late'),
 'late correction preserves rent, its payment date and receipt allocation');
SELECT ok((SELECT c.original_fee=to_jsonb(f) AND c.original_cash=to_jsonb(a) FROM held_cases c
 JOIN public.management_fee_occurrences f ON f.id=c.fee_id JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id
 WHERE c.name='late'),'late correction preserves the original fee and cash evidence');
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE c.name='late' AND l.source_type='management_fee'),155::numeric,
 'later original, reversal and replacement deductions net to 155');
SELECT is((SELECT count(*) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE c.name='late' AND l.source_type='management_fee' AND a.amount>0 AND a.reversal_of_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=a.id)),1::bigint,
 'later fee has one active deduction');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE c.name='late' AND l.source_type='management_fee' AND a.allocation_date<>c.payment_date),
 'late reversal and replacement preserve the cash date');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m CROSS JOIN held_cases c
 WHERE c.name='late' AND m.property_id=(SELECT property_id FROM lease_rent_state)
 AND m.event_date=c.payment_date AND m.component='ips_held_owner_cash'),-155::numeric,
 'cash ledger deducts exactly 155 on the original later date');
SELECT is((SELECT sum(e.signed_amount) FROM lease_rent_state s CROSS JOIN held_cases c
 CROSS JOIN LATERAL public.get_report_profit_loss_events_page(s.organization_id,s.property_id,'USD',
 c.month_start,(c.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100,true) e
 WHERE c.name='late' AND e.economic_class='owner_expense'),155::numeric,
 'P&L keeps the corrected expense in the rental month');
SELECT is((SELECT sum(e.signed_amount) FROM lease_rent_state s CROSS JOIN held_cases c
 CROSS JOIN LATERAL public.get_owner_profit_loss_events_page(s.organization_id,s.property_id,'USD',
 c.month_start,(c.month_start+interval '1 month - 1 day')::date,NULL,NULL,NULL,100) e
 WHERE c.name='late' AND e.economic_class='owner_expense'),155::numeric,
 'owner report keeps the corrected expense in the rental month');
SELECT ok((SELECT c.payment_date=(SELECT payment_date FROM held_cases WHERE name='late')
 AND c.original_fee=to_jsonb(f) AND c.original_cash=to_jsonb(a)
 AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r WHERE r.reversal_of_id=a.id)
 FROM held_cases c JOIN public.management_fee_occurrences f ON f.id=c.fee_id
 JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id WHERE c.name='current'),
 'the other deduction on the same day stays active and unchanged');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='current';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='current'$$,
 'the current fee can be reduced independently without recording rent');
SELECT is(pg_temp.held_apply(name),result,'a shared payment date cannot duplicate the current correction')
 FROM held_cases WHERE name='current';
SELECT ok((SELECT original_tenant=pg_temp.held_tenant_evidence(invoice_id)
 AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments p WHERE p.invoice_id=c.invoice_id)
 FROM held_cases c WHERE name='current'),'current tenant rent stays unpaid');
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE c.name IN ('reduce','late','current') AND l.source_type='management_fee'),465::numeric,
 'three corrected fees leave 465 deducted instead of 570');
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m CROSS JOIN held_cases c
 WHERE c.name='late' AND m.property_id=(SELECT property_id FROM lease_rent_state)
 AND m.event_date=c.payment_date AND m.component='ips_held_owner_cash'),-310::numeric,
 'two independent deductions on the same date leave exactly 310 on the cash ledger');
SELECT is((SELECT sum(r.consumed_amount) FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.id=r.consumer_movement_id
 WHERE m.property_id=s.property_id AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements rev
 WHERE rev.reversal_of_movement_id=m.id)),465::numeric,'three active fees reserve only the three replacement amounts')
 FROM lease_rent_state s;

-- Four independent increases exercise assignment and payment timing without
-- changing the reduction fixtures or their statement expectations above.
RESET ROLE;
CREATE TEMP TABLE increase_cases (LIKE held_cases INCLUDING DEFAULTS);
INSERT INTO increase_cases(name,month_start,rent,previous,target)
SELECT n,(s.current_period_start-interval '1 month')::date,480,48,50
FROM lease_rent_state s CROSS JOIN unnest(ARRAY[
 'increase_assigned_same','increase_unassigned_same',
 'increase_assigned_late','increase_unassigned_late']) n;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit_id,organization_id,property_id,name FROM increase_cases CROSS JOIN lease_rent_state;
INSERT INTO public.people(id,organization_id,display_name)
SELECT tenant_id,organization_id,'Tenant '||name FROM increase_cases CROSS JOIN lease_rent_state;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT organization_id,tenant_id,'tenant','active' FROM increase_cases CROSS JOIN lease_rent_state;
SET LOCAL session_replication_role=replica;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,created_by,updated_by)
SELECT lease_id,organization_id,property_id,unit_id,tenant_id,'active',super_admin_id,super_admin_id
FROM increase_cases CROSS JOIN lease_rent_state;
SET LOCAL session_replication_role=origin;
INSERT INTO public.lease_terms(organization_id,lease_id,term_sequence,start_date,end_date,rent_amount,rent_currency,
 rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by,created_by,updated_by)
SELECT organization_id,lease_id,2,current_period_start-200,current_period_start+90,rent,'USD',5,'monthly','active',
 'authoritative',now(),super_admin_id,super_admin_id,super_admin_id FROM increase_cases CROSS JOIN lease_rent_state;
INSERT INTO public.lease_billing_terms(organization_id,lease_id,property_id,effective_from,effective_to,
 collection_route,management_fee_mode,management_fee_value,charge_management_fee_when_active,
 full_management_fee_during_proration,billing_recipient_kind,billing_recipient_person_id,
 rent_calculation_timezone,short_month_due_day_rule,lease_start_proration_rule,lease_end_proration_rule,
 mid_period_rent_change_rule,charge_through_lease_end,rule_source,confirmed_at,confirmed_by,created_by,updated_by)
SELECT organization_id,lease_id,property_id,current_period_start-200,current_period_start+90,
 'through_ips','percentage',10,true,false,'individual',tenant_id,'Asia/Bangkok','last_calendar_day',
 'actual_days','actual_days','next_full_month',true,'lease_default_v1',now(),super_admin_id,super_admin_id,super_admin_id
FROM increase_cases CROSS JOIN lease_rent_state;


UPDATE increase_cases c SET payment_date=CASE WHEN c.name LIKE '%late'
 THEN (c.month_start+interval '1 month')::date+7 ELSE c.month_start+7 END,
 invoice_id=app_private.generate_simple_lease_rent_invoice(s.organization_id,c.lease_id,
 c.month_start,c.month_start,'manual_recovery',s.super_admin_id) FROM lease_rent_state s;
-- Settle from the property's existing cash before new receipts auto-apply open charges.
UPDATE increase_cases c SET fee_id=f.id FROM public.management_fee_occurrences f WHERE f.tenant_invoice_id=c.invoice_id;
INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
SELECT s.organization_id,s.property_id,l.id,c.payment_date,c.previous,s.super_admin_id
FROM increase_cases c JOIN public.owner_invoice_lines l ON l.source_type='management_fee' AND l.source_id=c.fee_id
CROSS JOIN lease_rent_state s;
UPDATE public.management_fee_occurrences f SET settlement_status='held_cash'
FROM increase_cases c WHERE f.id=c.fee_id;
UPDATE increase_cases c SET cash_id=a.id FROM public.owner_charge_cash_allocations a
JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id WHERE l.source_id=c.fee_id;
UPDATE increase_cases c SET payment_id=public.record_tenant_invoice_payment_with_account(s.organization_id,
 c.invoice_id,c.rent,c.month_start+5,
 (SELECT account_id FROM public.finance_account_source_links WHERE organization_id=s.organization_id AND source_id=s.source_id),
 'Synthetic increase funding',jsonb_build_array(jsonb_build_object('lineId',l.id,'amount',c.rent)),
 'held-fee-receipt-'||c.name)
FROM lease_rent_state s,public.tenant_invoice_lines l WHERE l.invoice_id=c.invoice_id AND l.line_type='rent';
SELECT public.allocate_owner_event(s.organization_id,'tenant_rent_receipt',a.id,'held-receipt-owner-'||a.id::text)
FROM public.tenant_invoice_payment_allocations a JOIN increase_cases c ON c.payment_id=a.payment_id
CROSS JOIN lease_rent_state s;
SELECT public.allocate_owner_event(s.organization_id,'management_fee_occurrence',c.fee_id,'held-increase-charge-'||c.name)
FROM increase_cases c CROSS JOIN lease_rent_state s WHERE c.name LIKE 'increase_assigned%';
SELECT public.allocate_owner_event(s.organization_id,'owner_invoice_payment',c.cash_id,'held-increase-cash-'||c.name)
FROM increase_cases c CROSS JOIN lease_rent_state s WHERE c.name LIKE 'increase_assigned%';
INSERT INTO held_cases SELECT * FROM increase_cases;
UPDATE held_cases c SET original_tenant=pg_temp.held_tenant_evidence(c.invoice_id),
 original_fee=(SELECT to_jsonb(f) FROM public.management_fee_occurrences f WHERE f.id=c.fee_id),
 original_cash=(SELECT to_jsonb(a) FROM public.owner_charge_cash_allocations a WHERE a.id=c.cash_id)
WHERE name LIKE 'increase_%';

-- The exception subtransaction restores only synthetic fixture changes. The
-- pgTAP assertion is outside it, so its assertion number cannot roll back.
CREATE FUNCTION pg_temp.held_later_reservations_block() RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE s lease_rent_state%ROWTYPE; c held_cases%ROWTYPE; available numeric; result boolean; consumer uuid;
BEGIN
 SELECT * INTO s FROM lease_rent_state;
 SELECT * INTO c FROM held_cases WHERE name='increase_assigned_same';
 BEGIN
  -- Reserve every currently available dollar on a later day. Add subsequent
  -- cash afterwards so the aggregate history can still cover the extra $2,
  -- while none of that new receipt existed on the fee's original cash date.
  SELECT sum(signed_amount) INTO available FROM public.owner_component_movements
  WHERE property_id=s.property_id AND owner_person_id=s.owner_id AND currency='USD'
   AND component='ips_held_owner_cash' AND event_date<=s.current_period_start+8;
  -- Add a synthetic later consumer, then use the real source reservation
  -- routine so all historical source dates and remaining amounts are checked.
  SET LOCAL session_replication_role=replica;
  INSERT INTO public.owner_component_movements(organization_id,property_id,owner_person_id,currency,
   event_date,month_start,component,signed_amount,owner_event_owner_allocation_id,movement_order,created_by)
  SELECT s.organization_id,s.property_id,s.owner_id,'USD',s.current_period_start+8,s.current_period_start,
   'ips_held_owner_cash',-available,m.owner_event_owner_allocation_id,99,s.super_admin_id
  FROM public.owner_component_movements m JOIN public.owner_event_owner_allocations oa ON oa.id=m.owner_event_owner_allocation_id
  JOIN public.owner_event_allocation_sets e ON e.id=oa.allocation_set_id
  JOIN public.tenant_invoice_payment_allocations receipt ON receipt.id=e.source_line_id
  WHERE e.source_type='tenant_rent_receipt' AND receipt.payment_id=c.payment_id AND m.component='ips_held_owner_cash'
  RETURNING id INTO consumer;
  SET LOCAL session_replication_role=origin;
  PERFORM app_private.consume_owner_held_cash(s.organization_id,s.property_id,s.owner_id,'USD',
   s.current_period_start+8,consumer,available,s.super_admin_id);
  SET LOCAL session_replication_role=replica;
  INSERT INTO public.owner_component_movements(organization_id,property_id,owner_person_id,currency,
   event_date,month_start,component,signed_amount,owner_event_owner_allocation_id,movement_order,created_by)
  SELECT s.organization_id,s.property_id,s.owner_id,'USD',s.current_period_start+8,s.current_period_start,
   'ips_held_owner_cash',100,m.owner_event_owner_allocation_id,100,s.super_admin_id
  FROM public.owner_component_movements m WHERE m.id=consumer;
  SET LOCAL session_replication_role=origin;
  result := pg_temp.held_preview(c.name)->'blockers' @> '[{"code":"management_fee_held_insufficient_cash"}]'::jsonb;
  RAISE EXCEPTION USING ERRCODE='PFT01';
 EXCEPTION WHEN SQLSTATE 'PFT01' THEN NULL;
 END;
 RETURN result;
END;
$$;
SELECT ok(pg_temp.held_later_reservations_block(),
 'later consumers reserve historical sources even when later cash keeps the running balance positive');

SET LOCAL ROLE authenticated;
SELECT ok((SELECT bool_and(a.amount=48 AND c.previous=48) FROM held_cases c
 JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id WHERE c.name LIKE 'increase_%'),
 'all four increase cases begin with exactly 48 fully deducted');
SELECT is((SELECT count(*) FROM public.owner_event_allocation_sets e JOIN held_cases c ON e.source_line_id=c.cash_id
 WHERE c.name LIKE 'increase_%' AND e.source_type='owner_invoice_payment'),2::bigint,
 'two original deductions are assigned and two remain unassigned');
UPDATE held_cases SET target=100000 WHERE name LIKE 'increase_%';
SELECT ok(pg_temp.held_preview(name)->'blockers' @> '[{"code":"management_fee_held_insufficient_cash"}]'::jsonb,
 name||' rejects insufficient held funding') FROM held_cases WHERE name LIKE 'increase_%';
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name LIKE 'increase_%';
SELECT throws_ok(format('SELECT pg_temp.held_apply(%L)',name),'55000','historical_rent_correction_blocked',
 name||' cannot bypass funding blocker') FROM held_cases WHERE name LIKE 'increase_%';
UPDATE held_cases SET target=50 WHERE name LIKE 'increase_%';
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name LIKE 'increase_%';
SELECT ok((preview->>'canApply')::boolean,name||' allows a funded increase') FROM held_cases WHERE name LIKE 'increase_%';
SELECT is(preview->'heldFeeCorrection',jsonb_build_object('previousAmount',48,'correctedAmount',50,
 'ownerBalanceIncrease',-2,'paymentDate',payment_date),name||' preview shows the extra 2 deduction on the original day')
 FROM held_cases WHERE name LIKE 'increase_%';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='increase_assigned_same'$$,
 'assigned same-month fee increases from 48 to 50');
SELECT throws_ok($$SELECT pg_temp.held_apply('increase_unassigned_same')$$,'40001','historical_rent_preview_stale',
 'a funding change invalidates a previously checked increase');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='increase_unassigned_same';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='increase_unassigned_same'$$,
 'unassigned same-month fee increases from 48 to 50');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='increase_assigned_late';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='increase_assigned_late'$$,
 'assigned next-month deduction increases from 48 to 50');
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='increase_unassigned_late';
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply(name) WHERE name='increase_unassigned_late'$$,
 'unassigned next-month deduction increases from 48 to 50');
SELECT is(pg_temp.held_apply(name),result,name||' retry returns the same correction') FROM held_cases WHERE name LIKE 'increase_%';
SELECT ok(original_tenant=pg_temp.held_tenant_evidence(invoice_id),name||' preserves every tenant receipt and invoice field')
 FROM held_cases WHERE name LIKE 'increase_%';
SELECT ok(c.original_fee=to_jsonb(f) AND c.original_cash=to_jsonb(a),c.name||' preserves original fee and deduction rows')
 FROM held_cases c JOIN public.management_fee_occurrences f ON f.id=c.fee_id
 JOIN public.owner_charge_cash_allocations a ON a.id=c.cash_id WHERE c.name LIKE 'increase_%';
SELECT is((SELECT count(*) FROM public.tenant_invoice_corrections t WHERE t.tenant_invoice_id=c.invoice_id
 AND t.action='management_fee'),1::bigint,c.name||' creates one correction despite retry')
 FROM held_cases c WHERE name LIKE 'increase_%';
SELECT is((SELECT sum(f.amount) FROM public.management_fee_occurrences f WHERE f.tenant_invoice_id=c.invoice_id),50::numeric,
 c.name||' signed fee occurrences net to 50') FROM held_cases c WHERE name LIKE 'increase_%';
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id WHERE l.source_type='management_fee' AND f.tenant_invoice_id=c.invoice_id),50::numeric,
 c.name||' original reversal and replacement deductions net to 50') FROM held_cases c WHERE name LIKE 'increase_%';
SELECT is((SELECT sum(m.signed_amount) FROM public.owner_component_movements m
 JOIN public.owner_event_owner_allocations oa ON oa.id=m.owner_event_owner_allocation_id
 JOIN public.owner_event_allocation_sets e ON e.id=oa.allocation_set_id
 JOIN public.owner_charge_cash_allocations a ON a.id=e.source_line_id
 JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id
 WHERE f.tenant_invoice_id=c.invoice_id AND m.component='ips_held_owner_cash'),-50::numeric,
 c.name||' owner cash movements net to exactly minus 50') FROM held_cases c WHERE name LIKE 'increase_%';
SELECT ok(NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations a JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id WHERE f.tenant_invoice_id=c.invoice_id AND a.allocation_date<>c.payment_date),
 c.name||' retains the original deduction date') FROM held_cases c WHERE name LIKE 'increase_%';
SELECT is((SELECT sum(r.consumed_amount) FROM public.owner_cash_source_consumptions r
 JOIN public.owner_component_movements m ON m.id=r.consumer_movement_id
 JOIN public.owner_event_owner_allocations oa ON oa.id=m.owner_event_owner_allocation_id
 JOIN public.owner_event_allocation_sets e ON e.id=oa.allocation_set_id
 WHERE e.source_line_id=(c.result->>'replacementAllocationId')::uuid
 AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements rev WHERE rev.reversal_of_movement_id=m.id)),50::numeric,
 c.name||' reserves the full replacement amount exactly once') FROM held_cases c WHERE name LIKE 'increase_%';
-- Pilot supports a further checked edit with a new idempotency identity.
CREATE FUNCTION pg_temp.held_apply_again(p_name text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.correct_historical_rent(s.organization_id,c.invoice_id,c.rent,
 extract(day from i.due_date)::integer,'Verified further held management fee correction',
 c.preview->>'previewHash','held-fee-correction-again-'||c.name,c.target)
 FROM held_cases c CROSS JOIN lease_rent_state s JOIN public.tenant_invoices i ON i.organization_id=s.organization_id
 WHERE c.name=p_name AND i.id=c.invoice_id;
$$;
UPDATE held_cases SET target=49 WHERE name='increase_assigned_same';
UPDATE held_cases SET preview=pg_temp.held_preview(name) WHERE name='increase_assigned_same';
SELECT ok((SELECT (preview->>'canApply')::boolean FROM held_cases WHERE name='increase_assigned_same'),
 'a fresh Pilot preview permits a subsequent decrease after the increase');
SELECT lives_ok($$UPDATE held_cases SET result=pg_temp.held_apply_again(name) WHERE name='increase_assigned_same'$$,
 'a fresh idempotency key corrects the already corrected fee from 50 to 49');
SELECT is(pg_temp.held_apply_again(name),result,'repeated correction retry is idempotent')
 FROM held_cases WHERE name='increase_assigned_same';
SELECT is((SELECT sum(a.amount) FROM public.owner_charge_cash_allocations a
 JOIN public.owner_invoice_lines l ON l.id=a.owner_invoice_line_id
 JOIN public.management_fee_occurrences f ON f.id=l.source_id JOIN held_cases c ON c.invoice_id=f.tenant_invoice_id
 WHERE c.name='increase_assigned_same' AND l.source_type='management_fee'),49::numeric,
 'successive increase then decrease leaves exactly 49 deducted');
SELECT ok((SELECT original_tenant=pg_temp.held_tenant_evidence(invoice_id) FROM held_cases
 WHERE name='increase_assigned_same'),'successive fee edits preserve the original tenant evidence');

SELECT * FROM finish();
ROLLBACK;
