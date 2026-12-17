BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE moveout_scope AS SELECT
 '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid org,
 gen_random_uuid() admin, gen_random_uuid() outsider, gen_random_uuid() property,
 gen_random_uuid() unit, gen_random_uuid() tenant, gen_random_uuid() next_tenant,
 gen_random_uuid() lease, gen_random_uuid() next_lease, gen_random_uuid() term,
 gen_random_uuid() next_term, gen_random_uuid() occupancy, gen_random_uuid() party,
 gen_random_uuid() participant, gen_random_uuid() event, gen_random_uuid() flag,
 gen_random_uuid() invoice, gen_random_uuid() billing, gen_random_uuid() deposit,
 gen_random_uuid() deposit_event, gen_random_uuid() fee,
 (date_trunc('month',current_date)-interval '2 months')::date floor_date,
 NULL::uuid applied, NULL::jsonb before_money, NULL::jsonb before_other,
 NULL::jsonb before_event, NULL::bigint before_audit;
GRANT ALL ON moveout_scope TO authenticated;
CREATE TEMP TABLE moveout_void_bills AS
SELECT n,CASE WHEN n=0 THEN s.invoice ELSE gen_random_uuid() END invoice,
 gen_random_uuid() income,gen_random_uuid() line,gen_random_uuid() line_reversal,
 gen_random_uuid() correction,gen_random_uuid() fee,gen_random_uuid() fee_reversal,
 (s.floor_date+make_interval(months=>n))::date bill_date
FROM moveout_scope s CROSS JOIN generate_series(0,2) n;
GRANT SELECT ON moveout_void_bills TO authenticated;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
SELECT admin,'authenticated','authenticated','moveout-admin@test.invalid','{}'::jsonb,'{}'::jsonb FROM moveout_scope
UNION ALL SELECT outsider,'authenticated','authenticated','moveout-outsider@test.invalid','{}'::jsonb,'{}'::jsonb FROM moveout_scope;
INSERT INTO public.organizations(id,name,slug)
SELECT org,'Synthetic preopening correction','synthetic-preopening-correction' FROM moveout_scope
ON CONFLICT(id) DO NOTHING;
INSERT INTO public.organization_members(organization_id,user_id,role)
SELECT org,admin,'super_admin' FROM moveout_scope;
INSERT INTO public.properties(id,organization_id,name,code,property_type)
SELECT property,org,'Synthetic move-out property','MOVEOUT-TEST','Apartment' FROM moveout_scope;
INSERT INTO public.units(id,organization_id,property_id,unit_number)
SELECT unit,org,property,'Synthetic A' FROM moveout_scope;
INSERT INTO public.people(id,organization_id,display_name)
SELECT tenant,org,'Synthetic former tenant' FROM moveout_scope
UNION ALL SELECT next_tenant,org,'Synthetic next tenant' FROM moveout_scope;
INSERT INTO public.person_roles(organization_id,person_id,role,status)
SELECT org,tenant,'tenant','active' FROM moveout_scope
UNION ALL SELECT org,next_tenant,'tenant','active' FROM moveout_scope;

-- Historical imports are seeded without running commands. Every correction
-- below runs as authenticated with origin triggers and financial generation.
SET LOCAL session_replication_role=replica;
INSERT INTO public.leases(id,organization_id,property_id,unit_id,primary_tenant_person_id,status,deposit_amount,deposit_currency)
SELECT lease,org,property,unit,tenant,'ended',800,'USD'::public.currency_code FROM moveout_scope
UNION ALL SELECT next_lease,org,property,unit,next_tenant,'active',NULL,NULL FROM moveout_scope;
INSERT INTO public.lease_terms(id,organization_id,lease_id,term_sequence,start_date,end_date,
 rent_amount,rent_currency,rent_due_day,payment_frequency,status,authority_kind,confirmed_at,confirmed_by)
SELECT term,org,lease,1,floor_date-180,floor_date+3,800,'USD'::public.currency_code,7,'monthly','terminated','authoritative',now(),admin FROM moveout_scope
UNION ALL SELECT next_term,org,next_lease,1,floor_date+4,floor_date+180,900,'USD',7,'monthly','active','authoritative',now(),admin FROM moveout_scope;
INSERT INTO public.lease_billing_terms(id,organization_id,lease_id,property_id,effective_from,effective_to,
 collection_route,management_fee_mode,management_fee_value,confirmed_at,confirmed_by,created_by,rent_calculation_timezone)
