-- Staff could not correct or remove a rent payment, or money received from an
-- owner, once Nestory had used that money for a cost, a fee or a payout. Most
-- October and November payments were already used, so most edits were refused.
--
-- An edit now gives the money back first, makes the change, and matches again:
--   1. Every payout keeps its amount and date and gets its money first.
--   2. Every cost and fee is paid on its own date if there is money, otherwise
--      from the next money received, otherwise the owner owes it to IPS.
-- The owner's net balance changes only by the edit itself. An edit still stops
-- when payouts already sent are larger than all money received by their date,
-- and when a month is closed.
BEGIN;
SET LOCAL search_path TO public, extensions;

-- A payout may need more from money it already used once, when an earlier edit
-- freed some of it. Still refuse the same use twice inside one save.
ALTER TABLE public.owner_cash_source_consumptions
  DROP CONSTRAINT owner_cash_source_consumptions_pair_unique,
  ADD CONSTRAINT owner_cash_source_consumptions_pair_unique UNIQUE (source_movement_id,consumer_movement_id,created_at);
DROP INDEX public.owner_cash_source_consumptions_opening_pair_uidx;
CREATE UNIQUE INDEX owner_cash_source_consumptions_opening_pair_uidx
  ON public.owner_cash_source_consumptions(source_opening_entry_id,consumer_movement_id,created_at)
  WHERE source_opening_entry_id IS NOT NULL;

-- Undo one paid cost or fee, so it can be paid again.
CREATE FUNCTION app_private.release_owner_charge(
  p_org uuid, p_property uuid, p_allocation uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  item record;
  reversal uuid;
BEGIN
  SELECT c.id, c.owner_invoice_line_id, c.allocation_date, c.amount, s.event_date, o.owner_person_id
  INTO STRICT item
  FROM public.owner_charge_cash_allocations c
  JOIN public.owner_event_allocation_sets s ON s.organization_id=c.organization_id
    AND s.source_type='owner_invoice_payment' AND s.source_line_id=c.id
  JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
  WHERE c.organization_id=p_org AND c.property_id=p_property AND c.id=p_allocation
    AND c.reversal_of_id IS NULL AND c.amount>0
  FOR UPDATE OF c;
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
    allocation_date,amount,created_by,reversal_of_id)
  VALUES(p_org,p_property,item.owner_invoice_line_id,item.event_date,-item.amount,auth.uid(),item.id)
  RETURNING id INTO reversal;
  PERFORM public.allocate_owner_event(p_org,'reversal',reversal,'money-edit:'||reversal);
  RETURN jsonb_build_object('allocationId',item.id,'reversalId',reversal,'lineId',item.owner_invoice_line_id,
    'allocationDate',item.allocation_date,'amount',item.amount,'date',item.event_date,'ownerId',item.owner_person_id);
END;
$$;

-- Days on which this rent payment is used, so their months are locked in order.
CREATE FUNCTION app_private.rent_payment_use_days(p_org uuid, p_payment uuid) RETURNS SETOF date
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  SELECT DISTINCT debit.event_date
  FROM public.tenant_invoice_payment_allocations a
  JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
    AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
  JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
  JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
  JOIN app_private.owner_carryover_cash_reservations used ON used.organization_id=m.organization_id
    AND used.source_movement_id=m.id
  JOIN public.owner_component_movements debit ON debit.organization_id=used.organization_id
    AND debit.id=used.consumer_movement_id
  WHERE a.organization_id=p_org AND a.payment_id=p_payment
    AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
      AND r.reversal_of_movement_id=debit.id);
$$;

