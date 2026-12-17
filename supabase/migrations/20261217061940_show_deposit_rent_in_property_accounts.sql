BEGIN;

-- Read-only correction. Both views retain their column types and use the
-- caller's row access. The private custody/application tables stay private.
DO $views$
DECLARE
  activity text:=replace(pg_get_viewdef('public.property_account_entries'::regclass,true),chr(13),'');
  positions text:=replace(pg_get_viewdef('public.property_finance_positions'::regclass,true),chr(13),'');
  activity_anchor text:=E'        )\n SELECT organization_id,';
  cash_anchor text:=' - COALESCE(withdrawal_total.amount, 0::numeric), 0::numeric)::numeric(14,2) AS cash_held_by_ips,';
BEGIN
  IF encode(extensions.digest(activity,'sha256'),'hex')<>'f6bd1048e6249cee57323bde0bc7555827cee65c48506f54f996b00a27c2a1eb'
    OR cardinality(string_to_array(activity,activity_anchor))<>2
    OR encode(extensions.digest(positions,'sha256'),'hex')<>'4dba9482ac4890eb51af3899ee556ae057dcb6e875732cd0e751732ad94c68e2'
    OR cardinality(string_to_array(positions,cash_anchor))<>2 THEN
    RAISE EXCEPTION 'Unexpected property account predecessor';
  END IF;

  -- One settled rent row per application, even when it settles multiple
  -- rent lines. A full reversal has its own identity, date and negative sum.
  EXECUTE 'CREATE OR REPLACE VIEW public.property_account_entries WITH (security_invoker=true) AS '
    || replace(activity,activity_anchor,$rent$
        UNION ALL
        SELECT s.organization_id,s.property_id,i.unit_id,i.lease_id,s.event_date,
          'rent_income'::text,
          CASE WHEN s.reversal_of_allocation_set_id IS NULL THEN 'Deposit applied to rent'
            ELSE 'Reversal of deposit applied to rent' END,
          'Previously held deposit. No new receipt.'::text,
          s.gross_signed_amount,s.gross_signed_amount,s.source_type,s.source_id,s.created_at
        FROM public.owner_event_allocation_sets s
        JOIN (
          SELECT a.organization_id,a.property_id,a.application_id,a.invoice_id,sum(a.signed_amount) amount
          FROM public.deposit_rent_allocations a
          GROUP BY a.organization_id,a.property_id,a.application_id,a.invoice_id
        ) settled ON settled.organization_id=s.organization_id AND settled.property_id=s.property_id
          AND settled.application_id=s.source_line_id AND settled.amount=s.gross_signed_amount
        JOIN public.tenant_invoices i ON i.organization_id=s.organization_id AND i.property_id=s.property_id
          AND i.id=settled.invoice_id AND i.currency=s.currency
        WHERE s.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
          AND s.source_type='deposit_rent_application' AND s.source_id=s.source_line_id
          AND s.allocation_basis='explicit_owner' AND s.explicit_owner_person_id IS NOT NULL
          AND s.currency='USD'
$rent$ || activity_anchor);

  -- Only IPS custody produces an IPS cash movement. Do not turn a rent
  -- reclassification into additional withdrawal authority, or change the
  -- liquid funds the legacy expense-settlement command can spend.
  EXECUTE 'CREATE OR REPLACE VIEW public.property_finance_positions WITH (security_invoker=true) AS '
    || replace(positions,cash_anchor,$held$
      + COALESCE((
          SELECT sum(m.signed_amount)
          FROM public.owner_event_allocation_sets s
          JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id
            AND o.allocation_set_id=s.id AND o.owner_person_id=s.explicit_owner_person_id
          JOIN public.owner_component_movements m ON m.organization_id=s.organization_id
            AND m.owner_event_owner_allocation_id=o.id AND m.property_id=s.property_id
            AND m.owner_person_id=s.explicit_owner_person_id AND m.currency=s.currency
            AND m.event_date=s.event_date AND m.component='ips_held_owner_cash'
          WHERE s.organization_id=property.organization_id AND s.property_id=property.id
            AND s.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
            AND s.source_type='deposit_rent_application' AND s.source_id=s.source_line_id
            AND s.currency='USD' AND s.gross_signed_amount=m.signed_amount
        ),0::numeric)$held$ || cash_anchor);
END;
$views$;

COMMIT;