SELECT billing,org,lease,property,floor_date-180,floor_date+3,'through_ips','percentage',7,now(),admin,admin,'Asia/Phnom_Penh' FROM moveout_scope;
INSERT INTO public.lease_occupancies(id,organization_id,lease_id,property_id,unit_id,status,
 actual_move_in_date,actual_move_out_date,evidence_state,business_lifecycle,record_source,
 actual_move_in_kind,actual_move_in_confidence,actual_move_out_kind,actual_move_out_confidence,
 evidence_reason,evidence_recorded_by,created_by)
SELECT occupancy,org,lease,property,unit,'vacated',floor_date-180,floor_date+3,'accepted','vacated',
 'system_transition','known','confirmed','known','inferred','Synthetic end date awaiting confirmation',admin,admin FROM moveout_scope;
INSERT INTO public.lease_parties(id,organization_id,lease_id,person_id,party_role,is_primary,started_on,ended_on,
 evidence_state,business_lifecycle,record_source,started_on_kind,started_on_confidence,ended_on_kind,ended_on_confidence,evidence_reason,evidence_recorded_by)
SELECT party,org,lease,tenant,'primary_tenant',true,floor_date-180,floor_date+3,'accepted','ended','system_transition',
 'known','confirmed','known','inferred','Synthetic end date awaiting confirmation',admin FROM moveout_scope;
INSERT INTO public.lease_occupancy_participants(id,organization_id,lease_occupancy_id,lease_party_id,started_on,ended_on,
 evidence_state,business_lifecycle,record_source,started_on_kind,started_on_confidence,ended_on_kind,ended_on_confidence,evidence_reason,evidence_recorded_by)
SELECT participant,org,occupancy,party,floor_date-180,floor_date+3,'accepted','ended','system_transition',
 'known','confirmed','known','inferred','Synthetic end date awaiting confirmation',admin FROM moveout_scope;
INSERT INTO public.lease_lifecycle_events(id,organization_id,lease_id,transition,from_status,to_status,
 expected_occupancy_id,occupancy_id,term_id,effective_date,reason,idempotency_key,created_by)
SELECT event,org,lease,'end','active','ended',occupancy,occupancy,term,floor_date+3,
 'Synthetic historical lease end','synthetic-moveout-end',admin FROM moveout_scope;
INSERT INTO public.finance_entry_flags(id,organization_id,source_type,source_id,property_id,unit_id,booked_date,note,created_by)
SELECT flag,org,'lease_lifecycle_event',event,property,unit,floor_date+3,'Confirm the prior move-out date',admin FROM moveout_scope;
INSERT INTO public.tenant_invoices(id,organization_id,invoice_number,property_id,unit_id,lease_id,lease_term_id,billing_term_id,
 billing_period_start,billing_period_end,issue_date,due_date,collection_route,recipient_kind,recipient_person_id,recipient_label,total_amount,lifecycle,voided_at,voided_by)
SELECT b.invoice,s.org,'SYNTHETIC-VOID-MOVEOUT-'||b.n,s.property,s.unit,s.lease,s.term,s.billing,b.bill_date,
 (b.bill_date+interval '1 month - 1 day')::date,b.bill_date,b.bill_date+6,'through_ips','individual',s.tenant,'Synthetic former tenant',800,'void',now(),s.admin
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.finance_income_items(id,organization_id,property_id,unit_id,lease_id,income_type,
 payer_label,payer_person_id,due_date,amount_due,amount_received,currency,status,rent_billing_period_start)
SELECT b.income,s.org,s.property,s.unit,s.lease,'rent','Synthetic former tenant',s.tenant,b.bill_date+6,
 800,0,'USD','void',b.bill_date FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,income_item_id,line_type,customer_label,
 amount,sort_order,property_id,unit_id,currency,recognized_on)
SELECT b.line,s.org,b.invoice,b.income,'rent','Rent',800,1,s.property,s.unit,'USD',b.bill_date
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.tenant_invoice_corrections(id,organization_id,tenant_invoice_id,action,property_id,unit_id,
 currency,evidence_recognized_on,affected_line_count,reason,idempotency_key,payload_hash,source_identity,created_by)
SELECT b.correction,s.org,b.invoice,'void',s.property,s.unit,'USD',b.bill_date,1,'Synthetic bill void',
 'synthetic-moveout-void-'||b.n,repeat('a',64),jsonb_build_object('invoice_id',b.invoice),s.admin
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.tenant_invoice_lines(id,organization_id,invoice_id,line_type,customer_label,
 amount,sort_order,property_id,unit_id,currency,recognized_on,reversal_of_id,correction_occurrence_id)
