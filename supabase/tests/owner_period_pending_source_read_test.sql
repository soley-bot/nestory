BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

CREATE TEMP TABLE pending_source_case AS
SELECT '00000000-0000-0000-0000-000000000001'::uuid AS org,
  '10000000-0000-0000-0000-000000000001'::uuid AS property,
  '80000000-0000-0000-0000-000000000004'::uuid AS owner,
  date_trunc('month',current_date)::date AS month,
  (date_trunc('month',current_date)+interval '1 month')::date AS next_month,
  NULL::uuid AS payment;
GRANT ALL ON pending_source_case TO authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::integer FROM pending_source_case c
  CROSS JOIN LATERAL public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',c.month,c.next_month) l
  WHERE l.period_status='ready'),8,'both baseline periods are ready before the new receipt');

UPDATE pending_source_case c SET payment=public.record_tenant_invoice_payment(c.org,
  (SELECT i.id FROM public.tenant_invoice_balances i JOIN public.tenant_invoices invoice
    ON invoice.organization_id=i.organization_id AND invoice.id=i.id AND invoice.collection_route='through_ips'
    WHERE i.organization_id=c.org
    AND i.property_id=c.property AND i.billing_period_start=c.month AND i.balance_due>=10 ORDER BY i.id LIMIT 1),
  10,current_date,(SELECT s.id FROM public.financial_reconciliation_sources s
    WHERE s.organization_id=c.org AND s.code='IPS_COLLECTIONS'),
  'Late receipt after draft',NULL,'owner-period-pending-source-test');

CREATE TEMP TABLE stored_periods AS SELECT p.id,to_jsonb(p) AS snapshot
FROM public.owner_balance_periods p JOIN pending_source_case c ON p.organization_id=c.org
  AND p.property_id=c.property AND p.owner_person_id=c.owner;
SELECT is((SELECT count(*)::integer FROM pending_source_case c
  CROSS JOIN LATERAL public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',c.month,c.next_month) l
  WHERE l.period_status='stale'),8,'new unallocated receipt makes its month and dependent month need recalculation');
SELECT is((SELECT count(*)::integer FROM pending_source_case c
  CROSS JOIN LATERAL public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',c.next_month,c.next_month) l
  WHERE l.period_status='stale'),4,'reading only a later month still detects earlier pending cash');
SELECT ok((SELECT bool_and(l.available_withdrawal IS NULL) FROM pending_source_case c
  CROSS JOIN LATERAL public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',c.month,c.next_month) l),
  'outdated draft does not advertise a withdrawal amount');
SELECT is((SELECT public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',current_date)->>'period_status'
  FROM pending_source_case c),'stale','the separate capacity reader reports the same derived stale period');
SELECT ok((SELECT public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',current_date)->'available_withdrawal'='null'::jsonb
  FROM pending_source_case c),'the capacity panel does not offer outdated available cash');
SELECT is((SELECT public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',c.next_month)->>'period_status'
  FROM pending_source_case c),'stale','later capacity reads also detect pending earlier cash');
SELECT ok(NOT EXISTS(SELECT 1 FROM stored_periods old JOIN public.owner_balance_periods p ON p.id=old.id
  WHERE old.snapshot IS DISTINCT FROM to_jsonb(p)),'reading freshness does not mutate saved periods');
SELECT ok((SELECT public.get_owner_close_readiness(c.org,c.property,c.owner,'USD',c.month)->'blockers'
  @> '[{"code":"source_allocation_incomplete"}]'::jsonb FROM pending_source_case c),
  'close readiness blocks a new receipt until allocation and regeneration');
SELECT ok((SELECT public.get_owner_close_readiness(c.org,c.property,c.owner,'USD',c.next_month)->'blockers'
  @> jsonb_build_array(jsonb_build_object('code','earlier_dependent_period_stale','month_start',c.month))
  FROM pending_source_case c),'later close readiness identifies the earlier month needing preparation');

-- Synthetic closed-predecessor state exercises the separate close-readiness guard.
RESET ROLE;
SELECT set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
UPDATE public.owner_balance_periods p SET status='closed',closed_revision_id=gen_random_uuid() FROM pending_source_case c
WHERE p.organization_id=c.org AND p.property_id=c.property AND p.owner_person_id=c.owner AND p.month_start=c.month;
SET LOCAL ROLE authenticated;
SELECT ok((SELECT public.get_owner_close_readiness(c.org,c.property,c.owner,'USD',c.next_month)->'blockers'
  @> jsonb_build_array(jsonb_build_object('code','earlier_dependent_period_stale','month_start',c.month))
  FROM pending_source_case c),'a saved closed predecessor cannot hide unallocated earlier cash from readiness');
SELECT ok((SELECT public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',current_date)
  @> '{"status":"blocked","period_status":"closed","available_withdrawal":null}'::jsonb
  FROM pending_source_case c),'closed current months preserve their status but suppress cash availability while sources are pending');
RESET ROLE;
UPDATE public.owner_balance_periods p SET status='ready',closed_revision_id=NULL FROM pending_source_case c
WHERE p.organization_id=c.org AND p.property_id=c.property AND p.owner_person_id=c.owner AND p.month_start=c.month;
SET LOCAL ROLE authenticated;

SELECT public.allocate_owner_event(c.org,'tenant_rent_receipt',a.id,'pending-source-allocate-'||a.id)
FROM pending_source_case c JOIN public.tenant_invoice_payment_allocations a ON a.payment_id=c.payment;
SELECT public.generate_owner_balance_period(c.org,c.property,c.owner,'USD',c.month,'pending-source-regenerate-current')
FROM pending_source_case c;
SELECT public.generate_owner_balance_period(c.org,c.property,c.owner,'USD',c.next_month,'pending-source-regenerate-next')
FROM pending_source_case c;
SELECT is((SELECT count(*)::integer FROM pending_source_case c
  CROSS JOIN LATERAL public.get_owner_balance_ledger(c.org,c.property,c.owner,'USD',c.month,c.next_month) l
  WHERE l.period_status='ready'),8,'allocation and regeneration restore both ready periods');
SELECT is((SELECT public.get_owner_available_withdrawal(c.org,c.property,c.owner,'USD',current_date)->>'status'
  FROM pending_source_case c),'available','allocation and regeneration restore current withdrawal availability');
SELECT * FROM finish();
ROLLBACK;
