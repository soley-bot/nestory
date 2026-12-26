BEGIN;

-- Two corrections to change_lease_price:
-- 1. A part-month bill gets part of the monthly parking, as when the bill was made.
--    Before, saving the form raised its parking to the full monthly amount.
-- 2. A bill of an earlier price is corrected the same way as Change rent does it, so
--    staff who may change the lease price can also correct an earlier month.
DO $migration$
DECLARE
  definition text;
  patch record;
BEGIN
  definition := replace(pg_get_functiondef(
    'public.change_lease_price(uuid,uuid,date,numeric,numeric,boolean,text)'::regprocedure),chr(13),'');
  FOR patch IN SELECT * FROM (VALUES
    ($old$  now_parking numeric;
$old$,
     $new$  now_parking numeric;
  bill_parking numeric;
  preview jsonb;
$new$),
    ($old$    IF now_parking>parking THEN
$old$,
     $new$    bill_parking:=CASE WHEN bill.is_prorated
      THEN app_private.lease_month_parking(parking,now_rent,bill.base_rent_amount) ELSE parking END;
    IF now_parking>bill_parking THEN
$new$),
    ($old$    ELSIF now_parking<parking THEN
$old$,
     $new$    ELSIF now_parking<bill_parking THEN
$new$),
    ($old$add_lease_parking_to_rent_bill(bill.id,parking-now_parking,actor)$old$,
     $new$add_lease_parking_to_rent_bill(bill.id,bill_parking-now_parking,actor)$new$),
    ($old$      PERFORM public.correct_historical_rent(p_organization_id,bill.id,p_rent,term.rent_due_day,'The monthly price changed',
        public.preview_historical_rent_correction(p_organization_id,bill.id,p_rent,term.rent_due_day)->>'previewHash',
        key||':bill:'||bill.id::text);
$old$,
     $new$      preview:=app_private.build_historical_rent_correction_preview(p_organization_id,bill.id,p_rent,term.rent_due_day);
      IF NOT coalesce((preview->>'canApply')::boolean,false) THEN
        RAISE EXCEPTION 'rent_change_requires_linked_review' USING ERRCODE='23514',DETAIL=(preview->'blockers')::text;
      END IF;
      PERFORM app_private.correct_effective_month_rent(p_organization_id,bill.id,p_rent,term.rent_due_day,
        'The monthly price changed',preview->>'previewHash',key||':bill:'||bill.id::text);
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.change_lease_price';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