SELECT b.line_reversal,s.org,b.invoice,'rent','Rent reversal',-800,2,s.property,s.unit,'USD',b.bill_date,b.line,b.correction
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,
 billing_term_id,fee_date,amount,currency,fee_mode,fee_value,settlement_status,created_by)
SELECT b.fee,s.org,s.property,s.lease,b.invoice,s.billing,b.bill_date,56,'USD','percentage',7,'owner_due',s.admin
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.management_fee_occurrences(id,organization_id,property_id,lease_id,tenant_invoice_id,
 billing_term_id,fee_date,amount,currency,fee_mode,fee_value,settlement_status,created_by,reversal_of_id,correction_occurrence_id)
SELECT b.fee_reversal,s.org,s.property,s.lease,b.invoice,s.billing,b.bill_date,-56,'USD','percentage',7,'reversed',s.admin,b.fee,b.correction
FROM moveout_scope s CROSS JOIN moveout_void_bills b;
INSERT INTO public.lease_deposits(id,organization_id,lease_id,amount,currency,status)
SELECT deposit,org,lease,800,'USD','pending' FROM moveout_scope;
INSERT INTO app_private.financial_write_controls(organization_id,generation,status,financial_start_date)
SELECT org,1,'open',floor_date FROM moveout_scope
ON CONFLICT(organization_id) DO UPDATE SET generation=1,status='open',financial_start_date=excluded.financial_start_date;
SET LOCAL session_replication_role=origin;

CREATE FUNCTION pg_temp.moveout_money() RETURNS jsonb LANGUAGE sql AS $$
SELECT jsonb_build_object(
 'invoices',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoices i,moveout_scope s WHERE i.property_id=s.property),
 'lines',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoice_lines i,moveout_void_bills b WHERE i.invoice_id=b.invoice),
 'payments',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoice_payments i,moveout_void_bills b WHERE i.invoice_id=b.invoice),
 'income',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.finance_income_items i,moveout_scope s WHERE i.property_id=s.property),
 'corrections',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_invoice_corrections i,moveout_scope s WHERE i.property_id=s.property),
 'deposit_parents',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.lease_deposits i,moveout_scope s WHERE i.lease_id=s.lease),
 'fees',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.management_fee_occurrences i,moveout_scope s WHERE i.property_id=s.property),
 'deposits',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.lease_deposit_events i,moveout_scope s WHERE i.property_id=s.property),
 'cash',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.owner_cash_events i,moveout_scope s WHERE i.property_id=s.property),
 'movements',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.owner_component_movements i,moveout_scope s WHERE i.property_id=s.property),
 'billing',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.lease_billing_terms i,moveout_scope s WHERE i.property_id=s.property))
$$;
CREATE FUNCTION pg_temp.moveout_other() RETURNS jsonb LANGUAGE sql AS $$
SELECT jsonb_build_object('lease',(SELECT to_jsonb(l) FROM public.leases l,moveout_scope s WHERE l.id=s.next_lease),
 'term',(SELECT to_jsonb(t) FROM public.lease_terms t,moveout_scope s WHERE t.id=s.next_term))
$$;
UPDATE moveout_scope SET before_money=pg_temp.moveout_money(),before_other=pg_temp.moveout_other(),
 before_event=(SELECT to_jsonb(e) FROM public.lease_lifecycle_events e WHERE e.id=event),
 before_audit=(SELECT count(*) FROM public.activity_logs a WHERE a.organization_id=org);

