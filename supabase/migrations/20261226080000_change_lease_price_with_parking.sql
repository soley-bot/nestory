BEGIN;

-- Staff agree one monthly price with a tenant, often with parking inside it, and
-- sometimes tell Nestory after the month's bill was made and paid. This command
-- changes the rent and the parking together from a chosen month: the bills already
-- made, the lease from that month on, the parking on new bills, and optionally the
-- renewal that is already saved. Everything is saved, or nothing is.

-- Rent can only go down to the rent already paid. When the same payment also covers
-- the parking inside the new price, move that part of it from rent to parking first.
-- The payment keeps its day, amount, account and reference.
CREATE FUNCTION app_private.move_paid_rent_to_parking(
  p_organization_id uuid, p_invoice_id uuid, p_rent numeric, p_key text
) RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE
  bill public.tenant_invoices%ROWTYPE;
  pay record;
  line record;
  flag public.finance_entry_flags%ROWTYPE;
  excess numeric;
  moved numeric;
  part numeric;
  split jsonb;
  account_id uuid;
  replacement uuid;
  uses jsonb;
  day date;
  owner_id uuid;
BEGIN
  SELECT i.* INTO STRICT bill FROM public.tenant_invoices i
    WHERE i.organization_id=p_organization_id AND i.id=p_invoice_id;

  SELECT coalesce(sum(x.paid),0)-p_rent INTO excess FROM (
    SELECT a.signed_amount AS paid FROM public.tenant_invoice_payment_allocations a
      JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
      WHERE a.organization_id=p_organization_id AND a.invoice_id=p_invoice_id AND l.line_type='rent'
    UNION ALL
    SELECT a.signed_amount FROM public.owner_collection_confirmation_allocations a
      JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
      WHERE a.organization_id=p_organization_id AND a.invoice_id=p_invoice_id AND l.line_type='rent') x;
  IF excess<=0 THEN RETURN; END IF;

  IF bill.collection_route<>'through_ips' OR excess>(
    SELECT coalesce(sum(app_private.tenant_invoice_line_outstanding(l.organization_id,l.id)),0)
    FROM public.tenant_invoice_lines l WHERE l.organization_id=p_organization_id AND l.invoice_id=p_invoice_id
      AND app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,l.reversal_of_id)) THEN
    RAISE EXCEPTION 'lease_price_below_money_received' USING ERRCODE='23514',
      DETAIL=to_char(bill.billing_period_start,'FMMonth YYYY');
  END IF;
  PERFORM app_private.assert_property_permission(p_organization_id,bill.property_id,'finance.correct_records');
  PERFORM app_private.assert_property_permission(p_organization_id,bill.property_id,'finance.record_payments');

  -- Same lock order as change_rent_payment: months by date, owners, owner cash, bill.
  FOR day IN SELECT DISTINCT date_trunc('month',d)::date FROM (
      SELECT p.received_date d FROM public.tenant_invoice_payments p
        WHERE p.organization_id=p_organization_id AND p.invoice_id=p_invoice_id
      UNION SELECT app_private.rent_payment_use_days(p_organization_id,p.id) FROM public.tenant_invoice_payments p
        WHERE p.organization_id=p_organization_id AND p.invoice_id=p_invoice_id) days ORDER BY 1 LOOP
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,bill.property_id,bill.currency,day);
    IF EXISTS (SELECT FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
        AND s.property_id=bill.property_id AND s.currency=bill.currency AND s.month_start>=day
        AND s.current_closed_revision_id IS NOT NULL AND s.state IN ('closed','stale')) THEN
      RAISE EXCEPTION 'tenant_rent_date_owner_period_closed' USING ERRCODE='23514';
    END IF;
  END LOOP;
  FOR owner_id IN SELECT person_id FROM public.property_owners
      WHERE organization_id=p_organization_id AND property_id=bill.property_id
    UNION SELECT owner_person_id FROM public.owner_component_movements
      WHERE organization_id=p_organization_id AND property_id=bill.property_id ORDER BY 1 LOOP
    PERFORM app_private.lock_owner_balance_lifecycle(p_organization_id,bill.property_id,owner_id,bill.currency);
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||bill.property_id::text||':owner-cash',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','tenant_invoice_payment_v1',p_organization_id,p_invoice_id),0));
  PERFORM app_private.assign_waiting_owner_money(p_organization_id,bill.property_id,bill.currency);

  FOR pay IN SELECT p.* FROM public.tenant_invoice_payments p
    WHERE p.organization_id=p_organization_id AND p.invoice_id=p_invoice_id AND p.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments r
        WHERE r.organization_id=p_organization_id AND r.reversal_of_id=p.id)
      AND EXISTS (SELECT FROM app_private.rent_payment_lines(p_organization_id,'through_ips',p.id) a
        JOIN public.tenant_invoice_lines l ON l.organization_id=p_organization_id AND l.id=a.line_id
        WHERE l.line_type='rent')
    ORDER BY p.received_date DESC,p.created_at DESC,p.id FOR UPDATE OF p
  LOOP
    EXIT WHEN excess<=0;
    SELECT least(excess,sum(a.line_amount)) INTO moved
      FROM app_private.rent_payment_lines(p_organization_id,'through_ips',pay.id) a
      JOIN public.tenant_invoice_lines l ON l.organization_id=p_organization_id AND l.id=a.line_id AND l.line_type='rent';
    excess:=excess-moved;

    -- The new split, by line: less rent, the same amount more parking.
    SELECT jsonb_object_agg(a.line_id,a.line_amount) INTO split
      FROM app_private.rent_payment_lines(p_organization_id,'through_ips',pay.id) a;
    part:=moved;
    FOR line IN SELECT a.line_id,a.line_amount FROM app_private.rent_payment_lines(p_organization_id,'through_ips',pay.id) a
      JOIN public.tenant_invoice_lines l ON l.organization_id=p_organization_id AND l.id=a.line_id AND l.line_type='rent'
      ORDER BY a.position_no DESC LOOP
      EXIT WHEN part<=0;
      split:=split||jsonb_build_object(line.line_id,line.line_amount-least(part,line.line_amount));
      part:=part-least(part,line.line_amount);
    END LOOP;
    part:=moved;
    FOR line IN SELECT l.id,app_private.tenant_invoice_line_outstanding(l.organization_id,l.id) AS due
      FROM public.tenant_invoice_lines l WHERE l.organization_id=p_organization_id AND l.invoice_id=p_invoice_id
        AND app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,l.reversal_of_id)
      ORDER BY l.sort_order,l.id LOOP
      EXIT WHEN part<=0;
      CONTINUE WHEN line.due<=0;
      split:=split||jsonb_build_object(line.id,coalesce((split->>line.id::text)::numeric,0)+least(part,line.due));
      part:=part-least(part,line.due);
    END LOOP;

    account_id:=app_private.historical_rent_payment_account(p_organization_id,pay.id);
    IF account_id IS NULL THEN RAISE EXCEPTION 'tenant_rent_date_account_review' USING ERRCODE='23514'; END IF;
    SELECT f.* INTO flag FROM public.finance_entry_flags f WHERE f.organization_id=p_organization_id
      AND f.source_type='tenant_invoice_payment' AND f.source_id=pay.id AND f.status='open' FOR UPDATE;

    -- A removal needs the first share it removes.
    FOR line IN SELECT a.allocation_id FROM app_private.rent_payment_lines(p_organization_id,'through_ips',pay.id) a
      WHERE a.is_rent AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.allocation_id) ORDER BY a.position_no LOOP
      PERFORM public.allocate_owner_event(p_organization_id,'tenant_rent_receipt',line.allocation_id,
        p_key||':old:'||line.allocation_id);
    END LOOP;
    uses:=app_private.release_owner_money_uses(p_organization_id,bill.property_id,ARRAY(
      SELECT m.id FROM public.tenant_invoice_payment_allocations a
      JOIN public.owner_event_allocation_sets s ON s.organization_id=a.organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id
      JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE a.organization_id=p_organization_id AND a.payment_id=pay.id));
    PERFORM public.reverse_tenant_invoice_payment(p_organization_id,pay.id,pay.received_date,
      'Part of this payment is for parking',p_key||':undo:'||pay.id);
    replacement:=public.record_tenant_invoice_payment_with_account(p_organization_id,p_invoice_id,pay.amount,
      pay.received_date,account_id,pay.reference,
      (SELECT jsonb_agg(jsonb_build_object('lineId',s.key,'amount',s.value::numeric)) FROM jsonb_each_text(split) s
        WHERE s.value::numeric>0),p_key||':again:'||pay.id);
    FOR line IN SELECT a.allocation_id FROM app_private.rent_payment_lines(p_organization_id,'through_ips',replacement) a
      WHERE a.is_rent AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
        AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.allocation_id) ORDER BY a.position_no LOOP
      PERFORM public.allocate_owner_event(p_organization_id,'tenant_rent_receipt',line.allocation_id,
        p_key||':new:'||line.allocation_id);
    END LOOP;
    PERFORM app_private.restore_owner_money_uses(p_organization_id,bill.property_id,bill.currency,
      pay.received_date,uses,'tenant_invoice_payment',pay.id);
    IF flag.id IS NOT NULL THEN
      PERFORM public.flag_finance_entry_not_clear(p_organization_id,'tenant_invoice_payment',replacement,flag.day_unknown,flag.note);
      UPDATE public.finance_entry_flags SET status='cleared',cleared_at=now(),cleared_by=auth.uid()
        WHERE organization_id=p_organization_id AND id=flag.id AND status='open';
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION app_private.move_paid_rent_to_parking(uuid,uuid,numeric,text) FROM PUBLIC,anon,authenticated;

