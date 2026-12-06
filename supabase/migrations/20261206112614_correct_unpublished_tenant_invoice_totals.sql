-- Forward-only publication projection; no issued invoice or saved artifact is changed.
CREATE OR REPLACE FUNCTION public.get_tenant_commercial_document_publication_source(
  p_organization_id uuid,p_source_kind text,p_source_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ DECLARE v_property_id uuid;v_result jsonb;v_money record;v_total numeric;v_adjustments jsonb; BEGIN
  IF pg_catalog.lower(pg_catalog.btrim(p_source_kind)) NOT IN ('invoice','receipt') THEN
    IF (SELECT auth.uid()) IS NULL
      OR NOT app_private.has_org_permission(p_organization_id,'finance.view') THEN
      RAISE EXCEPTION 'tenant_commercial_document_source_forbidden' USING ERRCODE='42501';
    END IF;
    RAISE EXCEPTION 'tenant_commercial_document_source_kind_invalid' USING ERRCODE='22023';
  END IF;
  v_property_id:=app_private.tenant_commercial_document_property_id(p_organization_id,p_source_kind,p_source_id);
  IF v_property_id IS NULL THEN RAISE EXCEPTION 'tenant_commercial_document_source_forbidden' USING ERRCODE='42501'; END IF;
  PERFORM app_private.begin_finance_property_authority(p_organization_id,v_property_id,'finance.view');
  BEGIN
    v_result:=app_private.get_tenant_commercial_document_publication_source_baseline_branch106(p_organization_id,p_source_kind,p_source_id);
    -- New documents describe the effective obligation. Issued headers and
    -- previously published artifacts remain immutable.
    IF pg_catalog.lower(pg_catalog.btrim(p_source_kind))='invoice'
      AND coalesce(v_result#>>'{artifact,publication_status}','')<>'published' THEN
      SELECT balance.total_amount INTO STRICT v_total
      FROM public.tenant_invoice_balances balance
      WHERE balance.organization_id=p_organization_id AND balance.id=p_source_id;
      v_result:=pg_catalog.jsonb_set(v_result,'{invoice,total_amount}',pg_catalog.to_jsonb(v_total::text));
      -- Expense reversals are separate signed adjustments, not invoice lines.
      -- Include them so the displayed lines reconcile to the same balance view.
      SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',adjustment.id::text,'line_type','expense_credit','label','Expense credit',
        'description',adjustment.reason,'amount',adjustment.amount::text,
        'sort_order',NULL) ORDER BY adjustment.adjustment_date,adjustment.created_at,adjustment.id),'[]'::jsonb)
      INTO v_adjustments
      FROM public.expense_customer_adjustments adjustment
      WHERE adjustment.organization_id=p_organization_id
        AND adjustment.tenant_invoice_id=p_source_id AND adjustment.responsibility='tenant';
      v_result:=pg_catalog.jsonb_set(v_result,'{lines}',(v_result->'lines')||v_adjustments);
    END IF;
    -- Published bytes/snapshot are already authoritative. Publication retries
    -- need this artifact identity even if legacy event order is ambiguous.
    IF pg_catalog.lower(pg_catalog.btrim(p_source_kind))='receipt'
      AND coalesce(v_result#>>'{artifact,publication_status}','')<>'published' THEN
      SELECT * INTO STRICT v_money FROM app_private.tenant_receipt_historical_money(p_organization_id,p_source_id);
      IF v_money.ambiguous_order THEN
        RAISE EXCEPTION 'tenant_receipt_snapshot_order_ambiguous' USING ERRCODE='55000';
      END IF;
      v_result:=pg_catalog.jsonb_set(v_result,'{invoice,total_amount}',pg_catalog.to_jsonb(v_money.invoice_total::text));
      v_result:=pg_catalog.jsonb_set(v_result,'{payment,amount_previously_paid}',pg_catalog.to_jsonb(v_money.previously_paid::text));
      v_result:=pg_catalog.jsonb_set(v_result,'{payment,remaining_balance}',pg_catalog.to_jsonb(
        (v_money.invoice_total-v_money.previously_paid-(v_result#>>'{payment,amount}')::numeric)::numeric(20,2)::text));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.set_finance_branch_authority_context(p_organization_id,NULL,'finance.view',false); RAISE;
  END;
  PERFORM app_private.set_finance_branch_authority_context(p_organization_id,NULL,'finance.view',false);
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.get_tenant_commercial_document_publication_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_tenant_commercial_document_publication_source(uuid,text,uuid) TO authenticated;
