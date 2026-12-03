BEGIN;

-- Pilot reports recognize a rent-linked fee in the rental month. Preserve the
-- date and fingerprint of an already assigned source; issued statements and
-- historical source evidence are not rewritten by this migration.
CREATE FUNCTION app_private.owner_management_fee_event_date(fee public.management_fee_occurrences)
RETURNS date LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(
    (SELECT s.event_date FROM public.owner_event_allocation_sets s
     WHERE s.organization_id=fee.organization_id AND s.source_type='management_fee_occurrence' AND s.source_line_id=fee.id),
    (SELECT CASE WHEN fee.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
       AND (i.generation_source='lease_rules_v1' OR date_trunc('month',fee.fee_date)::date<>i.billing_period_start)
       AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines r
         WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')
       THEN i.billing_period_start ELSE fee.fee_date END
     FROM public.tenant_invoices i WHERE i.organization_id=fee.organization_id AND i.id=fee.tenant_invoice_id),
    fee.fee_date);
$$;
ALTER FUNCTION app_private.owner_management_fee_event_date(public.management_fee_occurrences) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_management_fee_event_date(public.management_fee_occurrences) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.owner_management_fee_event_date(public.management_fee_occurrences) TO authenticated,service_role;

-- A previously unassigned settlement follows a fee whose posting month is being
-- corrected. Clamp it to that month so it cannot consume later rent. Fees already
-- dated to their rental month keep the actual settlement date, including cash
-- received later. Existing assignments and explicit reversal dates are retained.
CREATE FUNCTION app_private.owner_fee_cash_event_date(cash public.owner_charge_cash_allocations)
RETURNS date LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(
    (SELECT s.event_date FROM public.owner_event_allocation_sets s
     WHERE s.organization_id=cash.organization_id AND s.source_line_id=cash.id
       AND s.source_type=CASE WHEN cash.reversal_of_id IS NULL THEN 'owner_invoice_payment' ELSE 'reversal' END),
    (SELECT greatest(date_trunc('month',d.fee_date)::date,
       least(cash.allocation_date,(date_trunc('month',d.fee_date)+interval '1 month - 1 day')::date))
     FROM public.owner_invoice_lines l JOIN public.management_fee_occurrences f
       ON f.organization_id=l.organization_id AND f.id=l.source_id AND l.source_type='management_fee'
     JOIN public.tenant_invoices i ON i.organization_id=f.organization_id AND i.id=f.tenant_invoice_id
     CROSS JOIN LATERAL (SELECT app_private.owner_management_fee_event_date(f) AS fee_date) d
     WHERE l.organization_id=cash.organization_id AND l.id=cash.owner_invoice_line_id
       AND cash.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND cash.reversal_of_id IS NULL
       AND date_trunc('month',f.fee_date)::date<>date_trunc('month',d.fee_date)::date
       AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines r
         WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')),
    cash.allocation_date);
$$;
ALTER FUNCTION app_private.owner_fee_cash_event_date(public.owner_charge_cash_allocations) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_fee_cash_event_date(public.owner_charge_cash_allocations) FROM PUBLIC,anon,authenticated,service_role;

-- Do not silently restate an active allocation prepared under the previous
-- rule. The audited historical reversal pair is already neutral and frozen.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.management_fee_occurrences f
    JOIN public.tenant_invoices i ON i.organization_id=f.organization_id AND i.id=f.tenant_invoice_id
    JOIN public.owner_event_allocation_sets s ON s.organization_id=f.organization_id
      AND s.source_type='management_fee_occurrence' AND s.source_line_id=f.id
    WHERE f.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73' AND f.amount>0
      AND date_trunc('month',s.event_date)::date<>i.billing_period_start
      AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines r WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')
      AND NOT EXISTS (
        SELECT 1 FROM public.management_fee_occurrences reversal
        JOIN public.owner_event_allocation_sets rs ON rs.organization_id=reversal.organization_id
          AND rs.source_type='management_fee_occurrence' AND rs.source_line_id=reversal.id AND rs.event_date=s.event_date
        WHERE reversal.organization_id=f.organization_id AND reversal.reversal_of_id=f.id
          AND reversal.amount=-f.amount AND reversal.tenant_invoice_id=f.tenant_invoice_id)
  ) THEN RAISE EXCEPTION 'pilot_fee_month_existing_allocation_requires_review'; END IF;
END; $$;

-- Patch only the date expressions in the reviewed predecessors, retaining all
-- authentication, scope, fingerprint, cash-consumption and reversal checks.
DO $migration$
DECLARE change record; definition text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('app_private.resolve_owner_event_source_before_deposit_rent(uuid,text,uuid)',
     '8e8a92893542be6784a129bc5dae77f91b05c2df1e2552a8349a9fb0b15c79fc','fee.fee_date','app_private.owner_management_fee_event_date(fee)',2),
    ('app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)',
     'c33425531b4bfe238c8b52336f844729a34ddd18773868cced58dcdb52aeabc9','fee.fee_date','app_private.owner_management_fee_event_date(fee)',1),
    ('app_private.financial_reset_scoped_queue_baseline(uuid,uuid,uuid,public.currency_code,date,date)',
     '70e8a347b463e3f6257e2f1ab9d7d319d3b42534306939f703f8026743245269','fee.fee_date','app_private.owner_management_fee_event_date(fee)',1),
    ('app_private.resolve_legacy_owner_cash_source(uuid,text,uuid)',
     'bfdd24a70681ef229e6b15af4040ce6fe044c99f17c46d5220b964286bd148b2','cash.allocation_date','app_private.owner_fee_cash_event_date(cash)',4),
    ('public.get_owner_event_allocation_queue(uuid,uuid,public.currency_code,date,date)',
     '216ec87314f741add9870897947a4906574b6e6aec3d1825190d53fadb5dec70','cash.allocation_date','app_private.owner_fee_cash_event_date(cash)',2),
    ('app_private.financial_reset_scoped_queue(uuid,uuid,uuid,public.currency_code,date,date)',
     'e756d35c789617e5b3a74f7fb636b444b95a9947110b8c7d4768be6013aa8c0b','cash.allocation_date','app_private.owner_fee_cash_event_date(cash)',2)
  ) AS changes(signature,sha256,needle,replacement,occurrences) LOOP
    definition:=replace(pg_get_functiondef(change.signature::regprocedure),chr(13),'');
    IF encode(extensions.digest(definition,'sha256'),'hex')<>change.sha256
      OR cardinality(string_to_array(definition,change.needle))<>change.occurrences+1 THEN
      RAISE EXCEPTION 'pilot_fee_month_predecessor_changed: %',change.signature;
    END IF;
    EXECUTE replace(definition,change.needle,change.replacement);
  END LOOP;
  definition:=pg_get_viewdef('public.property_account_entries'::regclass,true);
  IF cardinality(string_to_array(definition,'fee.fee_date'))<>2 THEN
    RAISE EXCEPTION 'pilot_fee_month_account_view_changed';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.property_account_entries WITH (security_invoker=true) AS '
    || replace(definition,'fee.fee_date','app_private.owner_management_fee_event_date(fee)');
END; $migration$;

COMMIT;