SELECT set_config('request.jwt.claim.sub',(SELECT outsider::text FROM moveout_scope),true);
SELECT set_config('request.headers','{"x-nestory-financial-generation":"1"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'outsider cannot correct another organization');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub',(SELECT admin::text FROM moveout_scope),true);
SELECT set_config('request.headers','{}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,'22023',NULL,'missing financial generation blocks correction');
RESET ROLE;
SELECT set_config('request.headers','{"x-nestory-financial-generation":"0"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,'40001',NULL,'stale generation blocks correction');
RESET ROLE;
SELECT set_config('request.headers','{"x-nestory-financial-generation":"1"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(gen_random_uuid(),flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'non-Pilot organization rejected');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+2,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'stale expected move-out date rejected');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'new date must be before financial opening');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date+5,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'later new date rejected');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-181,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'new date cannot precede move-in');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'') FROM moveout_scope$$,NULL::text,NULL::text,'blank correction reason rejected');
RESET ROLE;

INSERT INTO public.financial_month_locks(organization_id,month_start,is_locked,reason,locked_by)
SELECT org,floor_date,true,'Protect original end month',admin FROM moveout_scope;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'old end month lock blocks correction into earlier month');
RESET ROLE;
DELETE FROM public.financial_month_locks l USING moveout_scope s WHERE l.organization_id=s.org AND l.month_start=s.floor_date;

SET LOCAL session_replication_role=replica;
UPDATE public.lease_occupancy_participants p SET ended_on=s.floor_date+2 FROM moveout_scope s WHERE p.id=s.participant;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'participant with a different end date requires review');
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.lease_occupancy_participants p SET ended_on=s.floor_date+3 FROM moveout_scope s WHERE p.id=s.participant;
UPDATE public.tenant_invoices i SET lifecycle='issued',voided_at=NULL,voided_by=NULL FROM moveout_scope s WHERE i.id=s.invoice;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'issued bill blocks metadata-only correction');
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.tenant_invoices i SET lifecycle='void',voided_at=now(),voided_by=s.admin FROM moveout_scope s WHERE i.id=s.invoice;
UPDATE public.lease_deposits d SET status='held',received_on=s.floor_date FROM moveout_scope s WHERE d.id=s.deposit;
INSERT INTO public.lease_deposit_events(id,organization_id,property_id,lease_deposit_id,event_type,event_date,amount,currency)
SELECT deposit_event,org,property,deposit,'received',floor_date,800,'USD' FROM moveout_scope;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'received deposit requires separate financial review');
RESET ROLE;
SET LOCAL session_replication_role=replica;
DELETE FROM public.lease_deposit_events e USING moveout_scope s WHERE e.id=s.deposit_event;
UPDATE public.lease_deposits d SET status='pending',received_on=NULL FROM moveout_scope s WHERE d.id=s.deposit;
-- A nearly matching reversal must not hide a remaining owner fee.
UPDATE public.management_fee_occurrences f SET amount=-55 FROM moveout_void_bills b WHERE b.n=0 AND f.id=b.fee_reversal;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,'23514','Review the existing financial history first','inexact fee reversal requires financial review');
RESET ROLE;
SET LOCAL session_replication_role=replica;
UPDATE public.management_fee_occurrences f SET amount=-56 FROM moveout_void_bills b WHERE b.n=0 AND f.id=b.fee_reversal;
DELETE FROM public.management_fee_occurrences f USING moveout_void_bills b WHERE b.n=0 AND f.id=b.fee_reversal;
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope$$,'23514','Review the existing financial history first','unreversed fee requires financial review');
RESET ROLE;
SET LOCAL session_replication_role=replica;
INSERT INTO public.management_fee_occurrences
SELECT original.* FROM moveout_scope s
CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.management_fee_occurrences,s.before_money->'fees') original
JOIN moveout_void_bills b ON b.n=0 AND original.id=b.fee_reversal;
SET LOCAL session_replication_role=origin;

SELECT is((SELECT f.status FROM public.finance_entry_flags f,moveout_scope s WHERE f.id=s.flag),'open','failed checks leave flag open');
SELECT is((SELECT count(*) FROM public.lease_terms t,moveout_scope s WHERE t.lease_id=s.lease),1::bigint,'failed checks append no terms');
SELECT is(pg_temp.moveout_money(),(SELECT before_money FROM moveout_scope),'failed checks preserve financial records');
SELECT is((SELECT count(*) FROM public.tenant_invoices i,moveout_scope s WHERE i.lease_id=s.lease AND i.lifecycle='void'),3::bigint,'success fixture has three void bills');
SELECT is((SELECT count(*) FROM public.finance_income_items i,moveout_scope s WHERE i.lease_id=s.lease AND i.status='void' AND i.amount_received=0),3::bigint,'three linked void rent incomes have no receipts');
SELECT is((SELECT count(*) FROM public.management_fee_occurrences f JOIN public.management_fee_occurrences r ON r.reversal_of_id=f.id,moveout_scope s
 WHERE f.lease_id=s.lease AND f.amount=56 AND r.amount=-56 AND r.tenant_invoice_id=f.tenant_invoice_id AND r.settlement_status='reversed'),3::bigint,'each void bill fee has an exact linked reversal');
SELECT ok((SELECT d.amount=800 AND d.status='pending' AND d.received_on IS NULL AND d.returned_on IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.lease_deposit_events e WHERE e.lease_deposit_id=d.id)
 FROM public.lease_deposits d,moveout_scope s WHERE d.id=s.deposit),'pending $800 deposit has never been received');
