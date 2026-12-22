BEGIN;
SET LOCAL search_path=public,extensions;

-- Keep the ordinary "no active settlement" rule. Only a separate, explicit
-- Pilot admin request can correct an unpaid duplicate parking line. The
-- original receipt and its reversal must both point to that exact line.
DO $patch$
DECLARE
  def text := replace(pg_get_functiondef(
    'public.correct_tenant_invoice(uuid,uuid,text,uuid,text,text)'::regprocedure),chr(13),'');
  old text;
BEGIN
  IF encode(sha256(convert_to(def,'UTF8')),'hex') <> '5ff9822f8cad39e90c1e31c3d196f36bf4b37f2ba7cf9fb2107f771b907bcbde' THEN
    RAISE EXCEPTION 'Unexpected invoice correction predecessor';
  END IF;

  def := replace(def,'  v_reason text :=',$sql$  v_duplicate boolean := v_action = 'duplicate_parking';
  v_day date;
  v_reason text :=$sql$);
  def := replace(def,'  IF v_action NOT IN',$sql$  IF v_duplicate THEN
    IF app_private.pilot_rent_posting_admin(p_organization_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'tenant_invoice_correction_forbidden' USING ERRCODE='42501';
    END IF;
    PERFORM app_private.assert_financial_write_allowed(p_organization_id,v_invoice.billing_period_start);
    v_action := 'line_correction';
  END IF;

  IF v_action NOT IN$sql$);
  -- A normal correction request must not replay the privileged operation.
  def := replace(def,$old$    'action', v_action,
    'target_invoice_line_id'$old$,$sql$    'action', CASE WHEN v_duplicate THEN 'duplicate_parking' ELSE v_action END,
    'target_invoice_line_id'$sql$);

  old := $old$  IF EXISTS (
    SELECT 1
    FROM public.tenant_invoice_payments AS payment$old$;
  IF cardinality(string_to_array(def,old)) <> 2 THEN RAISE EXCEPTION 'Settlement guard not found'; END IF;
  def := replace(def,old,$sql$  IF v_duplicate THEN
    -- The parent invoice is already locked. Serialize with the financial
    -- close for both the rental month and the actual date of recognition.
    FOR v_day IN SELECT DISTINCT d FROM unnest(ARRAY[
      v_invoice.billing_period_start, v_invoice.issue_date, v_min_recognized_on
    ]) d ORDER BY d LOOP
      PERFORM app_private.assert_financial_write_allowed(p_organization_id,v_day);
      PERFORM app_private.lock_open_property_financial_month(
        p_organization_id,v_invoice.property_id,v_invoice.currency,v_day);
      IF EXISTS (SELECT FROM public.owner_close_series s WHERE s.organization_id=p_organization_id
        AND s.property_id=v_invoice.property_id AND s.currency=v_invoice.currency
        AND s.month_start=date_trunc('month',v_day)::date AND s.current_closed_revision_id IS NOT NULL
        AND s.state IN ('closed','stale')) THEN
        RAISE EXCEPTION 'owner_close_period_closed' USING ERRCODE='55000';
      END IF;
    END LOOP;

    PERFORM 1 FROM public.tenant_invoice_lines l
    JOIN public.finance_income_items f ON f.organization_id=l.organization_id AND f.id=l.income_item_id
    WHERE l.organization_id=p_organization_id AND l.invoice_id=p_invoice_id
    ORDER BY l.id FOR UPDATE OF l,f;

    IF NOT EXISTS (
      SELECT FROM public.tenant_invoice_balances b
      WHERE b.id=p_invoice_id AND b.organization_id=p_organization_id AND b.currency='USD'
        AND b.collection_route='through_ips' AND b.balance_due=25 AND b.payment_status='partly_paid'
        AND b.total_amount=v_invoice.total_amount AND b.paid_through_ips=b.total_amount-25
        AND b.collected_by_owner=0 AND b.deposit_settled_amount=0
    ) OR EXISTS (SELECT FROM public.tenant_commercial_document_artifacts a
      WHERE a.organization_id=p_organization_id AND a.source_id=p_invoice_id)
    OR EXISTS (SELECT FROM public.owner_collection_confirmations c WHERE c.invoice_id=p_invoice_id)
    OR EXISTS (SELECT FROM public.deposit_rent_allocations a WHERE a.invoice_line_id=ANY(
      SELECT id FROM public.tenant_invoice_lines WHERE invoice_id=p_invoice_id))
    OR EXISTS (SELECT FROM public.tenant_invoice_lines l WHERE l.invoice_id=p_invoice_id AND (
      l.correction_occurrence_id IS NOT NULL OR l.reversal_of_id IS NOT NULL OR
      EXISTS (SELECT FROM public.ips_expense_responsibilities r WHERE r.tenant_invoice_line_id=l.id) OR
      EXISTS (SELECT FROM public.expense_customer_adjustments a WHERE a.tenant_income_item_id=l.income_item_id)))
    OR (SELECT count(*) FROM public.tenant_invoice_lines l WHERE l.invoice_id=p_invoice_id)<>3
    OR NOT EXISTS (
      SELECT FROM public.tenant_invoice_lines l
      JOIN public.finance_income_items f ON f.organization_id=l.organization_id AND f.id=l.income_item_id
      JOIN public.tenant_invoice_line_balances b ON b.id=l.id
      LEFT JOIN public.finance_categories c ON c.organization_id=l.organization_id AND c.id=l.finance_category_id
      WHERE l.invoice_id=p_invoice_id AND l.organization_id=p_organization_id
        AND l.unit_id=v_invoice.unit_id AND l.property_id=v_invoice.property_id AND l.currency='USD'
        AND f.lease_id=v_invoice.lease_id AND f.property_id=l.property_id AND f.unit_id=l.unit_id
        AND f.currency=l.currency AND f.archived_at IS NULL AND f.amount_due=l.amount
        AND (l.line_type='rent' OR (l.line_type='other' AND c.namespace='tenant_billing' AND c.code='parking'
          AND l.customer_label='Parking' AND l.amount=25 AND l.internal_cost_amount IS NULL
          AND l.internal_markup_amount=0 AND f.income_type='other' AND f.ledger_entry_id IS NULL))
      HAVING count(*)=3 AND count(*) FILTER (WHERE l.line_type='rent' AND l.amount>0)=1
        AND sum(l.amount)=v_invoice.total_amount
        AND count(*) FILTER (WHERE l.id=p_target_invoice_line_id AND l.line_type='other'
          AND f.status='open' AND f.amount_received=0 AND b.balance_due=25)=1
        AND count(*) FILTER (WHERE l.id<>p_target_invoice_line_id AND f.status='received'
          AND f.amount_received=l.amount AND b.balance_due=0)=2
        AND max(l.sort_order) FILTER (WHERE l.id=p_target_invoice_line_id)>
            max(l.sort_order) FILTER (WHERE l.line_type='other' AND l.id<>p_target_invoice_line_id)
    ) THEN
      RAISE EXCEPTION 'duplicate_parking_not_eligible' USING ERRCODE='23514';
    END IF;

    IF (SELECT count(*) FROM public.tenant_invoice_payment_allocations a
      WHERE a.invoice_line_id=p_target_invoice_line_id)<>2 OR NOT EXISTS (
      SELECT FROM public.tenant_invoice_lines l
      JOIN public.tenant_invoice_payment_allocations a ON a.invoice_line_id=l.id AND a.income_item_id=l.income_item_id
      JOIN public.tenant_invoice_payment_allocations r ON r.reversal_of_allocation_id=a.id
        AND r.invoice_line_id=l.id AND r.income_item_id=l.income_item_id
      JOIN public.tenant_invoice_payments p ON p.id=a.payment_id AND p.invoice_id=l.invoice_id
      JOIN public.tenant_invoice_payments rev ON rev.id=r.payment_id AND rev.invoice_id=l.invoice_id
        AND rev.reversal_of_id=p.id
      JOIN public.finance_receipt_allocations cash ON cash.income_item_id=l.income_item_id
        AND cash.receipt_id=a.finance_receipt_id AND cash.signed_amount=l.amount
      JOIN public.finance_receipt_allocations undo ON undo.reversal_of_allocation_id=cash.id
        AND undo.income_item_id=l.income_item_id AND undo.signed_amount=-l.amount
      WHERE l.id=p_target_invoice_line_id AND l.invoice_id=p_invoice_id
        AND p.reversal_of_id IS NULL AND p.amount=l.amount AND rev.amount=l.amount
        AND a.signed_amount=l.amount AND r.signed_amount=-l.amount
        AND rev.reversal_reason='Entered twice'
        AND EXISTS (
          SELECT FROM public.tenant_invoice_lines paid
          JOIN public.tenant_invoice_payment_allocations applied ON applied.invoice_line_id=paid.id
          JOIN public.tenant_invoice_payments kept ON kept.id=applied.payment_id AND kept.invoice_id=l.invoice_id
          WHERE paid.invoice_id=l.invoice_id AND paid.id<>l.id AND paid.finance_category_id=l.finance_category_id
            AND applied.signed_amount=l.amount AND kept.received_date=p.received_date AND kept.amount=l.amount
            AND kept.reversal_of_id IS NULL
            AND NOT EXISTS (SELECT FROM public.tenant_invoice_payments x WHERE x.reversal_of_id=kept.id)
        )
        AND (SELECT count(*) FROM public.finance_receipt_allocations x WHERE x.income_item_id=l.income_item_id)=2
    ) THEN
      RAISE EXCEPTION 'duplicate_parking_proof_missing' USING ERRCODE='23514';
    END IF;
  ELSIF EXISTS (
    SELECT 1
    FROM public.tenant_invoice_payments AS payment$sql$);

  old := '  GET DIAGNOSTICS v_line_reversal_count = ROW_COUNT;';
  def := replace(def,old,old || $sql$

  IF v_duplicate THEN
    PERFORM app_private.set_tenant_invoice_settlement_context(true);
    PERFORM app_private.set_finance_settlement_context(true);
    UPDATE public.finance_income_items f SET status='void',updated_by=v_actor_id
    FROM public.tenant_invoice_lines l
    WHERE l.id=p_target_invoice_line_id AND f.organization_id=p_organization_id
      AND f.id=l.income_item_id AND f.amount_received=0 AND f.status='open';
    IF NOT FOUND OR v_line_reversal_count<>1 OR v_fee.id IS NOT NULL OR NOT EXISTS (
      SELECT FROM public.tenant_invoice_balances b WHERE b.id=p_invoice_id AND b.payment_status='paid'
        AND b.balance_due=0 AND b.total_amount=v_invoice.total_amount-25 AND b.total_amount=b.paid_through_ips
    ) THEN
      RAISE EXCEPTION 'duplicate_parking_correction_failed' USING ERRCODE='23514';
    END IF;
    PERFORM app_private.set_finance_settlement_context(false);
    PERFORM app_private.set_tenant_invoice_settlement_context(false);
  END IF;$sql$);
  EXECUTE def;
END;
$patch$;

-- Preserve both signed lines in history. A fully reversed, void obligation
-- cannot still offer an amount to collect on the original line.
DO $view$
DECLARE
  def text := replace(pg_get_viewdef('public.tenant_invoice_line_balances'::regclass),chr(13),'');
  old text := '(GREATEST((legacy.balance_due - COALESCE(dep.amount, (0)::numeric)), (0)::numeric))::numeric(14,2)';
BEGIN
  IF encode(sha256(convert_to(def,'UTF8')),'hex') <> 'aab0e5994652d2203d9562216ce808b35bf6e03c6a7977e547d8b69ed2ab3555'
    OR cardinality(string_to_array(def,old))<>2 THEN
    RAISE EXCEPTION 'Unexpected invoice line balance predecessor';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.tenant_invoice_line_balances WITH (security_invoker=true) AS ' ||
    replace(def,old,$sql$(CASE WHEN legacy.line_type='other' AND legacy.customer_label='Parking' AND EXISTS (
      SELECT FROM public.tenant_invoice_lines reversal
      WHERE reversal.organization_id=legacy.organization_id AND reversal.invoice_id=legacy.invoice_id
        AND reversal.reversal_of_id=legacy.id AND reversal.correction_occurrence_id IS NOT NULL
        AND reversal.amount=-legacy.amount
    ) THEN 0 ELSE $sql$ || old || ' END)::numeric(14,2)');
END;
$view$;

COMMIT;
