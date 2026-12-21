BEGIN;

-- Reserve a negative balance adjustment against real, dated funding, exactly
-- like a payout. Otherwise a later backdate or reversal can strand the debit.
-- Positive adjustments (including compensating credits) remain real sources.
DO $migration$
DECLARE d text;
BEGIN
  d := replace(pg_get_functiondef('app_private.post_owner_balance_adjustment(uuid,uuid)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex') <> '50f9e9979369993ad20d0c580afadc9a8518e11a42901063e322ae75efe0b754'
    THEN RAISE EXCEPTION 'Unexpected adjustment posting definition'; END IF;
  d := replace(d,'  v_order integer := 0;', '  v_order integer := 0; v_debit uuid;');
  d := replace(d, $$'ips_held_owner_cash', v_cash, v_order, v_actor);$$,
    $$'ips_held_owner_cash', v_cash, v_order, v_actor) RETURNING id INTO v_debit;
    IF v_cash < 0 THEN
      PERFORM app_private.consume_owner_held_cash(a.organization_id, a.property_id,
        a.owner_person_id, a.currency, a.adjustment_date, v_debit, -v_cash, v_actor);
    END IF;$$);
  IF position('RETURNING id INTO v_debit' IN d)=0 THEN RAISE EXCEPTION 'Missing adjustment debit'; END IF;
  EXECUTE d;

  -- A stale issued revision still locks the owner's history. Check the
  -- financial generation even on an exact retry of a previously saved form.
  d := replace(pg_get_functiondef('app_private.prepare_owner_balance_adjustment(uuid,uuid,uuid,public.currency_code,date)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex') <> 'be7500a9d1bd08cfc121640aac0a56e9dafab7a152882cefe2b0d0f09f2fc406'
    THEN RAISE EXCEPTION 'Unexpected adjustment preparation definition'; END IF;
  d := replace(d, $$AND bp.status = 'closed'$$, $$AND (bp.status = 'closed' OR bp.closed_revision_id IS NOT NULL)$$);
  d := replace(d, $$::date) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_period_closed'$$,
    $$::date) OR EXISTS (
      SELECT FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
        AND s.property_id=p_property_id AND s.owner_person_id=p_owner_person_id AND s.currency=p_currency
        AND s.month_start>=date_trunc('month',p_date)::date AND s.current_closed_revision_id IS NOT NULL
        AND s.state IN ('closed','stale')) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_period_closed'$$);
  IF position('s.current_closed_revision_id' IN d)=0 THEN RAISE EXCEPTION 'Missing closed revision guard'; END IF;
  EXECUTE d;

  d := replace(pg_get_functiondef('public.record_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,text)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex') <> 'abf48ac5a8e104643c13f397a60cd3028748932f9f21060e0d3dd83ad530b790'
    THEN RAISE EXCEPTION 'Unexpected adjustment command definition'; END IF;
  EXECUTE replace(d, '  v_hash :=', '  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  v_hash :=');

  d := replace(pg_get_functiondef('app_private.change_owner_balance_adjustment(uuid,uuid,date,numeric,text,text)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex') <> 'edbb1cd29abb1a4a1453874baaec0f50c0278b4d04b6430acc2dc225b141aefd'
    THEN RAISE EXCEPTION 'Unexpected adjustment edit definition'; END IF;
  d := replace(d, '  v_hash :=', '  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  v_hash :=');
  -- An edit's public identity is the replacement, never its removal leg.
  d := replace(d, $$owner_balance_adjustment_replay(p_organization_id, v_key || ':remove', v_hash)$$,
    $$owner_balance_adjustment_replay(p_organization_id,
    v_key || CASE WHEN v_editing THEN ':replace' ELSE ':remove' END, v_hash)$$);
  -- Acquire both month locks before either owner lock on a cross-month edit.
  d := replace(d, '  -- Lock both months in date order before reading the current state.',
    $$  IF v_editing AND date_trunc('month',p_new_date) <> date_trunc('month',original.adjustment_date) THEN
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,original.property_id,
      original.currency,least(original.adjustment_date,p_new_date));
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,original.property_id,
      original.currency,greatest(original.adjustment_date,p_new_date));
  END IF;$$);
  d := replace(d, $$CASE WHEN v_editing THEN 'Edited: ' || pg_catalog.btrim(p_reason) ELSE pg_catalog.btrim(p_reason) END$$,
    $$pg_catalog.btrim(p_reason)$$);
  IF position('greatest(original.adjustment_date,p_new_date)' IN d)=0 OR
     cardinality(string_to_array(d,$$CASE WHEN v_editing THEN ':replace' ELSE ':remove' END$$))<>3 THEN
    RAISE EXCEPTION 'Missing adjustment lock or replay guard';
  END IF;
  EXECUTE d;