SET LOCAL ROLE authenticated;
SELECT lives_ok($$UPDATE moveout_scope SET applied=public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence')$$,'void bills with exactly reversed fees and an unreceived pending deposit permit correction');
SELECT is((SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-13,'Confirmed synthetic evidence') FROM moveout_scope),(SELECT applied FROM moveout_scope),'exact replay returns original correction identity');
SELECT throws_ok($$SELECT public.correct_preopening_move_out(org,flag,floor_date+3,floor_date-14,'Confirmed synthetic evidence') FROM moveout_scope$$,NULL::text,NULL::text,'changed retry date cannot reapply cleared flag');
RESET ROLE;
SELECT ok((SELECT applied IS NOT NULL FROM moveout_scope),'correction returns new terminal term');
SELECT is((SELECT t.status FROM public.lease_terms t,moveout_scope s WHERE t.id=s.term),'superseded','original term retained as superseded');
SELECT ok((SELECT t.status='terminated' AND t.end_date=s.floor_date-13 AND t.start_date=s.floor_date-180
 AND t.supersedes_term_id=s.term AND t.term_sequence=2 AND t.rent_amount=800 FROM public.lease_terms t,moveout_scope s WHERE t.id=s.applied),'successor keeps money terms and records corrected end with lineage');
SELECT is((SELECT count(*) FROM public.lease_terms t,moveout_scope s WHERE t.lease_id=s.lease),2::bigint,'retry creates no extra term');
SELECT is((SELECT l.status FROM public.leases l,moveout_scope s WHERE l.id=s.lease),'ended','lease remains ended');
SELECT is((SELECT l.lease_end_date FROM public.current_leases l,moveout_scope s WHERE l.id=s.lease),(SELECT floor_date-13 FROM moveout_scope),'canonical lease view uses corrected end');
SELECT is((SELECT o.evidence_state FROM public.lease_occupancies o,moveout_scope s WHERE o.id=s.occupancy),'superseded','old occupancy evidence preserved');
SELECT ok((SELECT o.actual_move_out_date=s.floor_date-13 AND o.business_lifecycle='vacated'
 AND o.supersedes_lease_occupancy_id=s.occupancy FROM public.lease_occupancies o,moveout_scope s WHERE o.lease_id=s.lease AND o.evidence_state='accepted'),'one accepted vacated successor uses corrected date');
SELECT is((SELECT p.evidence_state FROM public.lease_parties p,moveout_scope s WHERE p.id=s.party),'superseded','old primary party preserved');
SELECT ok((SELECT p.ended_on=s.floor_date-13 AND p.supersedes_lease_party_id=s.party AND p.is_primary
 FROM public.lease_parties p,moveout_scope s WHERE p.lease_id=s.lease AND p.evidence_state='accepted'),'primary party successor follows correction');
SELECT is((SELECT p.evidence_state FROM public.lease_occupancy_participants p,moveout_scope s WHERE p.id=s.participant),'superseded','old participant preserved');
SELECT ok((SELECT p.ended_on=s.floor_date-13 AND p.supersedes_participant_id=s.participant
 AND o.actual_move_out_date=p.ended_on AND q.ended_on=p.ended_on
 FROM public.lease_occupancy_participants p JOIN public.lease_occupancies o ON o.id=p.lease_occupancy_id
 JOIN public.lease_parties q ON q.id=p.lease_party_id,moveout_scope s
 WHERE o.lease_id=s.lease AND p.evidence_state='accepted'),'participant successor points to corrected party and occupancy');
SELECT is((SELECT to_jsonb(e) FROM public.lease_lifecycle_events e,moveout_scope s WHERE e.id=s.event),(SELECT before_event FROM moveout_scope),'original lifecycle event remains immutable evidence');
SELECT ok((SELECT f.status='cleared' AND f.cleared_by=s.admin AND f.cleared_at IS NOT NULL FROM public.finance_entry_flags f,moveout_scope s WHERE f.id=s.flag),'verified flag records clearing actor and time');
SELECT is(pg_temp.moveout_money(),(SELECT before_money FROM moveout_scope),'correction and replay change no invoice payment fee deposit cash or billing record');
SELECT is(pg_temp.moveout_other(),(SELECT before_other FROM moveout_scope),'new tenant lease and term remain unchanged');
SELECT ok((SELECT count(*)>s.before_audit FROM public.activity_logs a,moveout_scope s WHERE a.organization_id=s.org GROUP BY s.before_audit),'correction writes activity evidence');
SELECT * FROM finish();
ROLLBACK;