-- Entries still waiting to be assigned to the owner have no recorded money
-- behind them. Assign them first, in the same order as Prepare draft. When one
-- cannot be assigned, undo this step and let the caller's own checks decide.
CREATE FUNCTION app_private.assign_waiting_owner_money(
  p_org uuid, p_property uuid, p_currency public.currency_code
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  source record;
BEGIN
  IF p_org IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN RETURN; END IF;
  -- With no payout and no waiting deduction, nothing depends on this money.
  IF NOT EXISTS (SELECT FROM public.property_withdrawals w WHERE w.organization_id=p_org AND w.property_id=p_property
      AND w.currency=p_currency AND w.reversal_of_id IS NULL AND NOT EXISTS (SELECT FROM public.property_withdrawals r
        WHERE r.organization_id=p_org AND r.reversal_of_id=w.id))
    AND NOT EXISTS (SELECT FROM public.get_owner_event_allocation_queue(p_org,p_property,p_currency,
        DATE '0001-01-01',app_private.rent_business_date(p_org)) q
      WHERE q.allocation_set_id IS NULL AND q.source_type='owner_invoice_payment')
    THEN RETURN; END IF;
  LOOP
    SELECT q.source_type,q.source_line_id INTO source
    FROM public.get_owner_event_allocation_queue(p_org,p_property,p_currency,
      DATE '0001-01-01',app_private.rent_business_date(p_org)) q
    WHERE q.allocation_state='pending' AND q.allocation_set_id IS NULL
      -- Deposits and other tenant money may not belong to the owner. Leave them.
      AND (q.source_type IN ('management_fee_occurrence','owner_paid_cost','owner_invoice_payment','owner_distribution')
        OR (q.source_type='tenant_rent_receipt' AND EXISTS (SELECT FROM public.tenant_invoice_payment_allocations a
          JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
          WHERE a.organization_id=p_org AND a.id=q.source_line_id AND l.line_type='rent')))
    ORDER BY q.event_date, CASE
      WHEN q.source_type IN ('management_fee_occurrence','owner_paid_cost') THEN 0
      WHEN q.source_type='tenant_rent_receipt' THEN 1
      WHEN q.source_type='owner_invoice_payment' THEN 3
      ELSE 4 END, q.source_type,q.source_line_id
    LIMIT 1;
    EXIT WHEN NOT FOUND;
    PERFORM public.allocate_owner_event(p_org,source.source_type,source.source_line_id,
      'money-edit:'||source.source_type||':'||source.source_line_id);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RETURN;
END;
$$;

-- Release the costs and fees paid from this money, and note what every payout
-- took from it. The caller holds the month, owner and cash locks.
CREATE FUNCTION app_private.release_owner_money_uses(
  p_org uuid, p_property uuid, p_sources uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  item record;
  charges jsonb := '[]';
  kept jsonb := '[]';
BEGIN
  IF p_org IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid THEN RETURN NULL; END IF;
  PERFORM set_config('app.owner_money_edit','on',true);
  FOR item IN
    SELECT debit.id AS movement_id, debit.owner_person_id, debit.event_date, s.source_type, s.source_line_id,
      sum(used.consumed_amount) AS amount
    FROM app_private.owner_carryover_cash_reservations used
    JOIN public.owner_component_movements debit ON debit.organization_id=used.organization_id
      AND debit.id=used.consumer_movement_id
    JOIN public.owner_event_owner_allocations o ON o.organization_id=debit.organization_id
      AND o.id=debit.owner_event_owner_allocation_id
    JOIN public.owner_event_allocation_sets s ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
    WHERE used.organization_id=p_org AND used.source_movement_id=ANY(p_sources)
      AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
        AND r.reversal_of_movement_id=debit.id)
    GROUP BY 1,2,3,4,5
    ORDER BY debit.event_date DESC, debit.id DESC
  LOOP
    IF item.source_type='owner_invoice_payment' THEN
      charges:=charges||app_private.release_owner_charge(p_org,p_property,item.source_line_id);
    ELSE
      kept:=kept||jsonb_build_object('movementId',item.movement_id,'ownerId',item.owner_person_id,
        'date',item.event_date,'amount',item.amount);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('charges',charges,'payouts',kept);
END;
$$;

-- Give each payout its money again, then pay the released costs and fees.
CREATE FUNCTION app_private.restore_owner_money_uses(
  p_org uuid, p_property uuid, p_currency public.currency_code, p_from date,
  p_uses jsonb, p_entity_type text, p_entity uuid
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  payout record;
  cash record;
  charge uuid;
  charges jsonb := coalesce(p_uses->'charges','[]');
  settled jsonb := '[]';
  needed numeric;
  old_context text := current_setting('app.owner_balance_write_context',true);
  owner_id uuid;
BEGIN
  IF p_uses IS NULL THEN RETURN; END IF;
  FOR payout IN SELECT (x->>'movementId')::uuid AS movement_id,(x->>'ownerId')::uuid AS owner_id,
      (x->>'date')::date AS paid_on,(x->>'amount')::numeric AS amount
    FROM jsonb_array_elements(p_uses->'payouts') x ORDER BY 3,1
  LOOP
    -- The payout really left the bank. If its money is short, costs and fees
    -- paid from other money wait instead, newest first.
    WHILE app_private.unused_owner_cash_on(p_org,p_property,payout.owner_id,p_currency,payout.paid_on)<payout.amount LOOP
      SELECT s.source_line_id INTO charge
      FROM app_private.owner_carryover_cash_reservations used
      JOIN public.owner_component_movements debit ON debit.organization_id=used.organization_id
        AND debit.id=used.consumer_movement_id
      JOIN public.owner_event_owner_allocations o ON o.organization_id=debit.organization_id
        AND o.id=debit.owner_event_owner_allocation_id
      JOIN public.owner_event_allocation_sets s ON s.organization_id=o.organization_id AND s.id=o.allocation_set_id
        AND s.source_type='owner_invoice_payment'
      LEFT JOIN public.owner_component_movements receipt ON receipt.organization_id=used.organization_id
        AND receipt.id=used.source_movement_id
      LEFT JOIN public.owner_opening_balance_entries opening ON opening.organization_id=used.organization_id
        AND opening.id=used.source_opening_entry_id
      WHERE used.organization_id=p_org AND debit.property_id=p_property AND debit.owner_person_id=payout.owner_id
        AND debit.currency=p_currency AND coalesce(receipt.event_date,opening.effective_date)<=payout.paid_on
        AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
          AND r.reversal_of_movement_id IN (debit.id,receipt.id))
      ORDER BY debit.event_date DESC,debit.id DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'owner_money_already_paid_out' USING ERRCODE='23514';
      END IF;
      charges:=charges||app_private.release_owner_charge(p_org,p_property,charge);
    END LOOP;

    PERFORM set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
    needed:=app_private.consume_owner_held_cash(p_org,p_property,payout.owner_id,p_currency,payout.paid_on,
      payout.movement_id,payout.amount,auth.uid());
    FOR cash IN
      SELECT m.id, m.signed_amount-coalesce((SELECT sum(used.consumed_amount)
          FROM app_private.owner_carryover_cash_reservations used
          WHERE used.organization_id=p_org AND used.source_movement_id=m.id
            AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
              AND r.reversal_of_movement_id=used.consumer_movement_id)),0) AS unused
      FROM public.owner_component_movements m
      WHERE m.organization_id=p_org AND m.property_id=p_property AND m.owner_person_id=payout.owner_id
        AND m.currency=p_currency AND m.component='ips_held_owner_cash' AND m.signed_amount>0
        AND m.reversal_of_movement_id IS NULL AND m.event_date<=payout.paid_on
        AND NOT EXISTS (SELECT FROM app_private.owner_contribution_opening_transfers t
          WHERE t.organization_id=p_org AND t.movement_id=m.id)
        AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
          AND r.reversal_of_movement_id=m.id)
      ORDER BY m.event_date,m.id FOR UPDATE OF m
    LOOP
      EXIT WHEN needed<=0;
      CONTINUE WHEN cash.unused<=0;
      INSERT INTO public.owner_cash_source_consumptions(organization_id,source_movement_id,consumer_movement_id,
        consumed_amount,created_by)
      VALUES(p_org,cash.id,payout.movement_id,least(cash.unused,needed),auth.uid());
      needed:=needed-least(cash.unused,needed);
    END LOOP;
    IF needed<>0 THEN RAISE EXCEPTION 'owner_money_already_paid_out' USING ERRCODE='23514'; END IF;
  END LOOP;

  FOR owner_id IN SELECT DISTINCT (x->>'ownerId')::uuid FROM jsonb_array_elements(charges) x ORDER BY 1 LOOP
    settled:=settled||app_private.settle_released_owner_charges(p_org,p_property,owner_id,p_currency,
      (SELECT jsonb_agg(x) FROM jsonb_array_elements(charges) x WHERE (x->>'ownerId')::uuid=owner_id));
  END LOOP;
  PERFORM set_config('app.owner_money_edit','off',true);
  PERFORM set_config('app.owner_balance_write_context',coalesce(old_context,''),true);
  -- The owner's money can never be below zero on any day.
  FOR owner_id IN SELECT DISTINCT person_id FROM public.property_owners
    WHERE organization_id=p_org AND property_id=p_property ORDER BY 1 LOOP
    PERFORM app_private.assert_rematched_owner_charges(p_org,p_property,owner_id,p_currency,p_from,NULL,'[]');
  END LOOP;
  IF settled<>'[]' OR p_uses->'payouts'<>'[]' THEN
    INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)
    VALUES(p_org,auth.uid(),p_entity_type,p_entity,'rematched_owner_money',
      jsonb_build_object('charges',settled,'payouts',p_uses->'payouts'));
  END IF;
