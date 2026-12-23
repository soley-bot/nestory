-- A rent bill made after the tenant left can already be voided even when its
-- management fee was taken from owner money. Monthly parking is now part of
-- that bill, so a parking line must not block it.
DO $migration$
DECLARE
  v_definition text := pg_catalog.pg_get_functiondef(
    'app_private.release_departed_rent_fee(uuid,uuid)'::pg_catalog.regprocedure
  );
  v_changed text;
BEGIN
  v_changed := pg_catalog.replace(
    v_definition,
    $old$il.line_type<>'rent')$old$,
    $new$il.line_type<>'rent'
        AND NOT EXISTS (SELECT 1 FROM public.finance_categories c WHERE c.organization_id=p_org AND c.id=il.finance_category_id
          AND c.namespace='tenant_billing' AND c.code='parking'))$new$
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Departed rent command changed; update this migration';
  END IF;
  EXECUTE v_changed;
END;
$migration$;
