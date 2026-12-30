-- The finished October reset checks that every company table carries its trigger.
-- The answers to "Was the owner already paid?" are only notes, so they stay out
-- of the reset. Every other table is still checked exactly as before.
BEGIN;

CREATE OR REPLACE FUNCTION app_private.assert_financial_reset_checkpoint_coverage()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','app_private')
 AND NOT (n.nspname='app_private' AND (c.relname LIKE 'financial_reset_%' OR c.relname IN ('financial_write_controls','financial_report_source_revisions')))
 -- Staff answers about old payments hold no money and are not part of the reset.
 AND NOT (n.nspname='public' AND c.relname='owner_earlier_payment_answers')
 AND ((n.nspname='public' AND c.relname='organizations') OR EXISTS(SELECT 1 FROM pg_attribute a
   WHERE a.attrelid=c.oid AND a.attname='organization_id' AND a.attnum>0 AND NOT a.attisdropped))
 AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='zzzzz_financial_reset_checkpoint_seal'
   AND t.tgenabled='O' AND t.tgtype=29 AND t.tgfoid='app_private.guard_financial_reset_checkpoint_row()'::regprocedure)) THEN
  RAISE EXCEPTION 'financial_reset_checkpoint_table_coverage_changed' USING ERRCODE='55000';
 END IF;
END;
$function$;

COMMIT;