END;
$migration$;

-- Only the synchronous reverse leg of this specific date command may
-- temporarily have live consumers. A user-supplied key alone cannot authorize
-- anything: both guards check the private pending claim, actor, payment,
-- invoice, old day and new day. Completed and unrelated claims do not match.
CREATE FUNCTION app_private.pending_rent_date_reversal(
  p_org uuid, p_payment uuid, p_key text
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM app_private.financial_idempotency_requests r
    JOIN public.tenant_invoice_payments p ON p.organization_id=r.organization_id AND p.id=p_payment
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation='change_tenant_rent_receipt_date' AND r.actor_id=auth.uid() AND r.status='pending'
      AND p_key='rent-date-'||r.id::text||':reverse:'||split_part(p_key,':',3)
      AND r.payload_hash=app_private.canonical_financial_payload_hash(jsonb_build_object(
        'invoiceId',p.invoice_id,'paymentId',p.id,'originalDate',p.received_date,
        'correctedDate',split_part(p_key,':',3)))
  );
$$;
ALTER FUNCTION app_private.pending_rent_date_reversal(uuid,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.pending_rent_date_reversal(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Keep source history append-only. Each original is reversed in the same
-- transaction. Only its replacement is spendable. Bind the same live debits
-- to that new source, so ordinary readers, payout reversals and the next
-- date correction all see the same reservations. Never create a new debit.
CREATE FUNCTION app_private.carry_rent_date_reservations(
  p_org uuid, p_payment uuid, p_replacement uuid, p_corrected_date date
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  src record;
  dest uuid;
  old_context text := current_setting('app.owner_balance_write_context', true);
  transfers jsonb := '[]';
  reserved numeric;
  copied numeric;
BEGIN
  PERFORM set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
  FOR src IN
    SELECT m.*, a.invoice_line_id, a.invoice_id, a.amount AS line_amount
    FROM public.tenant_invoice_payment_allocations a
    JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
      AND s.source_line_id=a.id AND s.source_type='tenant_rent_receipt'
    JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
    JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
    WHERE a.organization_id=p_org AND a.payment_id=p_payment AND m.component='ips_held_owner_cash'
      AND m.signed_amount>0 AND m.reversal_of_movement_id IS NULL
    ORDER BY m.id
  LOOP
    SELECT sum(c.consumed_amount) INTO reserved FROM public.owner_cash_source_consumptions c
    WHERE c.organization_id=p_org AND c.source_movement_id=src.id AND NOT EXISTS (
      SELECT FROM public.owner_component_movements rev WHERE rev.organization_id=p_org
        AND rev.reversal_of_movement_id=c.consumer_movement_id);
    IF reserved IS NULL THEN CONTINUE; END IF;
    IF reserved>src.signed_amount OR NOT EXISTS (
      SELECT FROM public.owner_component_movements rev WHERE rev.organization_id=p_org
        AND rev.reversal_of_movement_id=src.id AND rev.signed_amount=-src.signed_amount
        AND rev.event_date=src.event_date
    ) THEN RAISE EXCEPTION 'tenant_rent_date_funding_mismatch' USING ERRCODE='23514'; END IF;

    SELECT m.id INTO STRICT dest
    FROM public.tenant_invoice_payment_allocations a
    JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
      AND s.source_line_id=a.id AND s.source_type='tenant_rent_receipt'
    JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
    JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
    WHERE a.organization_id=p_org AND a.payment_id=p_replacement AND a.invoice_id=src.invoice_id
      AND a.invoice_line_id=src.invoice_line_id AND a.amount=src.line_amount AND a.reversal_of_allocation_id IS NULL
      AND m.property_id=src.property_id AND m.owner_person_id=src.owner_person_id AND m.currency=src.currency
      AND m.component=src.component AND m.signed_amount=src.signed_amount AND m.event_date=p_corrected_date
      AND m.reversal_of_movement_id IS NULL
      AND NOT EXISTS (SELECT FROM public.owner_component_movements rev WHERE rev.organization_id=p_org
        AND rev.reversal_of_movement_id=m.id)
      AND NOT EXISTS (SELECT FROM public.owner_cash_source_consumptions used WHERE used.organization_id=p_org
        AND used.source_movement_id=m.id)
    FOR UPDATE OF m;

    WITH moved AS (
      INSERT INTO public.owner_cash_source_consumptions
        (organization_id, source_movement_id, consumer_movement_id, consumed_amount, created_by)
      SELECT p_org, dest, c.consumer_movement_id, c.consumed_amount, auth.uid()
      FROM public.owner_cash_source_consumptions c
      JOIN public.owner_component_movements debit ON debit.organization_id=c.organization_id AND debit.id=c.consumer_movement_id
      WHERE c.organization_id=p_org AND c.source_movement_id=src.id
        AND debit.component=src.component AND debit.owner_person_id=src.owner_person_id
        AND debit.property_id=src.property_id AND debit.currency=src.currency
        AND debit.event_date>=p_corrected_date AND debit.signed_amount<=-c.consumed_amount
        AND NOT EXISTS (SELECT FROM public.owner_component_movements rev WHERE rev.organization_id=p_org
          AND rev.reversal_of_movement_id=debit.id)
      ORDER BY c.consumer_movement_id
      RETURNING consumed_amount
    ) SELECT sum(consumed_amount) INTO copied FROM moved;
    IF copied IS DISTINCT FROM reserved THEN
      RAISE EXCEPTION 'tenant_rent_date_funding_mismatch' USING ERRCODE='23514';
    END IF;
    transfers:=transfers||jsonb_build_object('from',src.id,'to',dest,'reserved',reserved);
  END LOOP;
  PERFORM set_config('app.owner_balance_write_context',coalesce(old_context,''),true);
  RETURN transfers;
END;
$$;
ALTER FUNCTION app_private.carry_rent_date_reservations(uuid,uuid,uuid,date) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.carry_rent_date_reservations(uuid,uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE d text;
BEGIN
  d:=replace(pg_get_functiondef('app_private.reverse_tenant_invoice_payment_after_date_validation(uuid,uuid,date,text,text)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex')<>'13e57729dfa18d92e480be012d326295ee8e83cb2744f4aff82d287a863f8c63'
    THEN RAISE EXCEPTION 'Unexpected tenant reversal guard'; END IF;
  EXECUTE replace(d,'IF v_downstream IS NOT NULL THEN',
    'IF v_downstream IS NOT NULL AND NOT app_private.pending_rent_date_reversal(
      p_organization_id,p_payment_id,p_idempotency_key) THEN');

  d:=replace(pg_get_functiondef('public.allocate_owner_event_branch106(uuid,text,uuid,text)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex')<>'e67564df01502e0eadca3f98211a0db7ec63785409f171b00ff31c3d91f6b758'
    THEN RAISE EXCEPTION 'Unexpected owner allocation reversal guard'; END IF;
  EXECUTE replace(d,'IF v_downstream IS NOT NULL THEN',
    $$IF v_downstream IS NOT NULL AND NOT (
      v_original.source_type='tenant_rent_receipt' AND v_idempotency_key ~ ':owner:[0-9]{3}$'
      AND app_private.pending_rent_date_reversal(p_organization_id,v_original.source_id,
        regexp_replace(v_idempotency_key,':owner:[0-9]{3}$',''))
    ) THEN$$);

  d:=replace(pg_get_functiondef('public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(d,'sha256'),'hex')<>'7ae699099f0dffd7c7bf53dc13e91263e3bbaca28cf1000788052a71df3b5e54'
    THEN RAISE EXCEPTION 'Unexpected rent date command'; END IF;
  d:=replace(d,'AND reversed.reversal_of_movement_id=c.consumer_movement_id)) THEN',
    $$AND reversed.reversal_of_movement_id=c.consumer_movement_id)
      AND EXISTS(SELECT FROM public.owner_component_movements debit
        WHERE debit.organization_id=c.organization_id AND debit.id=c.consumer_movement_id
          AND debit.event_date<p_corrected_date)) THEN$$);
  d:=replace(d,'''tenant_rent_date_dependent_cash''','''tenant_rent_date_before_payment_required''');
  d:=replace(d,$$child_key||':reverse'$$,$$child_key||':reverse:'||to_char(p_corrected_date,'YYYY-MM-DD')$$);
  d:=replace(d,'  assigned_ids uuid[];', '  transfers jsonb; assigned_ids uuid[];');
  d:=replace(d,'  IF fees_before IS DISTINCT FROM fees_after THEN',
    $$  transfers:=app_private.carry_rent_date_reservations(p_organization_id,p_payment_id,replacement,p_corrected_date);
  IF fees_before IS DISTINCT FROM fees_after THEN$$);
  d:=replace(d,$$'reversalPaymentId',reversal$$,
    $$'reversalPaymentId',reversal,'originalPaymentId',p_payment_id,'fundingTransfers',transfers$$);
  IF position('debit.event_date<p_corrected_date' IN d)=0 OR position('transfers:=app_private.' IN d)=0
    OR position('fundingTransfers' IN d)=0 THEN RAISE EXCEPTION 'Missing rent date checks'; END IF;
  EXECUTE d;
END;
$migration$;
COMMIT;
