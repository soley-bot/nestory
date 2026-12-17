BEGIN;

-- One reconciled historical case. No customer data, caller-supplied amounts
-- or editable notes select a posting path. A new question cannot opt in.
CREATE FUNCTION app_private.is_confirmed_rent_split(p_org uuid,p_flag uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND encode(extensions.digest(p_flag::text,'sha256'),'hex')=
      '72f880080c1d1fe4a29f6f9387f6afd184528f056deff8dd21e8bd0f72af5c85';
$$;
REVOKE ALL ON FUNCTION app_private.is_confirmed_rent_split(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- The owner queue currently treats every deposit reversal as a reversal
-- of an allocated receipt/refund. A canceled, never-credited retention has
-- no owner movement to reverse. Exclude only this proven neutral pair.
DO $queue$
DECLARE
  definition text:=replace(pg_get_functiondef(
    'app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)'::regprocedure),chr(13),'');
  anchor text:=$old$      AND (event.reversal_of_id IS NOT NULL OR event.event_type IN ('received', 'refunded'))$old$;
BEGIN
  IF encode(extensions.digest(definition,'sha256'),'hex')<>'3e12b7391de05ca33deb315171b110476e6ace7c8264d007db19c8f58712f35c'
    OR cardinality(string_to_array(definition,anchor))<>2 THEN
    RAISE EXCEPTION 'Unexpected owner event queue predecessor';
  END IF;
  EXECUTE replace(definition,anchor,anchor || $filter$
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_events retained
        JOIN public.finance_entry_flags flag ON flag.organization_id=retained.organization_id
          AND flag.source_type='lease_deposit_event' AND flag.source_id=retained.id
        WHERE retained.id=event.reversal_of_id AND retained.organization_id=event.organization_id
          AND retained.lease_deposit_id=event.lease_deposit_id AND retained.property_id=event.property_id
          AND retained.currency=event.currency AND retained.amount=event.amount
          AND retained.event_type='retained' AND retained.reversal_of_id IS NULL
          AND event.event_type='reversed' AND retained.event_date=event.event_date
          AND app_private.is_confirmed_rent_split(flag.organization_id,flag.id)
          AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets posted
            WHERE posted.organization_id=retained.organization_id AND posted.source_line_id=retained.id)
      )$filter$);
END;
$queue$;