END;
$$;

-- True only while a checked owner money correction is open in this transaction.
CREATE FUNCTION app_private.pending_owner_contribution_edit(p_org uuid, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation IN ('correct_owner_contribution','void_owner_contribution') AND r.actor_id=auth.uid()
      AND r.status='pending' AND p_key='contribution-reversal:'||r.id::text);
$$;

REVOKE ALL ON FUNCTION
  app_private.release_owner_charge(uuid,uuid,uuid),
  app_private.rent_payment_use_days(uuid,uuid),
  app_private.assign_waiting_owner_money(uuid,uuid,public.currency_code),
  app_private.release_owner_money_uses(uuid,uuid,uuid[]),
  app_private.restore_owner_money_uses(uuid,uuid,public.currency_code,date,jsonb,text,uuid),
  app_private.pending_owner_contribution_edit(uuid,text)
FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
  definition text;
  patch record;
BEGIN

  definition := replace(pg_get_functiondef('app_private.apply_available_owner_cash(uuid,uuid,date,uuid)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '1c54fe6ae1196507e16d4b72e30fbde44e85d08f51f0d5c168b9f4e03bb15566' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.apply_available_owner_cash';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    AND current_setting('app.expense_owner_cash_mode', true) = 'explicit' THEN
    RETURN 0;
  END IF;
$old$,
     $new$    AND current_setting('app.expense_owner_cash_mode', true) = 'explicit' THEN
    RETURN 0;
  END IF;
  -- An edit matches the money itself, so the same cost is not paid twice.
  IF current_setting('app.owner_money_edit', true) = 'on' THEN
    RETURN 0;
  END IF;
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.apply_available_owner_cash';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.pending_rent_date_reversal(uuid,uuid,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'f9b992acbe4d015e9558cbab1256d0bfd9c0f4b0dcf6a15cb283321750f5ea55' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.pending_rent_date_reversal';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$        'correctedDate',split_part(p_key,':',3)))
  );$old$,
     $new$        'correctedDate',split_part(p_key,':',3)))
  ) OR EXISTS (
    -- The correction has its own request open in this transaction. It gives
    -- every payout its money back before it finishes.
    SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation IN ('correct_rent_payment','reverse_rent_payment') AND r.actor_id=auth.uid()
      AND r.status='pending' AND p_key='payment-fix-'||r.id::text||':reverse'
  );$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.pending_rent_date_reversal';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.allocate_owner_event_branch106(uuid,text,uuid,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '7f867c48e1a858a03d21403cb77f51f3c32492d54667d7ae0f5ffb891202e6a2' THEN
    RAISE EXCEPTION 'Unexpected definition of public.allocate_owner_event_branch106';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$        regexp_replace(v_idempotency_key,':owner:[0-9]{3}$',''))
    ) THEN$old$,
     $new$        regexp_replace(v_idempotency_key,':owner:[0-9]{3}$',''))
    ) AND NOT app_private.pending_owner_contribution_edit(p_organization_id,v_idempotency_key) THEN$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.allocate_owner_event_branch106';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.settle_released_owner_charges(uuid,uuid,uuid,public.currency_code,jsonb)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> 'fd4b94d5915b2d03e7d716d8ef4a41f8186c31f8fd1dcbd8567d9bf05f437aac' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.settle_released_owner_charges';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    -- A fee kept inside its rent month cannot wait for later money.
    IF v_day IS DISTINCT FROM v_item.event_date AND v_item.allocation_date <> v_item.event_date THEN
      RAISE EXCEPTION 'backdated_owner_cash_consumer' USING ERRCODE = '23514';
    END IF;
