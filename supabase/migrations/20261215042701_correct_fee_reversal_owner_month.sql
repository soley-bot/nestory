BEGIN;

-- A fee can have a raw settlement date in a different month from the assigned
-- owner debit. A date correction must unwind that debit on its assigned day.
-- Keep the original source, raw old_date, ordinary cancellations and the
-- original allocation fingerprint intact. Cover both correction entry points.
DO $patch$
DECLARE
  target record;
  definition text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('app_private.run_fee_payment_date_correction(uuid,uuid,date,text,text,text,boolean)',
     'd5074a04af7da6fd01a9b84ff4b586ee1a7659e364006bcb55e9a1bd9eaef433'),
    ('app_private.run_owner_distribution_fee_recovery(uuid,uuid,date,text,text,text,boolean,uuid,date)',
     '8bed722ef5fe12b56dfbea02bbd0142b652b94a8420d62c202da9181b5a97f63')
  ) AS targets(signature, sha256) LOOP
    definition := replace(pg_get_functiondef(target.signature::regprocedure),chr(13),'');
    IF encode(extensions.digest(definition,'sha256'),'hex') <> target.sha256 THEN
      RAISE EXCEPTION 'fee_reversal_predecessor_changed: %',target.signature;
    END IF;
    definition := replace(definition,'v_business_date date;', $decl$v_business_date date;
  v_original_event_date date;
  v_replacement_event_date date;
  v_proposed public.owner_charge_cash_allocations%ROWTYPE;$decl$);
    definition := replace(definition,'v_before := app_private.fee_payment_date_snapshot', $dates$v_original_event_date := app_private.owner_fee_cash_event_date(v_original);
  v_proposed := v_original;
  v_proposed.id := v_replacement;
  v_proposed.allocation_date := p_new_date;
  v_replacement_event_date := app_private.owner_fee_cash_event_date(v_proposed);
  v_before := app_private.fee_payment_date_snapshot$dates$);
    -- Lock, check closure and validate daily funding from the earliest of the
    -- stored and effective dates. Reject pre-deployment or raced previews.
    definition := replace(definition,'UNION SELECT p_new_date UNION SELECT v_original.allocation_date)',
      'UNION SELECT p_new_date UNION SELECT v_original.allocation_date UNION SELECT v_original_event_date UNION SELECT v_replacement_event_date)');
    definition := replace(definition,'least(p_new_date,v_original.allocation_date)',
      'least(p_new_date,v_original.allocation_date,v_original_event_date,v_replacement_event_date)');
    definition := replace(definition,'IF v_locked IS DISTINCT FROM v_before THEN',
      $locked$IF v_locked IS DISTINCT FROM v_before
    OR v_original_event_date IS DISTINCT FROM app_private.owner_fee_cash_event_date(v_original)
    OR v_replacement_event_date IS DISTINCT FROM app_private.owner_fee_cash_event_date(v_proposed) THEN$locked$);
    definition := replace(definition,'''snapshot'',v_locked,',
      '''snapshot'',v_locked,''reverseOn'',v_original_event_date,''replaceOn'',v_replacement_event_date,');
    definition := replace(definition,'CASE WHEN p_new_date<v_original.allocation_date THEN -v_original.amount ELSE v_original.amount END',
      'CASE WHEN v_replacement_event_date=v_original_event_date THEN 0 WHEN v_replacement_event_date<v_original_event_date THEN -v_original.amount ELSE v_original.amount END');
    definition := replace(definition,'v_original.owner_invoice_line_id,v_original.allocation_date,-v_original.amount',
      'v_original.owner_invoice_line_id,v_original_event_date,-v_original.amount');
    EXECUTE definition;
  END LOOP;

  -- The source drill-down and draft statement must select the same movements
  -- as the period engine, including dated adjustments to an older source.
  definition := replace(pg_get_functiondef(
    'public.get_owner_balance_source_ledger(uuid,uuid,uuid,public.currency_code,date,date)'::regprocedure),chr(13),'');
  IF encode(extensions.digest(definition,'sha256'),'hex') <> 'fdce6a831606dd5ebb0583736fedd4aa54439bf9013136fd259ce0fa7bd30e65'
    OR cardinality(string_to_array(definition,'allocation_set.event_date')) <> 5 THEN
    RAISE EXCEPTION 'fee_reversal_source_ledger_predecessor_changed';
  END IF;
  EXECUTE replace(definition,'allocation_set.event_date','coalesce(movement.event_date,allocation_set.event_date)');
END;
$patch$;

-- Operator-only repair of a proven, previously materialized correction. Never
-- edit a cash source, assignment, consumption, prior movement or issued period.
-- The two linked legs stay on the audited reversal allocation. Reversing the
-- late credit, then reinstating it at the original debit date, changes neither
-- lifetime component totals nor the pool of unreserved positive cash sources.
CREATE FUNCTION app_private.realign_pilot_fee_reversal(p_correction_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $repair$
DECLARE
  f public.fee_payment_date_corrections%ROWTYPE;
  target record;
  leg record;
  d date;
  undo_id uuid;
  restored_id uuid;
  applied integer := 0;
  verified integer := 0;
  movement_ids uuid[] := '{}';
  prior_context text := current_setting('app.owner_balance_write_context',true);
  prior_period_context text := current_setting('app.owner_balance_period_write_context',true);
BEGIN
  SELECT * INTO STRICT f FROM public.fee_payment_date_corrections
    WHERE id=p_correction_id AND organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73';
  FOR d IN SELECT generate_series(date_trunc('month',f.new_date::timestamp),
      date_trunc('month',f.old_date::timestamp),interval '1 month')::date
  LOOP
    PERFORM app_private.lock_open_property_financial_month(f.organization_id,f.property_id,'USD',d);
  END LOOP;

  SELECT i.owner_person_id AS owner_id, s.event_date AS debit_date, rs.event_date AS credit_date,
    s.id AS original_set, rs.id AS reversal_set, ns.id AS replacement_set
  INTO STRICT target
  FROM public.owner_charge_cash_allocations c
  JOIN public.owner_charge_cash_allocations r ON r.organization_id=c.organization_id AND r.id=f.reversal_allocation_id
    AND r.reversal_of_id=c.id AND r.property_id=f.property_id AND r.owner_invoice_line_id=c.owner_invoice_line_id
    AND r.amount=-f.amount
  JOIN public.owner_charge_cash_allocations n ON n.organization_id=c.organization_id AND n.id=f.replacement_allocation_id
    AND n.reversal_of_id IS NULL AND n.property_id=f.property_id AND n.owner_invoice_line_id=c.owner_invoice_line_id
    AND n.amount=f.amount AND n.allocation_date=f.new_date
  JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id AND l.source_type='management_fee'
  JOIN public.owner_invoices i ON i.organization_id=c.organization_id AND i.id=l.invoice_id
    AND i.property_id=f.property_id AND i.lifecycle='issued' AND i.currency='USD'
  JOIN public.management_fee_occurrences fee ON fee.organization_id=c.organization_id AND fee.id=l.source_id
    AND fee.property_id=f.property_id AND fee.reversal_of_id IS NULL
  JOIN public.tenant_invoices rent ON rent.organization_id=c.organization_id AND rent.id=fee.tenant_invoice_id
    AND rent.billing_period_start=f.new_date
  JOIN public.owner_event_allocation_sets s ON s.organization_id=c.organization_id AND s.source_type='owner_invoice_payment'
    AND s.source_line_id=c.id AND s.property_id=f.property_id AND s.gross_signed_amount=-f.amount
    AND s.explicit_owner_person_id=i.owner_person_id AND s.currency='USD'
  JOIN public.owner_event_allocation_sets rs ON rs.organization_id=c.organization_id AND rs.source_type='reversal'
    AND rs.source_line_id=r.id AND rs.reversal_of_allocation_set_id=s.id AND rs.property_id=f.property_id
    AND rs.gross_signed_amount=f.amount AND rs.explicit_owner_person_id=i.owner_person_id AND rs.currency='USD'
    AND rs.event_date=r.allocation_date
  JOIN public.owner_event_allocation_sets ns ON ns.organization_id=c.organization_id AND ns.source_type='owner_invoice_payment'
    AND ns.source_line_id=n.id AND ns.property_id=f.property_id AND ns.gross_signed_amount=-f.amount
    AND ns.explicit_owner_person_id=i.owner_person_id AND ns.currency='USD' AND ns.event_date=f.new_date
  WHERE c.organization_id=f.organization_id AND c.id=f.original_allocation_id AND c.property_id=f.property_id
    AND c.reversal_of_id IS NULL AND c.amount=f.amount AND c.allocation_date=f.old_date
    AND s.event_date=(f.new_date+interval '1 month - 1 day')::date AND f.old_date>s.event_date
    AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines t
      WHERE t.organization_id=c.organization_id AND t.invoice_id=rent.id AND t.line_type='rent');

  IF target.credit_date=target.debit_date THEN RETURN false; END IF;
  IF target.credit_date<>f.old_date THEN RAISE EXCEPTION 'unexpected_fee_reversal_date'; END IF;
  PERFORM app_private.lock_owner_balance_lifecycle(f.organization_id,f.property_id,target.owner_id,'USD');
  PERFORM pg_advisory_xact_lock(hashtextextended(f.organization_id::text||':'||f.property_id::text||':owner-cash',0));
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=f.organization_id
      AND p.property_id=f.property_id AND p.owner_person_id=target.owner_id AND p.currency='USD'
      AND p.month_start>=f.new_date AND (p.status='closed' OR p.closed_revision_id IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.owner_close_revisions rev WHERE rev.organization_id=f.organization_id
      AND rev.property_id=f.property_id AND rev.owner_person_id=target.owner_id AND rev.currency='USD'
      AND rev.month_start>=f.new_date AND rev.status IN ('preparing','closed'))
    OR EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations c WHERE c.organization_id=f.organization_id
      AND c.reversal_of_id IN (f.replacement_allocation_id,f.reversal_allocation_id)) THEN
    RAISE EXCEPTION 'fee_reversal_repair_requires_review';
  END IF;

  PERFORM set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
  FOR leg IN
    SELECT m.*, u.id AS offset_id, v.id AS corrected_id
    FROM public.owner_event_owner_allocations a
    JOIN public.owner_component_movements m ON m.owner_event_owner_allocation_id=a.id AND m.organization_id=f.organization_id
      AND m.property_id=f.property_id AND m.owner_person_id=target.owner_id AND m.currency='USD'
      AND m.event_date=target.credit_date AND m.signed_amount=f.amount
    JOIN public.owner_component_movements original ON original.id=m.reversal_of_movement_id
      AND original.component=m.component AND original.event_date=target.debit_date AND original.signed_amount=-f.amount
      AND original.property_id=m.property_id AND original.owner_person_id=m.owner_person_id AND original.currency=m.currency
    JOIN public.owner_event_owner_allocations oa ON oa.id=original.owner_event_owner_allocation_id
      AND oa.allocation_set_id=target.original_set AND oa.owner_person_id=target.owner_id
    JOIN public.owner_event_owner_allocations na ON na.allocation_set_id=target.replacement_set AND na.owner_person_id=target.owner_id
    JOIN public.owner_component_movements replacement ON replacement.owner_event_owner_allocation_id=na.id
      AND replacement.component=m.component AND replacement.signed_amount=-f.amount AND replacement.event_date=f.new_date
      AND replacement.property_id=m.property_id AND replacement.owner_person_id=m.owner_person_id AND replacement.currency=m.currency
    LEFT JOIN public.owner_component_movements u ON u.reversal_of_movement_id=m.id
      AND u.owner_event_owner_allocation_id=a.id AND u.component=m.component AND u.event_date=m.event_date AND u.signed_amount=-f.amount
    LEFT JOIN public.owner_component_movements v ON v.reversal_of_movement_id=u.id
      AND v.owner_event_owner_allocation_id=a.id AND v.component=m.component AND v.event_date=target.debit_date AND v.signed_amount=f.amount
    WHERE a.allocation_set_id=target.reversal_set AND a.organization_id=f.organization_id AND a.owner_person_id=target.owner_id
      AND a.allocated_gross_signed_amount=f.amount
      AND ((m.component='ips_held_owner_cash' AND m.movement_order=1) OR (m.component='owner_due_to_ips' AND m.movement_order=2))
    ORDER BY m.movement_order
  LOOP
    verified := verified+1;
    IF leg.corrected_id IS NOT NULL THEN CONTINUE; END IF;
    IF leg.offset_id IS NOT NULL THEN RAISE EXCEPTION 'incomplete_fee_reversal_repair'; END IF;
    undo_id := gen_random_uuid();
    restored_id := gen_random_uuid();
    -- Attribute the derived movements to the correction's original author.
    -- The separate system audit below identifies this migration as the writer.
    INSERT INTO public.owner_component_movements(id,organization_id,owner_event_owner_allocation_id,
      property_id,owner_person_id,currency,event_date,month_start,component,signed_amount,movement_order,reversal_of_movement_id,created_by)
    VALUES
      (undo_id,f.organization_id,leg.owner_event_owner_allocation_id,f.property_id,target.owner_id,'USD',
       leg.event_date,leg.month_start,leg.component,-f.amount,leg.movement_order+2,leg.id,f.created_by),
      (restored_id,f.organization_id,leg.owner_event_owner_allocation_id,f.property_id,target.owner_id,'USD',
       target.debit_date,f.new_date,leg.component,f.amount,leg.movement_order+4,undo_id,f.created_by);
    movement_ids := movement_ids || ARRAY[undo_id,restored_id];
    applied := applied+1;
  END LOOP;
  PERFORM set_config('app.owner_balance_write_context',coalesce(prior_context,''),true);
  IF verified<>2 OR applied NOT IN (0,2) THEN RAISE EXCEPTION 'fee_reversal_movement_lineage_invalid'; END IF;
  IF applied=0 THEN RETURN false; END IF;
  PERFORM set_config('app.owner_balance_period_write_context','checked-rollforward-v1',true);
  UPDATE public.owner_balance_periods SET status='stale',blocked_reason_code=NULL,blocked_reason_detail=NULL,
    stale_at=now(),stale_reason='source_allocation_changed'
    WHERE organization_id=f.organization_id AND property_id=f.property_id AND owner_person_id=target.owner_id
      AND currency='USD' AND month_start>=f.new_date AND status IN ('ready','stale');
  PERFORM set_config('app.owner_balance_period_write_context',coalesce(prior_period_context,''),true);
  INSERT INTO public.activity_logs(organization_id,entity_type,entity_id,action,new_values)
    VALUES(f.organization_id,'fee_payment_date_correction',f.id,'owner_reversal_date_realigned',
      jsonb_build_object('migration','20261215042701','movementIds',movement_ids,
        'fromDate',target.credit_date,'toDate',target.debit_date,'amount',f.amount,'cashTransferred',0));
  RETURN true;
