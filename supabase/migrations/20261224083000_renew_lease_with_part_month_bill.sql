BEGIN;

-- A lease that ends inside a month gets a part-month bill on the 1st. Renewing it
-- used to be refused because that bill already covers the days after the old end
-- date. The tenant now stays the whole month, so the renewal brings the bill up to
-- a full month at the old rent. This is the amount the same month gets when the
-- renewal is saved before the bill is made: a new rent starts the next full month.
CREATE FUNCTION app_private.complete_renewed_month_bill(
  p_organization_id uuid, p_lease_id uuid, p_first_uncovered date, p_renewal_end date, p_request_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_bill public.tenant_invoices%ROWTYPE;
  v_line public.tenant_invoice_lines%ROWTYPE;
  v_lease public.leases%ROWTYPE;
  v_rule public.lease_billing_terms%ROWTYPE;
  v_fee public.management_fee_occurrences%ROWTYPE;
  v_receipt uuid;
  v_preview jsonb;
  v_due_day integer;
  v_full_fee numeric(14,2);
  v_parking numeric;
  v_key text;
BEGIN
  SELECT * INTO STRICT v_lease FROM public.leases WHERE organization_id=p_organization_id AND id=p_lease_id;
  FOR v_bill IN
    SELECT i.* FROM public.tenant_invoices i
    WHERE i.organization_id=p_organization_id AND i.lease_id=p_lease_id AND i.lifecycle='issued'
      AND i.billing_period_end>=p_first_uncovered AND i.billing_period_start<=p_renewal_end
      AND EXISTS (SELECT 1 FROM public.tenant_invoice_lines l
        WHERE l.organization_id=i.organization_id AND l.invoice_id=i.id AND l.line_type='rent')
    ORDER BY i.billing_period_start,i.id FOR UPDATE
  LOOP
    -- A whole month billed after the old end date is not a part-month bill.
    IF v_bill.billing_period_start>=p_first_uncovered OR v_bill.generation_source IS DISTINCT FROM 'lease_rules_v1' THEN
      RAISE EXCEPTION 'renewal_billing_has_issued_rent' USING ERRCODE='55000';
    END IF;
    SELECT l.* INTO STRICT v_line FROM public.tenant_invoice_lines l
    WHERE l.organization_id=p_organization_id AND l.invoice_id=v_bill.id AND l.line_type='rent' AND l.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_lines r
        WHERE r.organization_id=l.organization_id AND r.reversal_of_id=l.id);
    -- Keep a bill that is already full, and an amount somebody corrected by hand.
    CONTINUE WHEN NOT v_bill.is_prorated OR v_line.correction_occurrence_id IS NOT NULL
      OR v_line.amount>=v_bill.base_rent_amount;
    IF p_renewal_end<v_bill.billing_period_end THEN
      RAISE EXCEPTION 'renewal_month_bill_needs_review' USING ERRCODE='55000',DETAIL='The renewal ends inside the billed month.';
    END IF;
    v_key := p_request_id::text||':'||v_bill.id::text;
    v_due_day := extract(day FROM v_bill.due_date)::integer;

    -- A payment is replayed on the new bill line only after it has its owner share.
    FOR v_receipt IN
      SELECT a.id FROM public.tenant_invoice_payment_allocations a
      JOIN public.tenant_invoice_payments p ON p.organization_id=a.organization_id AND p.id=a.payment_id
      JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
      WHERE a.organization_id=p_organization_id AND a.invoice_id=v_bill.id
        AND (l.id=v_line.id OR app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,l.reversal_of_id))
        AND a.reversal_of_allocation_id IS NULL AND p.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_payments r
          WHERE r.organization_id=p.organization_id AND r.reversal_of_id=p.id)
        AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
          WHERE s.organization_id=a.organization_id AND s.source_type='tenant_rent_receipt' AND s.source_line_id=a.id)
      ORDER BY p.received_date,a.id
    LOOP
      PERFORM public.allocate_owner_event(p_organization_id,'tenant_rent_receipt',v_receipt,'renewal-month-owner:'||v_receipt::text);
    END LOOP;

    v_preview := app_private.build_historical_rent_correction_preview(
      p_organization_id,v_bill.id,v_bill.base_rent_amount::numeric(14,2),v_due_day);
    IF NOT coalesce((v_preview->>'canApply')::boolean,false) THEN
      RAISE EXCEPTION 'renewal_month_bill_needs_review' USING ERRCODE='55000',DETAIL=(v_preview->'blockers')::text;
    END IF;
    PERFORM app_private.correct_effective_month_rent(p_organization_id,v_bill.id,v_bill.base_rent_amount::numeric(14,2),v_due_day,
      'Lease renewed, full month billed',v_preview->>'previewHash','renewal-month:'||v_key);

    -- The correction repeats a minimum fee as it was. A full month may earn more.
    SELECT b.* INTO STRICT v_rule FROM public.lease_billing_terms b
    WHERE b.organization_id=p_organization_id AND b.id=v_bill.billing_term_id;
    SELECT f.* INTO v_fee FROM public.management_fee_occurrences f
    WHERE f.organization_id=p_organization_id AND f.tenant_invoice_id=v_bill.id AND f.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.management_fee_occurrences r
        WHERE r.organization_id=f.organization_id AND r.reversal_of_id=f.id);
    v_full_fee := round(v_bill.base_rent_amount*v_rule.management_fee_value/100,2);
    IF v_fee.id IS NOT NULL AND v_fee.fee_mode='flat' AND v_rule.management_fee_mode='percentage' AND v_full_fee>v_fee.amount THEN
      v_preview := app_private.build_historical_rent_correction_preview(
        p_organization_id,v_bill.id,v_bill.base_rent_amount::numeric(14,2),v_due_day,v_full_fee);
      IF NOT coalesce((v_preview->>'canApply')::boolean,false) THEN
        RAISE EXCEPTION 'renewal_month_bill_needs_review' USING ERRCODE='55000',DETAIL=(v_preview->'blockers')::text;
      END IF;
      PERFORM public.correct_historical_rent(p_organization_id,v_bill.id,v_bill.base_rent_amount::numeric(14,2),v_due_day,
        'Lease renewed, full month fee',v_preview->>'previewHash','renewal-month-fee:'||v_key,v_full_fee);
    END IF;

    -- Monthly parking was cut down with the rent. Bill the rest of it.
    SELECT v_lease.monthly_parking_amount-sum(l.amount) INTO v_parking FROM public.tenant_invoice_lines l
    JOIN public.finance_categories c ON c.organization_id=l.organization_id AND c.id=l.finance_category_id
    WHERE l.organization_id=p_organization_id AND l.invoice_id=v_bill.id AND l.reversal_of_id IS NULL
      AND c.namespace='tenant_billing' AND c.code='parking'
      AND NOT EXISTS (SELECT 1 FROM public.tenant_invoice_lines r
        WHERE r.organization_id=l.organization_id AND r.reversal_of_id=l.id);
    PERFORM app_private.add_lease_parking_to_rent_bill(v_bill.id,v_parking,(SELECT auth.uid()));
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION app_private.complete_renewed_month_bill(uuid,uuid,date,date,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
  d text;
  a text;
BEGIN
  d := replace(pg_get_functiondef('public.carry_forward_lease_renewal_billing(uuid,uuid,uuid,uuid,text)'::regprocedure),chr(13),'');
  a := $anchor$  IF EXISTS (SELECT 1 FROM public.tenant_invoices WHERE organization_id=p_organization_id AND lease_id=p_lease_id
    AND lifecycle='issued' AND billing_period_end>=v_start AND billing_period_start<=v_term.end_date) THEN
    RAISE EXCEPTION 'renewal_billing_has_issued_rent' USING ERRCODE='55000';
  END IF;
$anchor$;
  IF strpos(d,a)=0 THEN RAISE EXCEPTION 'renewal_issued_rent_predecessor_changed'; END IF;
  d := replace(d,a,'');
  a := $anchor$  INSERT INTO public.activity_logs($anchor$;
  IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'renewal_activity_predecessor_changed'; END IF;
  EXECUTE replace(d,a,$body$  PERFORM app_private.complete_renewed_month_bill(p_organization_id,p_lease_id,v_start,v_term.end_date,v_claim.request_id);
$body$||a);

  -- Contracts often restart on the old end date. That day is already on the
  -- issued bill at the old rent, so the new term starts the day after it.
  d := replace(pg_get_functiondef('public.renew_lease_with_billing(uuid,uuid,date,date,numeric,public.currency_code,integer,text,uuid,uuid,text)'::regprocedure),chr(13),'');
  a := $anchor$  v_term_id := public.schedule_authoritative_lease_term(p_organization_id,p_lease_id,p_start_date,p_end_date,$anchor$;
  IF strpos(d,a)=0 THEN RAISE EXCEPTION 'renewal_start_predecessor_changed'; END IF;
  EXECUTE replace(d,a,$body$  v_term_id := public.schedule_authoritative_lease_term(p_organization_id,p_lease_id,
    CASE WHEN p_start_date=v_previous.end_date AND EXISTS (SELECT 1 FROM public.tenant_invoices i
      WHERE i.organization_id=p_organization_id AND i.lease_id=p_lease_id AND i.lifecycle='issued'
        AND p_start_date BETWEEN i.billing_period_start AND i.billing_period_end)
      THEN p_start_date+1 ELSE p_start_date END,p_end_date,$body$);
END;
$patch$;

COMMIT;
