-- Validate original allocation text before numeric(14,2) can round it.

DO $migration$
DECLARE
  target regprocedure := 'public.record_tenant_invoice_payment_internal(uuid,uuid,numeric,date,uuid,text,jsonb,text)'::regprocedure;
  definition text := replace(pg_get_functiondef(target), E'\r\n', E'\n');
BEGIN
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'c1697325cee778bd23afbcf2f19c48464c143b49eaccd59b2623ca02d7897e15' THEN
    RAISE EXCEPTION 'record_tenant_invoice_payment_internal definition drift';
  END IF;
  definition := replace(definition, $old$      v_requested_amount := (v_requested->>'amount')::numeric(14, 2);$old$, $new$      IF (v_requested->>'amount') IS NULL
        OR (v_requested->>'amount') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' THEN
        RAISE EXCEPTION 'Payment allocation is invalid' USING ERRCODE='22023';
      END IF;
      v_requested_amount := (v_requested->>'amount')::numeric(14, 2);$new$);
  definition := replace(definition, $dead$
        OR v_requested_amount IS DISTINCT FROM pg_catalog.round(v_requested_amount, 2)$dead$, '');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '03488b9cb59c999f509e7e7052a8133df712a657e50736f0ccfa62fff2c6fb1e' THEN
    RAISE EXCEPTION 'record_tenant_invoice_payment_internal replacement mismatch';
  END IF;
  EXECUTE definition;
END;
$migration$;

DO $migration$
DECLARE
  target regprocedure := 'public.confirm_owner_collected_rent_internal(uuid,uuid,numeric,date,text,jsonb,text)'::regprocedure;
  definition text := replace(pg_get_functiondef(target), E'\r\n', E'\n');
BEGIN
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'd8574030cef62324a7a0a7737692cb475f21b9585fd9f01bcc7df7c1a8ddb1f8' THEN
    RAISE EXCEPTION 'confirm_owner_collected_rent_internal definition drift';
  END IF;
  definition := replace(definition, $old$      v_requested_amount := (v_requested->>'amount')::numeric(14, 2);$old$, $new$      IF (v_requested->>'amount') IS NULL
        OR (v_requested->>'amount') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$' THEN
        RAISE EXCEPTION 'Owner collection allocation is invalid' USING ERRCODE='22023';
      END IF;
      v_requested_amount := (v_requested->>'amount')::numeric(14, 2);$new$);
  definition := replace(definition, $dead$
        OR v_requested_amount IS DISTINCT FROM pg_catalog.round(v_requested_amount, 2)$dead$, '');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '41ca8615ae2f18e9370968f62929cb9438d703caeb1ccdb1b5a77c47ba652642' THEN
    RAISE EXCEPTION 'confirm_owner_collected_rent_internal replacement mismatch';
  END IF;
  EXECUTE definition;
END;
$migration$;
