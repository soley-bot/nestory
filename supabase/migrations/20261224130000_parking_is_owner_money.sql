BEGIN;
-- Parking the company receives is the owner's money, like rent. No management fee
-- is taken from it. A parking line is recognised the way the P&L does it: by its
-- tenant billing category, or the category of the line it corrects.
DO $migration$
DECLARE
  definition text;
  patch record;
  parking constant text := $sql$(EXISTS (
      SELECT 1 FROM public.finance_categories category
      WHERE category.organization_id = l.organization_id
        AND category.namespace = 'tenant_billing' AND category.code = 'parking'
        AND category.id = coalesce(l.finance_category_id, (
          SELECT original.finance_category_id FROM public.tenant_invoice_lines original
          WHERE original.organization_id = l.organization_id AND original.id = l.reversal_of_id))))$sql$;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.money_moves', $old$ELSE 'other_received'::text$old$,
      'WHEN ' || parking || $new$ THEN 'parking_received'::text ELSE 'other_received'::text$new$),
    ('public.money_moves', $old$WHEN (l.line_type = 'rent'::text) THEN a.signed_amount$old$,
      $new$WHEN (l.line_type = 'rent'::text) THEN a.signed_amount WHEN $new$ || parking || ' THEN a.signed_amount'),
    -- Parking the tenant paid straight to the owner is listed and does not change the balance.
    ('public.money_moves', $old$'rent_paid_to_owner'::text$old$,
      $new$CASE WHEN (l.line_type = 'rent'::text) THEN 'rent_paid_to_owner'::text ELSE 'parking_paid_to_owner'::text END$new$),
    ('public.money_moves', $old$WHERE ((l.line_type = 'rent'::text)$old$,
      'WHERE (((l.line_type = ''rent''::text) OR ' || parking || ')'),
    -- The property account keeps it with the rent, under its own name.
    ('public.property_account_entries', $old$WHEN 'rent_received'::text THEN 'rent_income'::text$old$,
      $new$WHEN 'rent_received'::text THEN 'rent_income'::text WHEN 'parking_received'::text THEN 'rent_income'::text
      WHEN 'parking_paid_to_owner'::text THEN 'rent_income'::text$new$),
    ('public.property_account_entries', $old$ELSE 'Retained deposit credit'::text$old$,
      $new$WHEN 'parking_received'::text THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Parking' ELSE 'Parking reversal' END
      WHEN 'parking_paid_to_owner'::text THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Parking' ELSE 'Parking reversal' END
      ELSE 'Retained deposit credit'::text$new$),
    ('public.property_finance_positions', $old$ARRAY['rent_received'::text,$old$,
      $new$ARRAY['rent_received'::text, 'parking_received'::text, 'parking_paid_to_owner'::text,$new$)
  ) AS p(view_name, old_text, new_text) LOOP
    definition := pg_catalog.pg_get_viewdef(patch.view_name::regclass);
    IF length(definition) - length(replace(definition, patch.old_text, '')) <> length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected definition of %', patch.view_name;
    END IF;
    EXECUTE format('CREATE OR REPLACE VIEW %s WITH (security_invoker = true) AS %s',
      patch.view_name, replace(definition, patch.old_text, patch.new_text));
  END LOOP;

  -- The month's first line is now rent and parking together.
  definition := replace(pg_catalog.pg_get_functiondef('public.get_owner_statement_months(uuid,date)'::regprocedure), chr(13), '');
  FOR patch IN SELECT * FROM (VALUES
    ($old$m.kind IN ('rent_received','deposit_used_for_rent')$old$, $new$m.kind IN ('rent_received','parking_received','deposit_used_for_rent')$new$),
    ($old$m.kind='rent_paid_to_owner'$old$, $new$m.kind IN ('rent_paid_to_owner','parking_paid_to_owner')$new$)
  ) AS p(old_text, new_text) LOOP
    IF length(definition) - length(replace(definition, patch.old_text, '')) <> length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected definition of public.get_owner_statement_months';
    END IF;
    definition := replace(definition, patch.old_text, patch.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;
COMMIT;