ALTER FUNCTION app_private.preview_retained_deposit_credit(uuid,uuid) RENAME TO preview_single_retained_credit;
ALTER FUNCTION app_private.apply_retained_deposit_to_owner(uuid,uuid,text,boolean) RENAME TO apply_single_retained_credit;
REVOKE ALL ON FUNCTION app_private.preview_single_retained_credit(uuid,uuid),
  app_private.apply_single_retained_credit(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION app_private.preview_retained_deposit_credit(p_organization_id uuid,p_flag_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  org CONSTANT uuid:=p_organization_id;
  base jsonb;
  facts record;
  split jsonb;
BEGIN
  base:=app_private.preview_single_retained_credit(org,p_flag_id);
  IF app_private.is_confirmed_rent_split(org,p_flag_id) IS NOT TRUE THEN RETURN base; END IF;
  IF app_private.is_super_admin(org) IS NOT TRUE THEN
    RAISE EXCEPTION 'Finance administrator required' USING ERRCODE='42501';
  END IF;
  -- Require the actual ended lease, receipt, one matching owner, exact
  -- liability, original fee rule and absence of any competing source.
  SELECT l.id lease_id,l.property_id,l.unit_id,d.id deposit_id,e.id retained_id,
    r.id receipt_id,r.liability_account_id account_id,t.id term_id,b.id rule_id
  INTO STRICT facts
  FROM public.finance_entry_flags flag
  JOIN public.lease_deposit_events e ON e.organization_id=org AND e.id=flag.source_id
  JOIN public.lease_deposits d ON d.organization_id=org AND d.id=e.lease_deposit_id
  JOIN public.leases l ON l.organization_id=org AND l.id=d.lease_id
  JOIN public.lease_deposit_events r ON r.organization_id=org AND r.lease_deposit_id=d.id
    AND r.event_type='received' AND r.amount=e.amount AND r.event_date=e.event_date
    AND r.liability_account_id=e.liability_account_id AND r.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events x WHERE x.reversal_of_id=r.id)
  JOIN public.finance_accounts a ON a.organization_id=org AND a.id=r.liability_account_id
    AND a.archived_at IS NULL AND a.use_for_lease_deposits AND a.account_class='liability'
    AND a.account_subtype='current_liability' AND (a.property_id IS NULL OR a.property_id=l.property_id)
  JOIN public.lease_terms t ON t.organization_id=org AND t.lease_id=l.id AND t.archived_at IS NULL
    AND t.status='terminated' AND t.authority_kind='authoritative'
    AND t.start_date='2026-07-01' AND t.end_date='2026-10-10' AND t.rent_currency='USD' AND t.rent_amount=1000
  JOIN public.lease_billing_terms b ON b.organization_id=org AND b.lease_id=l.id AND b.property_id=l.property_id
    AND b.superseded_at IS NULL AND b.archived_at IS NULL AND b.effective_from<='2026-10-01'
    AND (b.effective_to IS NULL OR b.effective_to>='2026-10-10') AND b.collection_route='through_ips'
    AND b.charge_management_fee_when_active AND b.management_fee_mode='percentage' AND b.management_fee_value=10
  WHERE flag.organization_id=org AND flag.id=p_flag_id AND e.event_date='2026-10-15' AND e.amount=1000
    AND d.deposit_type='security' AND d.archived_at IS NULL AND l.deposit_amount=1000 AND t.rent_due_day=7;

  IF EXISTS (SELECT 1 FROM public.lease_deposits d JOIN public.leases l ON l.id=d.lease_id
       WHERE l.organization_id=org AND l.property_id=facts.property_id AND d.id<>facts.deposit_id)
    OR EXISTS (SELECT 1 FROM public.tenant_invoices i WHERE i.organization_id=org AND i.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.finance_income_items i WHERE i.organization_id=org AND i.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.management_fee_occurrences m WHERE m.organization_id=org AND m.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=org AND s.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.owner_cash_events c WHERE c.organization_id=org AND c.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations c WHERE c.organization_id=org AND c.property_id=facts.property_id)
    OR EXISTS (SELECT 1 FROM public.owner_opening_balance_entries o WHERE o.organization_id=org
       AND o.property_id=facts.property_id AND o.signed_amount<>0)
    OR EXISTS (SELECT 1 FROM public.ledger_entries x WHERE x.organization_id=org AND x.property_id=facts.property_id
       AND x.direction='income' AND x.source_type IS DISTINCT FROM 'deposit_event' AND x.archived_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.deposit_rent_custody_confirmations c WHERE c.organization_id=org AND c.lease_deposit_id=facts.deposit_id)
    OR app_private.property_held_cash_balance(org,facts.property_id)<>0
  THEN RAISE EXCEPTION 'Check for existing deposit, rent or key income' USING ERRCODE='23505'; END IF;

  IF app_private.is_financial_month_locked(org,facts.property_id,'2026-10-01')
    OR EXISTS (SELECT 1 FROM public.owner_balance_periods bp WHERE bp.organization_id=org AND bp.property_id=facts.property_id
      AND bp.month_start>='2026-10-01' AND (bp.status='closed' OR bp.closed_revision_id IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.owner_close_series s WHERE s.organization_id=org AND s.property_id=facts.property_id
      AND s.month_start>='2026-10-01' AND s.current_closed_revision_id IS NOT NULL)
  THEN RAISE EXCEPTION 'Owner or financial month is closed' USING ERRCODE='55000'; END IF;

  split:=jsonb_build_object('rental_month',date '2026-10-01','key_income',100,'management_fee',100,'owner_net',1000);
  -- Old clients can only submit the ordinary fingerprint, which cannot
  -- authorize this conversion. The new confirmation binds the entire split.
  RETURN base || jsonb_build_object('rent_split',split || jsonb_build_object('fingerprint',
    app_private.canonical_financial_payload_hash(jsonb_build_object(
      'operation','deposit_rent_split','source',base,'facts',to_jsonb(facts),'split',split))));
END;
$$;

CREATE FUNCTION app_private.apply_retained_deposit_to_owner(
  p_organization_id uuid,p_flag_id uuid,p_fingerprint text,p_verified boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  org CONSTANT uuid:=p_organization_id;
  actor CONSTANT uuid:=auth.uid();
  rental_month CONSTANT date:='2026-10-01';
  day_paid CONSTANT date:='2026-10-15';
  f public.finance_entry_flags%ROWTYPE;
  kept public.lease_deposit_events%ROWTYPE;
  receipt public.lease_deposit_events%ROWTYPE;
  fee public.management_fee_occurrences%ROWTYPE;
  rent_bill public.tenant_invoices%ROWTYPE;
  generated_invoice uuid; lease_id_ uuid; owner_id uuid; key_root uuid; key_received uuid; key_kept uuid;
  key_flag uuid; key_credit uuid; rent_line uuid; application uuid; fee_line uuid; fee_cash uuid;
  plan jsonb; rent_plan jsonb; payload jsonb; replay jsonb; claim record;
  prefix CONSTANT text:='deposit-rent-split-'||p_flag_id::text;
  custody numeric; net numeric; due numeric;
  old_pair record;
BEGIN
  IF app_private.is_confirmed_rent_split(org,p_flag_id) IS NOT TRUE THEN
    RETURN app_private.apply_single_retained_credit(org,p_flag_id,p_fingerprint,p_verified);
  END IF;
  IF actor IS NULL OR app_private.is_super_admin(org) IS NOT TRUE
     OR app_private.current_privileged_email_step_up_satisfied(org) IS NOT TRUE THEN
    RAISE EXCEPTION 'Verified finance administrator required' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(org,day_paid);
  IF p_verified IS NOT TRUE OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Verify the rent split first' USING ERRCODE='23514';
  END IF;
  SELECT * INTO STRICT f FROM public.finance_entry_flags WHERE organization_id=org AND id=p_flag_id FOR UPDATE;
  PERFORM app_private.deposit_rent_authorize(org,f.property_id,'finance.record_payments');
  PERFORM app_private.assert_property_permission(org,f.property_id,'finance.correct_records');
  payload:=jsonb_build_object('flag',p_flag_id,'preview',p_fingerprint);
  replay:=app_private.get_financial_idempotency_replay(org,'deposit_rent_split',prefix,actor,payload);
  IF replay IS NOT NULL THEN RETURN (replay->>'credit')::uuid; END IF;
  plan:=app_private.preview_retained_deposit_credit(org,p_flag_id);
  IF plan#>>'{rent_split,fingerprint}' IS DISTINCT FROM p_fingerprint THEN
    RAISE EXCEPTION 'Deposit preview changed' USING ERRCODE='40001';
  END IF;

  owner_id:=(plan->>'owner_person_id')::uuid;
  SELECT * INTO STRICT kept FROM public.lease_deposit_events WHERE organization_id=org AND id=f.source_id;
  PERFORM app_private.lock_open_property_financial_month(org,f.property_id,'USD',rental_month);
  PERFORM app_private.lock_open_property_financial_month(org,f.property_id,'USD',app_private.rent_business_date(org));
  PERFORM 1 FROM public.properties WHERE organization_id=org AND id=f.property_id FOR UPDATE;
  SELECT d.lease_id INTO STRICT lease_id_ FROM public.lease_deposits d
    WHERE d.organization_id=org AND d.id=kept.lease_deposit_id FOR UPDATE;
  PERFORM 1 FROM public.leases WHERE organization_id=org AND id=lease_id_ FOR UPDATE;
  PERFORM app_private.lock_owner_opening_roster_inputs(org,f.property_id,day_paid);
  PERFORM app_private.lock_owner_balance_mutation(org,f.property_id,owner_id,'USD',day_paid);
  IF app_private.preview_retained_deposit_credit(org,p_flag_id)#>>'{rent_split,fingerprint}' IS DISTINCT FROM p_fingerprint THEN
    RAISE EXCEPTION 'Deposit preview changed' USING ERRCODE='40001';
  END IF;
  SELECT * INTO STRICT claim FROM app_private.claim_financial_idempotency(org,'deposit_rent_split',prefix,actor,payload);
  IF claim.is_replay THEN RETURN (claim.result_ids->>'credit')::uuid; END IF;
  SELECT e.* INTO STRICT receipt FROM public.lease_deposit_events e WHERE e.organization_id=org
    AND e.lease_deposit_id=kept.lease_deposit_id AND e.event_type='received' AND e.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events r WHERE r.reversal_of_id=e.id);

  -- Generate one lease month and retain the original proration in the
  -- correction history. No lease or move-out date is rewritten.
  generated_invoice:=app_private.generate_simple_lease_rent_invoice(
    org,lease_id_,rental_month,rental_month,'manual_recovery',actor);
  SELECT i.* INTO STRICT rent_bill FROM public.tenant_invoices i
    WHERE i.organization_id=org AND i.id=generated_invoice;
  IF rent_bill.total_amount<>322.58 OR rent_bill.management_fee_amount<>32.26
    OR rent_bill.property_id<>f.property_id OR rent_bill.unit_id<>f.unit_id OR rent_bill.lifecycle<>'issued'
  THEN RAISE EXCEPTION 'Check the issued rent' USING ERRCODE='23514'; END IF;
  rent_plan:=public.preview_historical_rent_correction(org,rent_bill.id,1000,7);
  IF (rent_plan->>'canApply')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Rent correction needs review: %',rent_plan->'blockers' USING ERRCODE='23514';
  END IF;
  PERFORM public.correct_historical_rent(org,rent_bill.id,1000,7,
    'Confirmed full October rent paid from the security deposit.',rent_plan->>'previewHash',prefix||'-rent');
  SELECT l.id INTO STRICT rent_line FROM public.tenant_invoice_lines l
    WHERE l.organization_id=org AND l.invoice_id=rent_bill.id AND l.line_type='rent'
      AND l.amount=1000 AND l.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_lines r WHERE r.reversal_of_id=l.id);

  -- Reverse the uncredited retention only, then apply the original funds
  -- to the corrected rent. No bank or tenant rent receipt is created.
  PERFORM public.correct_lease_deposit_event(org,kept.id,
    'Apply the security deposit to October rent instead of forfeiture.',NULL,NULL,NULL,NULL,NULL,prefix||'-undo');
  -- Mirror a previously canceled receipt with its linked reversal so the
  -- stale import cannot remain as a second, unassigned deposit.
  FOR old_pair IN SELECT r.id original_id,x.id reversal_id
    FROM public.lease_deposit_events r JOIN public.lease_deposit_events x
      ON x.organization_id=r.organization_id AND x.reversal_of_id=r.id AND x.lease_deposit_id=r.lease_deposit_id
    WHERE r.organization_id=org AND r.lease_deposit_id=kept.lease_deposit_id AND r.event_type='received'
      AND x.event_type='reversed' AND x.event_date=r.event_date AND r.event_date=rental_month
      AND r.amount=1000 AND x.amount=1000
  LOOP
    PERFORM public.allocate_owner_event(org,'security_deposit_receipt',old_pair.original_id,prefix||'-old-receipt');
    PERFORM public.allocate_owner_event(org,'reversal',old_pair.reversal_id,prefix||'-old-reversal');
    PERFORM public.clear_finance_entry_flag(org,oldflag.id,NULL)
      FROM public.finance_entry_flags oldflag WHERE oldflag.organization_id=org AND oldflag.property_id=f.property_id
        AND oldflag.source_type='lease_deposit_event' AND oldflag.source_id=old_pair.original_id AND oldflag.status='open';
  END LOOP;
  PERFORM public.allocate_owner_event(org,'security_deposit_receipt',receipt.id,prefix||'-receipt');
  PERFORM public.confirm_deposit_rent_custody(org,kept.lease_deposit_id,receipt.liability_account_id,
    'ips',NULL,day_paid,1000,'Confirmed IPS receipt and application to full October rent.',prefix||'-custody');
  application:=public.apply_deposit_to_rent(org,kept.lease_deposit_id,rent_bill.id,day_paid,
    jsonb_build_array(jsonb_build_object('lineId',rent_line,'amount','1000.00')),
    'Security deposit used for October rent.',prefix||'-application');

  -- Settle just the fee against the converted rent, before recording the
  -- separate key deposit. No general owner cash sweep or owner payment.
  SELECT m.* INTO STRICT fee FROM public.management_fee_occurrences m
    WHERE m.organization_id=org AND m.tenant_invoice_id=rent_bill.id AND m.amount=100
      AND m.reversal_of_id IS NULL AND m.fee_date=rental_month AND m.settlement_status='owner_due'
      AND NOT EXISTS (SELECT 1 FROM public.management_fee_occurrences r WHERE r.reversal_of_id=m.id);
  SELECT l.id INTO STRICT fee_line FROM public.owner_invoice_lines l JOIN public.owner_invoices i ON i.id=l.invoice_id
    WHERE l.organization_id=org AND l.property_id=f.property_id AND l.source_type='management_fee'
      AND l.source_id=fee.id AND l.amount=100 AND i.owner_person_id=owner_id AND i.lifecycle='issued'
      AND app_private.owner_invoice_line_outstanding(org,l.id)=100;
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,allocation_date,amount,created_by)
    VALUES(org,f.property_id,fee_line,day_paid,100,actor) RETURNING id INTO fee_cash;
  PERFORM public.allocate_owner_event(org,'owner_invoice_payment',fee_cash,prefix||'-fee');
  UPDATE public.management_fee_occurrences SET settlement_status='held_cash'
    WHERE organization_id=org AND id=fee.id AND settlement_status='owner_due';
  IF NOT FOUND OR app_private.owner_invoice_line_outstanding(org,fee_line)<>0 THEN
    RAISE EXCEPTION 'Check fee settlement' USING ERRCODE='23514';
  END IF;

  -- A distinct, previously unrecorded key deposit with the same liability
  -- account. Use the verified retained-credit command for this source alone.
  INSERT INTO public.lease_deposits(organization_id,lease_id,deposit_type,amount,currency,status,notes,created_by,updated_by)
    VALUES(org,lease_id_,'key',100,'USD','pending','Key deposit retained for the owner.',actor,actor)
    RETURNING id INTO key_root;
  key_received:=public.record_lease_deposit_event_idempotent(org,key_root,receipt.liability_account_id,
    'received',day_paid,100,'Separate key deposit received with the security deposit.',prefix||'-key-in');
  key_kept:=public.record_lease_deposit_event_idempotent(org,key_root,receipt.liability_account_id,
    'retained',day_paid,100,'Key deposit kept as other income for the owner.',prefix||'-key-out');
  key_flag:=public.flag_finance_entry_not_clear(org,'lease_deposit_event',key_kept,false,
    'Verify the separate key deposit in the confirmed rent split.');
  key_credit:=app_private.apply_single_retained_credit(org,key_flag,
    app_private.preview_single_retained_credit(org,key_flag)->>'fingerprint',true);

  -- Hard postconditions. No extra charges paid, no duplicate rent or bank
  -- payment, no amount left in custody, and exactly one 100 fee deducted.
  SELECT sum(m.signed_amount) FILTER (WHERE m.component='security_deposit_custody'),
    sum(m.signed_amount) FILTER (WHERE m.component='ips_held_owner_cash'),
    sum(m.signed_amount) FILTER (WHERE m.component='owner_due_to_ips')
    INTO custody,net,due FROM public.owner_component_movements m
    WHERE m.organization_id=org AND m.property_id=f.property_id AND m.owner_person_id=owner_id;
  SELECT * INTO STRICT fee FROM public.management_fee_occurrences WHERE id=fee.id AND organization_id=org;
  IF custody IS DISTINCT FROM 0 OR net IS DISTINCT FROM 1000 OR due IS DISTINCT FROM 0
    OR app_private.deposit_rent_held(org,key_root) IS DISTINCT FROM 0
    OR app_private.deposit_rent_held(org,kept.lease_deposit_id) IS DISTINCT FROM 0
    OR (SELECT i.balance_due FROM public.tenant_invoice_balances i WHERE i.organization_id=org AND i.id=rent_bill.id) IS DISTINCT FROM 0
    OR EXISTS (SELECT 1 FROM public.tenant_invoice_payments t WHERE t.invoice_id=rent_bill.id)
    OR EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations a WHERE a.organization_id=org
         AND a.property_id=f.property_id AND a.id<>fee_cash)
    OR (SELECT sum(m.amount) FROM public.management_fee_occurrences m WHERE m.organization_id=org
        AND m.tenant_invoice_id=rent_bill.id) IS DISTINCT FROM 100
    OR (app_private.pilot_held_fee_plan(fee,0,rental_month)->'heldFeeCorrection'->>'ownerBalanceIncrease')::numeric
        IS DISTINCT FROM 100
  THEN RAISE EXCEPTION 'Owner split totals or fee reversal check failed' USING ERRCODE='23514'; END IF;

  PERFORM public.clear_finance_entry_flag(org,p_flag_id,NULL);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)
    VALUES(org,actor,'lease',lease_id_,'confirmed_deposit_rent_split',
      jsonb_build_object('flagId',p_flag_id,'retainedEventId',kept.id,'receiptId',receipt.id,
        'invoiceId',rent_bill.id,'applicationId',application,'feeId',fee.id,'feeDeduction',fee_cash,
        'keyReceipt',key_received,'keyRetention',key_kept,'keyOwnerCredit',key_credit,
        'rent',1000,'keyIncome',100,'fee',100,'netOwnerCash',net,'eventDate',day_paid));
  PERFORM app_private.complete_financial_idempotency(claim.request_id,org,actor,jsonb_build_object('credit',key_credit));
  RETURN key_credit;
END;
$$;
REVOKE ALL ON FUNCTION app_private.preview_retained_deposit_credit(uuid,uuid),
  app_private.apply_retained_deposit_to_owner(uuid,uuid,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_private.preview_retained_deposit_credit(uuid,uuid),
  app_private.apply_retained_deposit_to_owner(uuid,uuid,text,boolean) TO authenticated;

COMMIT;