-- A payment that already funded a payout can only be replaced by a command that
-- gives the payout its money back.
CREATE OR REPLACE FUNCTION app_private.pending_rent_date_reversal(p_org uuid, p_payment uuid, p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT FROM app_private.financial_idempotency_requests r
    JOIN public.tenant_invoice_payments p ON p.organization_id=r.organization_id AND p.id=p_payment
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation='change_tenant_rent_receipt_date' AND r.actor_id=auth.uid() AND r.status='pending'
      AND p_key='rent-date-'||r.id::text||':reverse:'||split_part(p_key,':',3)
      AND r.payload_hash=app_private.canonical_financial_payload_hash(jsonb_build_object(
        'invoiceId',p.invoice_id,'paymentId',p.id,'originalDate',p.received_date,
        'correctedDate',split_part(p_key,':',3)))
  ) OR EXISTS (
    -- The correction has its own request open in this transaction. It gives
    -- every payout its money back before it finishes.
    SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation IN ('correct_rent_payment','reverse_rent_payment') AND r.actor_id=auth.uid()
      AND r.status='pending' AND p_key='payment-fix-'||r.id::text||':reverse'
  ) OR EXISTS (
    -- So does the monthly price change, when it moves paid rent to parking.
    SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation='change_lease_price' AND r.actor_id=auth.uid()
      AND r.status='pending' AND p_key='lease-price:'||r.id::text||':undo:'||p_payment::text
  ) OR (p_key='historical-rent-reverse-'||replace(p_payment::text,'-','') AND EXISTS (
    SELECT FROM app_private.financial_idempotency_requests r
    WHERE r.organization_id=p_org AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND r.operation='correct_historical_rent' AND r.actor_id=auth.uid() AND r.status='pending'
  ));