END;
$repair$;
REVOKE ALL ON FUNCTION app_private.realign_pilot_fee_reversal(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Separate the approved operator action from deployment. CI must preserve
-- every Pilot row count. This migration never calls either repair function.
-- Pin the two reviewed corrections without embedding personal information.
CREATE FUNCTION app_private.realign_pilot_october_2026_fee_reversals()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $backfill$
DECLARE item record; found_count integer := 0; applied_count integer := 0;
BEGIN
  FOR item IN
    SELECT f.id,f.old_date,f.new_date,f.amount,expected.raw_date,expected.value
    FROM public.fee_payment_date_corrections f JOIN (VALUES
      ('4af112c162b8bbfd966f107924d823022da5402506043574efe699747f3cc7a1',DATE '2026-11-26',70.00),
      ('9a9b53d3521830bbe33ab783a52d998a3003335fe0db46d8cdc605ae263de843',DATE '2026-12-08',100.00)
    ) expected(hash,raw_date,value) ON encode(extensions.digest(f.id::text,'sha256'),'hex')=expected.hash
    WHERE f.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'
    ORDER BY f.property_id
  LOOP
    IF item.old_date<>item.raw_date OR item.new_date<>DATE '2026-10-01' OR item.amount<>item.value THEN
      RAISE EXCEPTION 'pilot_fee_reversal_scope_changed';
    END IF;
    IF app_private.realign_pilot_fee_reversal(item.id) THEN applied_count := applied_count+1; END IF;
    found_count := found_count+1;
  END LOOP;
  IF found_count<>2 OR applied_count NOT IN (0,2) THEN RAISE EXCEPTION 'pilot_fee_reversal_scope_incomplete'; END IF;
  RETURN applied_count;
END;
$backfill$;
REVOKE ALL ON FUNCTION app_private.realign_pilot_october_2026_fee_reversals() FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