$old$,
     $new$    -- A fee kept inside its rent month cannot be paid from later money here.
    -- The owner owes it until the next rent.
    IF v_day IS DISTINCT FROM v_item.event_date AND v_item.allocation_date <> v_item.event_date THEN
      v_day := NULL;
    END IF;
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.settle_released_owner_charges';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.change_rent_payment(uuid,text,uuid,uuid,date,numeric,text,date,numeric,text,text,boolean,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '0729b611889f59e9721322b37a0a3982756584d5cad914ceed4ed3b980892f87' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.change_rent_payment';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  deduction_count bigint;
$old$,
     $new$  deduction_count bigint;
  uses jsonb;
$new$),
    ($old$    FROM unnest(ARRAY[p_original_date,p_corrected_date]) d ORDER BY 1 LOOP$old$,
     $new$    FROM (SELECT unnest(ARRAY[p_original_date,p_corrected_date]) d
      UNION SELECT app_private.rent_payment_use_days(p_organization_id,p_payment_id) WHERE ips) days ORDER BY 1 LOOP$new$),
    ($old$  IF ips AND p_corrected_date<>p_original_date AND EXISTS(
    SELECT FROM app_private.rent_payment_lines(p_organization_id,p_route,p_payment_id) WHERE NOT is_rent) THEN
    RAISE EXCEPTION 'tenant_rent_date_unsupported' USING ERRCODE='23514';
  END IF;
$old$,
     $new$$new$),
    ($old$(item->>'amount')::numeric)
      OR (ips AND p_corrected_date<>p_original_date AND EXISTS(
        SELECT FROM app_private.rent_payment_lines(p_organization_id,p_route,replacement) WHERE NOT is_rent)) THEN$old$,
     $new$(item->>'amount')::numeric) THEN$new$),
    ($old$  -- The checked reversal protects consumed owner cash. Also reject unassigned
$old$,
     $new$  IF ips AND has_owner_lines THEN
    PERFORM app_private.assign_waiting_owner_money(p_organization_id,bill.property_id,bill.currency);
  END IF;
  -- The checked reversal protects consumed owner cash. Also reject unassigned
$new$),
    ($old$  IF ips THEN
    reversal:=public.reverse_tenant_invoice_payment($old$,
     $new$  IF ips AND has_owner_lines THEN
    uses:=app_private.release_owner_money_uses(p_organization_id,bill.property_id,ARRAY(
      SELECT m.id FROM public.tenant_invoice_payment_allocations a
      JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
      JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE a.organization_id=p_organization_id AND a.payment_id=p_payment_id));
    SELECT count(*) INTO deduction_count FROM public.owner_charge_cash_allocations
      WHERE organization_id=p_organization_id AND property_id=bill.property_id;
  END IF;
  IF ips THEN
    reversal:=public.reverse_tenant_invoice_payment($new$),
    ($old$    RAISE EXCEPTION 'tenant_rent_date_fee_changed' USING ERRCODE='23514';
  END IF;
$old$,
     $new$    RAISE EXCEPTION 'tenant_rent_date_fee_changed' USING ERRCODE='23514';
  END IF;
  PERFORM app_private.restore_owner_money_uses(p_organization_id,bill.property_id,bill.currency,
    least(p_original_date,p_corrected_date),uses,'tenant_invoice_payment',p_payment_id);
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.change_rent_payment';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('app_private.post_owner_balance_adjustment(uuid,uuid)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '78c03c8598c3ed28537c026287645c7e840c067e751a557309f0cc62cc9bc9d7' THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.post_owner_balance_adjustment';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$      a.owner_person_id, a.currency, 'ips_held_owner_cash', a.adjustment_date));
$old$,
     $new$      a.owner_person_id, a.currency, 'ips_held_owner_cash', a.adjustment_date),
      -- Money already used by a cost, fee or payout cannot be taken twice.
      app_private.unused_owner_cash_on(a.organization_id, a.property_id, a.owner_person_id, a.currency, a.adjustment_date));
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in app_private.post_owner_balance_adjustment';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.change_tenant_rent_receipt_date(uuid,uuid,uuid,date,date,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '8002c57ba44005137c4c73347af636178d40f49191c7892158e5f22c7b8f8547' THEN
    RAISE EXCEPTION 'Unexpected definition of public.change_tenant_rent_receipt_date';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$    RAISE EXCEPTION 'tenant_rent_date_unsupported' USING ERRCODE='23514';
$old$,
     $new$    -- Parking and other charges use the full correction.
    RETURN app_private.change_rent_payment(p_organization_id,'through_ips',p_invoice_id,p_payment_id,
      p_original_date,payment.amount,coalesce(payment.reference,''),p_corrected_date,payment.amount,
      coalesce(payment.reference,''),p_idempotency_key,false,NULL);
$new$),
    ($old$    RAISE EXCEPTION 'tenant_rent_date_before_payment_required' USING ERRCODE='23514';
$old$,
     $new$    -- Money already used before the new date is matched again.
    replacement:=app_private.change_rent_payment(p_organization_id,'through_ips',p_invoice_id,p_payment_id,
      p_original_date,payment.amount,coalesce(payment.reference,''),p_corrected_date,payment.amount,
      coalesce(payment.reference,''),child_key||':used',false,NULL);
    PERFORM app_private.complete_financial_idempotency(claim.request_id,p_organization_id,actor,
      jsonb_build_object('replacementPaymentId',replacement,'originalPaymentId',p_payment_id));
    RETURN replacement;
$new$),
    ($old$    RAISE EXCEPTION 'tenant_rent_date_intervening_deduction' USING ERRCODE='23514';
$old$,
     $new$    -- Money already used before the new date is matched again.
    replacement:=app_private.change_rent_payment(p_organization_id,'through_ips',p_invoice_id,p_payment_id,
      p_original_date,payment.amount,coalesce(payment.reference,''),p_corrected_date,payment.amount,
      coalesce(payment.reference,''),child_key||':used',false,NULL);
    PERFORM app_private.complete_financial_idempotency(claim.request_id,p_organization_id,actor,
      jsonb_build_object('replacementPaymentId',replacement,'originalPaymentId',p_payment_id));
    RETURN replacement;
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.change_tenant_rent_receipt_date';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.correct_owner_contribution(uuid,uuid,date,numeric,text,text,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '8d7791afce69c05ad3649c1564c7e29c06c4a32dcec4e04c4b4ecbfd90d2bfdb' THEN
    RAISE EXCEPTION 'Unexpected definition of public.correct_owner_contribution';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  v_cash_before numeric;
$old$,
     $new$  v_cash_before numeric;
  v_uses jsonb;
$new$),
    ($old$  SELECT coalesce(sum(signed_amount),0) INTO v_cash_before FROM public.owner_component_movements
$old$,
     $new$  v_uses:=app_private.release_owner_money_uses(p_organization_id,v_original.property_id,ARRAY(
    SELECT m.id FROM public.owner_event_allocation_sets s
    JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
    JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
    WHERE s.organization_id=p_organization_id AND s.source_type='owner_contribution' AND s.source_line_id=p_cash_event_id));
  SELECT coalesce(sum(signed_amount),0) INTO v_cash_before FROM public.owner_component_movements
$new$),
    ($old$  IF EXISTS (WITH daily AS (
$old$,
     $new$  PERFORM app_private.restore_owner_money_uses(p_organization_id,v_original.property_id,v_original.currency,
    least(p_event_date,v_original.event_date),v_uses,'owner_cash_event',p_cash_event_id);
  IF EXISTS (WITH daily AS (
$new$),
    ($old$  -- allocate_owner_event rejects any active consumer of the original source.
  -- Do not release, replace or reassign those consumers' reservations.
$old$,
     $new$  -- Costs and fees were released above. Payouts keep their amount and date, and
  -- get their money again after the change.
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.correct_owner_contribution';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;

  definition := replace(pg_get_functiondef('public.void_owner_contribution(uuid,uuid,text,text)'::regprocedure),chr(13),'');
  IF encode(sha256(convert_to(definition,'UTF8')),'hex') <> '309c5efcad6fbc1b58d23b040aacc941accdcb0d881f56f101f0834e4284cdf4' THEN
    RAISE EXCEPTION 'Unexpected definition of public.void_owner_contribution';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($old$  v_cash_before numeric;
$old$,
     $new$  v_cash_before numeric;
  v_uses jsonb;
$new$),
    ($old$  SELECT coalesce(sum(signed_amount),0) INTO v_cash_before FROM public.owner_component_movements
$old$,
     $new$  v_uses:=app_private.release_owner_money_uses(p_organization_id,v_original.property_id,ARRAY(
    SELECT m.id FROM public.owner_event_allocation_sets s
    JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
    JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
    WHERE s.organization_id=p_organization_id AND s.source_type='owner_contribution' AND s.source_line_id=p_cash_event_id));
  SELECT coalesce(sum(signed_amount),0) INTO v_cash_before FROM public.owner_component_movements
$new$),
    ($old$  IF EXISTS (WITH daily AS (
$old$,
     $new$  PERFORM app_private.restore_owner_money_uses(p_organization_id,v_original.property_id,v_original.currency,
    least(p_event_date,v_original.event_date),v_uses,'owner_cash_event',p_cash_event_id);
  IF EXISTS (WITH daily AS (
$new$),
    ($old$  -- allocate_owner_event rejects any active consumer of the original source.
  -- Do not release, replace or reassign those consumers' reservations.
$old$,
     $new$  -- Costs and fees were released above. Payouts keep their amount and date, and
  -- get their money again after the change.
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected text in public.void_owner_contribution';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