$$;

CREATE FUNCTION public.change_lease_price(
  p_organization_id uuid, p_lease_id uuid, p_from_month date, p_rent numeric, p_parking numeric,
  p_change_renewal boolean, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  actor uuid;
  parking numeric := coalesce(p_parking,0);
  lease public.leases%ROWTYPE;
  term public.lease_terms%ROWTYPE;
  renewal public.lease_terms%ROWTYPE;
  bill record;
  parking_line record;
  claim record;
  key text;
  now_parking numeric;
  now_rent numeric;
  full_month boolean;
  first_day date;
  changed integer := 0;
  result jsonb;
BEGIN
  actor:=app_private.assert_lease_permission(p_organization_id,p_lease_id,
    'leases.change_terms'::public.organization_permission_key);
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_from_month IS NULL OR NOT isfinite(p_from_month) OR extract(day FROM p_from_month)<>1
    OR p_rent IS NULL OR p_rent NOT BETWEEN 0.01 AND 999999.99 OR round(p_rent,2)<>p_rent
    OR parking NOT BETWEEN 0 AND 999999.99 OR round(parking,2)<>parking
    OR length(btrim(coalesce(p_idempotency_key,''))) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'lease_price_invalid' USING ERRCODE='22023';
  END IF;
  -- The same lock as Change rent and the rent corrections.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'lease_rent_correction:'||p_organization_id::text||':'||p_lease_id::text,0));
  SELECT * INTO claim FROM app_private.claim_financial_idempotency(p_organization_id,'change_lease_price',
    p_idempotency_key,actor,jsonb_build_object('leaseId',p_lease_id,'fromMonth',p_from_month,'rent',p_rent,
      'parking',parking,'changeRenewal',coalesce(p_change_renewal,false)));
  IF claim.is_replay THEN RETURN claim.result_ids; END IF;
  key:='lease-price:'||claim.request_id::text;

  SELECT l.* INTO lease FROM public.leases l WHERE l.organization_id=p_organization_id AND l.id=p_lease_id;
  IF lease.archived_at IS NOT NULL OR lease.status NOT IN ('active','notice_given') THEN
    RAISE EXCEPTION 'lease_monthly_extras_active_lease_required' USING ERRCODE='55000';
  END IF;
  SELECT t.* INTO term FROM public.lease_terms t WHERE t.organization_id=p_organization_id AND t.lease_id=p_lease_id
    AND t.authority_kind='authoritative' AND t.status='active' AND t.archived_at IS NULL;
  -- An earlier price of this lease can be corrected too: staff may first save the wrong month.
  SELECT min(t.start_date) INTO first_day FROM public.lease_terms t WHERE t.organization_id=p_organization_id
    AND t.lease_id=p_lease_id AND t.authority_kind='authoritative' AND t.status IN ('active','expired') AND t.archived_at IS NULL;
  IF term.id IS NULL OR p_from_month NOT BETWEEN first_day AND term.end_date THEN RAISE EXCEPTION 'lease_price_month_outside_term' USING ERRCODE='22023'; END IF;
  -- The parking starts on the next new bill, so a later month would get it too early.
  IF p_from_month>date_trunc('month',app_private.rent_business_date(p_organization_id))+interval '1 month' THEN
    RAISE EXCEPTION 'lease_price_month_too_late' USING ERRCODE='22023';
  END IF;
  IF term.payment_frequency<>'monthly' THEN
    RAISE EXCEPTION 'issued_rent_change_requires_month_start' USING ERRCODE='22023';
  END IF;

  -- New bills use this parking, also a bill that the new rent below makes at once.
  PERFORM public.set_lease_monthly_extras(p_organization_id,p_lease_id,parking,lease.minimum_management_fee);

  FOR bill IN SELECT i.* FROM public.tenant_invoices i WHERE i.organization_id=p_organization_id AND i.lease_id=p_lease_id
    AND i.lifecycle='issued' AND i.generation_source='lease_rules_v1'
    AND i.billing_period_start>=p_from_month AND i.billing_period_start<=term.end_date
    ORDER BY i.billing_period_start,i.id
  LOOP
    PERFORM app_private.lock_open_property_financial_month(p_organization_id,bill.property_id,bill.currency,bill.billing_period_start);
    SELECT coalesce(sum(l.amount),0) INTO now_parking FROM public.tenant_invoice_lines l
      WHERE l.organization_id=p_organization_id AND l.invoice_id=bill.id
        AND app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,l.reversal_of_id);
    SELECT coalesce(sum(l.amount),0) INTO now_rent FROM public.tenant_invoice_lines l
      WHERE l.organization_id=p_organization_id AND l.invoice_id=bill.id AND l.line_type='rent';
    full_month:=bill.billing_period_start>=first_day
      AND (bill.billing_period_start+interval '1 month'-interval '1 day')::date<=term.end_date;
    IF now_parking>parking THEN
      IF EXISTS (SELECT FROM public.tenant_invoice_balances b WHERE b.organization_id=p_organization_id AND b.id=bill.id
        AND b.balance_due<b.total_amount) THEN
        RAISE EXCEPTION 'lease_price_parking_already_billed' USING ERRCODE='23514',
          DETAIL=to_char(bill.billing_period_start,'FMMonth YYYY');
      END IF;
      FOR parking_line IN SELECT l.id FROM public.tenant_invoice_lines l WHERE l.organization_id=p_organization_id
        AND l.invoice_id=bill.id AND l.reversal_of_id IS NULL
        AND app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,NULL)
        AND NOT EXISTS (SELECT FROM public.tenant_invoice_lines r WHERE r.organization_id=p_organization_id AND r.reversal_of_id=l.id)
        ORDER BY l.sort_order,l.id LOOP
        PERFORM public.correct_tenant_invoice(p_organization_id,bill.id,'line_correction',parking_line.id,
          'The monthly price changed',key||':'||parking_line.id);
      END LOOP;
      now_parking:=0;
      changed:=changed+1;
    ELSIF now_parking<parking THEN
      changed:=changed+1;
    ELSIF now_rent<>p_rent AND (full_month OR (term.rent_amount<>p_rent AND bill.billing_period_start>=term.start_date)) THEN
      changed:=changed+1;
    END IF;
    PERFORM app_private.add_lease_parking_to_rent_bill(bill.id,parking-now_parking,actor);
    PERFORM app_private.move_paid_rent_to_parking(p_organization_id,bill.id,p_rent,key);
    -- The new term below corrects the bills of the current term. Correct a bill here when
    -- it belongs to an earlier price, or when the lease already has the new rent.
    IF now_rent<>p_rent AND full_month AND (term.rent_amount=p_rent OR bill.billing_period_start<term.start_date) THEN
      PERFORM public.correct_historical_rent(p_organization_id,bill.id,p_rent,term.rent_due_day,'The monthly price changed',
        public.preview_historical_rent_correction(p_organization_id,bill.id,p_rent,term.rent_due_day)->>'previewHash',
        key||':bill:'||bill.id::text);
    END IF;
  END LOOP;

  IF term.rent_amount<>p_rent THEN
    PERFORM public.schedule_authoritative_lease_term(p_organization_id,p_lease_id,greatest(p_from_month,term.start_date),term.end_date,p_rent,
      term.rent_currency,term.rent_due_day,term.payment_frequency,term.id,key||':term');
  END IF;

  IF p_change_renewal THEN
    FOR renewal IN SELECT t.* FROM public.lease_terms t WHERE t.organization_id=p_organization_id AND t.lease_id=p_lease_id
      AND t.authority_kind='authoritative' AND t.status='upcoming' AND t.archived_at IS NULL
      AND t.start_date>term.end_date AND t.rent_amount<>p_rent ORDER BY t.start_date
    LOOP
      PERFORM public.schedule_authoritative_lease_term(p_organization_id,p_lease_id,renewal.start_date,renewal.end_date,p_rent,
        renewal.rent_currency,renewal.rent_due_day,renewal.payment_frequency,renewal.id,key||':renewal:'||renewal.id);
    END LOOP;
  END IF;

  result:=jsonb_build_object('leaseId',p_lease_id,'billsChanged',changed);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,previous_values,new_values)
  VALUES(p_organization_id,actor,'lease',p_lease_id,'lease_price_changed',
    jsonb_build_object('rent',term.rent_amount,'parking',lease.monthly_parking_amount),
    jsonb_build_object('fromMonth',p_from_month,'rent',p_rent,'parking',parking,'billsChanged',changed));
  PERFORM app_private.complete_financial_idempotency(claim.request_id,p_organization_id,actor,result);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.change_lease_price(uuid,uuid,date,numeric,numeric,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.change_lease_price(uuid,uuid,date,numeric,numeric,boolean,text) TO authenticated,service_role;

COMMIT;
