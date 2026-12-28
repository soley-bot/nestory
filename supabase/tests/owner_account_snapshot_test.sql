-- get_owner_account_snapshot must always equal the three separate reads it replaces.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE snapshot_case AS
SELECT '00000000-0000-0000-0000-000000000001'::uuid AS org,
  '10000000-0000-0000-0000-000000000001'::uuid AS property,
  '80000000-0000-0000-0000-000000000004'::uuid AS owner,
  date_trunc('month',current_date)::date AS month,
  (date_trunc('month',current_date)+interval '1 month')::date AS next_month;
GRANT ALL ON snapshot_case TO authenticated;

CREATE FUNCTION pg_temp.separate_reads(p_start date, p_end date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'queue', (SELECT coalesce(jsonb_agg((to_jsonb(q)-'position') ORDER BY q.position),'[]'::jsonb)
      FROM public.get_owner_event_allocation_queue(c.org,c.property,'USD',p_start,(p_end+interval '1 month - 1 day')::date)
        WITH ORDINALITY AS q(source_type,source_id,source_line_id,event_date,gross_signed_amount,
          allocation_state,remediation_code,remediation_detail,allocation_set_id,position)),
    'ledger', (SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.month_start,l.component),'[]'::jsonb)
      FROM public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',p_start,p_end) l),
    'capacity', public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',(p_end+interval '1 month - 1 day')::date))
  FROM snapshot_case c
$$;
CREATE FUNCTION pg_temp.snapshot(p_start date, p_end date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.get_owner_account_snapshot(c.org,c.property,c.owner,'USD',p_start,p_end) FROM snapshot_case c
$$;
CREATE FUNCTION pg_temp.same_everywhere(p_when text) RETURNS SETOF text LANGUAGE sql AS $$
  SELECT is(pg_temp.snapshot(r.a,r.b),pg_temp.separate_reads(r.a,r.b),p_when||': '||r.label)
  FROM snapshot_case c CROSS JOIN LATERAL (VALUES
    (c.month,c.month,'this month'),
    (c.next_month,c.next_month,'next month'),
    (c.month,c.next_month,'two months'),
    ((c.month-interval '2 months')::date,(c.month-interval '2 months')::date,'a month before the first saved one'),
    ((c.month-interval '2 months')::date,c.next_month,'a range that starts before the first saved month')
  ) r(a,b,label)
$$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.same_everywhere('saved months ready');
SELECT is((SELECT pg_temp.snapshot(month,month)->'capacity'->>'period_status' FROM snapshot_case),'ready','the case starts from a ready month');

SELECT public.record_tenant_invoice_payment(c.org,
  (SELECT i.id FROM public.tenant_invoice_balances i JOIN public.tenant_invoices invoice
    ON invoice.organization_id=i.organization_id AND invoice.id=i.id AND invoice.collection_route='through_ips'
    WHERE i.organization_id=c.org AND i.property_id=c.property AND i.billing_period_start=c.month
      AND i.balance_due>=10 ORDER BY i.id LIMIT 1),
  10,current_date,(SELECT s.id FROM public.financial_reconciliation_sources s
    WHERE s.organization_id=c.org AND s.code='IPS_COLLECTIONS'),
  'Late receipt after draft',NULL,'owner-account-snapshot-test')
FROM snapshot_case c;
SELECT pg_temp.same_everywhere('a payment is waiting');
SELECT is((SELECT pg_temp.snapshot(next_month,next_month)->'capacity'->>'period_status' FROM snapshot_case),'stale',
  'a later month still sees the earlier waiting payment');

RESET ROLE;
SELECT set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
UPDATE public.owner_balance_periods p SET status='closed',closed_revision_id=gen_random_uuid() FROM snapshot_case c
WHERE p.organization_id=c.org AND p.property_id=c.property AND p.owner_person_id=c.owner AND p.month_start=c.month;
SET LOCAL ROLE authenticated;
SELECT pg_temp.same_everywhere('a closed month with a payment waiting');
SELECT is((SELECT pg_temp.snapshot(month,month)->'capacity'->>'status' FROM snapshot_case),'blocked','a closed month with waiting money offers no payout');

SELECT throws_ok($$SELECT public.get_owner_account_snapshot(org,property,owner,'USD',month+1,month+1) FROM snapshot_case$$,
  '22023','owner_account_snapshot_period_invalid','only whole months are accepted');
SELECT set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
SELECT throws_ok($$SELECT public.get_owner_account_snapshot(org,property,owner,'USD',month,month) FROM snapshot_case$$,
  '42501','owner_account_snapshot_forbidden','a person without finance access is refused');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.get_owner_account_snapshot(uuid,uuid,uuid,public.currency_code,date,date)','execute'),
  'signed-out visitors cannot call it');
SELECT * FROM finish();
ROLLBACK;
