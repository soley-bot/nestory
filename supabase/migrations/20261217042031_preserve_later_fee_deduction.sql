BEGIN;

-- A single full deduction can settle the preceding rental month's fee.
-- Keep the owner expense in its rental month and cash on its actual date.
-- Do not unlock a period, retime a payment, or touch existing records.
DO $migration$
DECLARE
  definition text;
  patch record;
BEGIN
  definition := replace(pg_get_functiondef(
    'app_private.pilot_held_fee_plan(public.management_fee_occurrences,numeric,date)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '5df25d8633cdaeb1d287dcf5d0e587ab9f49061323113ffea4a31118e8b502a3' THEN
    RAISE EXCEPTION 'Unexpected held fee plan predecessor';
  END IF;
  EXECUTE replace(definition,
    $old$    OR date_trunc('month',cash.allocation_date)::date IS DISTINCT FROM rental_month
    OR app_private.owner_management_fee_event_date(fee) IS DISTINCT FROM fee.fee_date$old$,
    $new$    OR NOT (
      (date_trunc('month',cash.allocation_date)::date = rental_month
        AND app_private.owner_management_fee_event_date(fee) = fee.fee_date)
      OR (date_trunc('month',cash.allocation_date)::date = (rental_month + interval '1 month')::date
        AND app_private.owner_management_fee_event_date(fee) = rental_month
        AND EXISTS (SELECT 1 FROM public.tenant_invoices i
          WHERE i.organization_id=fee.organization_id AND i.property_id=fee.property_id
            AND i.id=fee.tenant_invoice_id AND i.billing_period_start=rental_month
            AND i.generation_source='lease_rules_v1'
            AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines r
              WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id AND r.line_type='rent')))
    )$new$);

  -- Include the actual cash month in the existing sorted lock set before
  -- locking the owner. Confirm the same day again under the deduction lock.
  definition := replace(pg_get_functiondef(
    'public.correct_historical_rent(uuid,uuid,numeric,integer,text,text,text,numeric)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '06ee270a606883b0f8dcaffb66d899c04ecddb8146bef650bf8c76b59d1ef92d' THEN
    RAISE EXCEPTION 'Unexpected held fee save predecessor';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ('  effective_day date;', E'  effective_day date;\n  later_deduction date;'),
    ($old$    PERFORM app_private.lock_open_property_financial_month(p_organization_id, invoice.property_id, invoice.currency, period.month_start)$old$,
     $new$    SELECT min(a.allocation_date) INTO later_deduction
    FROM public.management_fee_occurrences f
    JOIN public.owner_invoice_lines l ON l.organization_id=f.organization_id AND l.source_id=f.id AND l.source_type='management_fee'
    JOIN public.owner_charge_cash_allocations a ON a.organization_id=l.organization_id AND a.owner_invoice_line_id=l.id
    WHERE f.organization_id=p_organization_id AND f.tenant_invoice_id=invoice.id AND f.property_id=invoice.property_id
      AND f.reversal_of_id IS NULL AND a.reversal_of_id IS NULL
      AND a.allocation_date >= invoice.billing_period_start + interval '1 month'
      AND a.allocation_date < invoice.billing_period_start + interval '2 months'
      AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r
        WHERE r.organization_id=a.organization_id AND r.reversal_of_id=a.id);
    PERFORM app_private.lock_open_property_financial_month(p_organization_id, invoice.property_id, invoice.currency, period.month_start)$new$),
    ('invoice.billing_period_start, invoice.issue_date, app_private.rent_business_date(p_organization_id)])',
     'invoice.billing_period_start, invoice.issue_date, app_private.rent_business_date(p_organization_id),
        coalesce(later_deduction,invoice.billing_period_start)])'),
    ('    -- The plan permits only the rental month already locked above.',
     '    -- Both accrual and cash periods must have been locked above.'),
    ('    effective_day := app_private.owner_fee_cash_event_date(held);',
     $new$    effective_day := app_private.owner_fee_cash_event_date(held);
    IF date_trunc('month',effective_day)::date IS DISTINCT FROM invoice.billing_period_start
        AND effective_day IS DISTINCT FROM later_deduction THEN
      RAISE EXCEPTION 'historical_rent_preview_stale' USING ERRCODE='40001';
    END IF;$new$)
  ) AS edits(anchor,replacement) LOOP
    IF cardinality(string_to_array(definition,patch.anchor)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected held fee save anchor: %',patch.anchor;
    END IF;
    definition := replace(definition,patch.anchor,patch.replacement);
  END LOOP;
  EXECUTE definition;

  -- The original owner event uses Pilot's rental date even for an invoice
  -- issued later that month. Derive both fingerprints and reversal movements
  -- on that same date, without rewriting either source row or skipping drift checks.
  definition := replace(pg_get_functiondef(
    'app_private.append_management_fee_owner_effect_reversal(uuid,uuid,uuid,uuid)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '79e549848cec1c21aab81fb4e56c4d70489542b7eab2b973e6a048545e568c42' THEN
    RAISE EXCEPTION 'Unexpected fee owner reversal predecessor';
  END IF;
  EXECUTE replace(definition,
    '  v_original_fingerprint := app_private.canonical_financial_payload_hash(',
    $new$  IF v_original_fee.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND v_original_fee.settlement_status='held_cash'
    AND v_reversal_fee.correction_occurrence_id=p_correction_id
    AND EXISTS (SELECT 1 FROM public.tenant_invoice_corrections c
      WHERE c.organization_id=v_original_fee.organization_id AND c.id=p_correction_id
        AND c.tenant_invoice_id=v_original_fee.tenant_invoice_id AND c.action='management_fee') THEN
    IF app_private.owner_management_fee_event_date(v_original_fee)
         IS DISTINCT FROM app_private.owner_management_fee_event_date(v_reversal_fee)
      OR date_trunc('month',v_original_fee.fee_date)::date
         IS DISTINCT FROM date_trunc('month',app_private.owner_management_fee_event_date(v_original_fee))::date THEN
      RAISE EXCEPTION 'source_fingerprint_drift' USING ERRCODE='23514';
    END IF;
    v_original_fee.fee_date := app_private.owner_management_fee_event_date(v_original_fee);
    v_reversal_fee.fee_date := v_original_fee.fee_date;
  END IF;

  v_original_fingerprint := app_private.canonical_financial_payload_hash($new$);
END;
$migration$;

COMMIT;
