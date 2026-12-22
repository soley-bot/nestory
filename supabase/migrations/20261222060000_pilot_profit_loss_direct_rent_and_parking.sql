BEGIN;

-- Pilot unit P&L only. The public reader already restricts p_rental_month to
-- Pilot, so cash reconciliation, transaction activity and other organizations
-- keep every source line on its original posting date.
DO $migration$
DECLARE
  definition text;
  change record;
BEGIN
  definition := replace(pg_get_functiondef('app_private.get_owner_profit_loss_events_page(uuid,uuid,public.currency_code,date,date,date,text,uuid,integer,boolean)'::regprocedure), chr(13), '');
  IF encode(extensions.digest(definition, 'sha256'), 'hex') <> '24dbdc3d4a6d026fdb70c62743f0dc9942281c8ca0d727e7398b767fa00b55b2' THEN
    RAISE EXCEPTION 'Unexpected owner P&L event definition';
  END IF;
  FOR change IN SELECT * FROM (VALUES
    -- Monthly parking on a rent bill belongs to the month of that bill, even
    -- when staff add or reverse it later. Other extra charges keep their date.
    ($sql$        AND coalesce(original_line.line_type, line.line_type) = 'rent'
        AND (invoice.generation_source$sql$,
     $sql$        AND (coalesce(original_line.line_type, line.line_type) = 'rent'
          OR (EXISTS (
              SELECT 1 FROM public.finance_categories AS parking
              WHERE parking.organization_id = line.organization_id
                AND parking.id = coalesce(line.finance_category_id, original_line.finance_category_id)
                AND parking.namespace = 'tenant_billing' AND parking.code = 'parking'
            )
            AND EXISTS (
              SELECT 1 FROM public.tenant_invoice_lines AS rent
              WHERE rent.organization_id = invoice.organization_id
                AND rent.invoice_id = invoice.id AND rent.line_type = 'rent'
            )))
        AND (invoice.generation_source$sql$),
    -- Money a tenant pays straight to the owner never reaches IPS. Its
    -- management fee and the unit's costs stay in the report.
    ($sql$      AND basis.report_date BETWEEN p_period_start AND p_period_end
      AND NOT EXISTS ($sql$,
     $sql$      AND basis.report_date BETWEEN p_period_start AND p_period_end
      AND NOT (p_rental_month AND invoice.collection_route = 'direct_to_owner')
      AND NOT EXISTS ($sql$)
  ) AS edits(old_text, new_text)
  LOOP
    IF cardinality(string_to_array(definition, change.old_text)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected owner P&L event source';
    END IF;
    definition := replace(definition, change.old_text, change.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
