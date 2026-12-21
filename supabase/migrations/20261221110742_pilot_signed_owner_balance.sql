BEGIN;
-- Preserve the authorized withdrawal reader and all existing payout checks.
DO $guard$ BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.get_owner_available_withdrawal(uuid,uuid,uuid,public.currency_code,date)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
    <> '39bd54b4f8db6a5404b7396c14a60c150f06c0a00f7cbfa6356b222d0f6fb3b1' THEN RAISE EXCEPTION 'owner_withdrawal_capacity definition drift'; END IF;
END; $guard$;

CREATE OR REPLACE FUNCTION public.get_owner_available_withdrawal(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_as_of_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_result jsonb;
  held numeric;
  v_owner_balance jsonb;
  v_period_status text;
  v_status text;
  v_sources_ready boolean := true;
BEGIN
  v_result := app_private.get_owner_available_withdrawal_baseline(
    p_organization_id,
    p_property_id,
    p_owner_person_id,
    p_currency,
    p_as_of_date
  );

  BEGIN
    PERFORM app_private.assert_owner_cash_sources_allocated(
      p_organization_id, p_property_id, p_currency, p_as_of_date
    );
  EXCEPTION WHEN check_violation THEN
    v_sources_ready := false;
  END;

  SELECT DISTINCT period.period_status
  INTO v_period_status
  FROM public.get_owner_balance_ledger(p_organization_id,p_property_id,p_owner_person_id,p_currency,
    pg_catalog.date_trunc('month',p_as_of_date)::date,
    pg_catalog.date_trunc('month',p_as_of_date)::date) AS period;

  -- Saved closed balances stay closed, but pending activity is not spendable cash.
  IF v_period_status='closed' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,p_currency,
      pg_catalog.date_trunc('month',p_as_of_date)::date)->'blockers') blocker
    WHERE blocker->>'code' IN ('source_allocation_incomplete','earlier_dependent_period_stale')
  ) THEN v_sources_ready:=false; END IF;

  v_status := CASE
    WHEN NOT v_sources_ready THEN 'blocked'
    WHEN pg_catalog.date_trunc('month', p_as_of_date)::date
      <> pg_catalog.date_trunc('month', current_date)::date THEN 'historical'
    WHEN v_period_status IN ('stale', 'blocked') THEN v_period_status
    ELSE 'available'
  END;

  -- Pilot statements net held funds against owner debt. Charges paid from those
  -- funds reduce both sides equally. Never subtract the settlement a second time.
  -- Include billed but unposted costs only in the display, never in payout capacity.
  IF p_organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid AND p_currency = 'USD' THEN
    held := (v_result->>'authoritative_held_cash')::numeric;
    WITH posted_due AS (
      SELECT e.signed_amount AS amount
      FROM public.owner_opening_balance_entries e
      WHERE e.organization_id = p_organization_id AND e.property_id = p_property_id
        AND e.owner_person_id = p_owner_person_id AND e.currency = p_currency
        AND e.component = 'owner_due_to_ips' AND e.effective_date <= p_as_of_date
      UNION ALL
      SELECT m.signed_amount
      FROM public.owner_component_movements m
      WHERE m.organization_id = p_organization_id AND m.property_id = p_property_id
        AND m.owner_person_id = p_owner_person_id AND m.currency = p_currency
        AND m.component = 'owner_due_to_ips' AND m.event_date <= p_as_of_date
    ), invoices AS (
      SELECT i.id FROM public.owner_invoices i
      WHERE i.organization_id = p_organization_id AND i.property_id = p_property_id
        AND i.owner_person_id = p_owner_person_id AND i.currency = p_currency
        AND i.lifecycle = 'issued'
    ), charges AS (
      SELECT 'management_fee_occurrence' AS kind, f.id, f.amount, app_private.owner_management_fee_event_date(f) AS day
      FROM public.management_fee_occurrences f
      WHERE f.organization_id = p_organization_id AND f.property_id = p_property_id
        AND f.currency = p_currency AND EXISTS (
          SELECT FROM public.owner_invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.organization_id = f.organization_id AND l.property_id = f.property_id
            AND l.source_type = 'management_fee' AND l.source_id = f.id)
      UNION ALL
      SELECT 'owner_paid_cost', r.id, r.customer_total_amount, e.invoice_date
      FROM public.ips_expense_responsibilities r
      JOIN public.finance_expense_items e ON e.organization_id = r.organization_id AND e.id = r.finance_expense_item_id
      JOIN public.owner_invoice_lines l ON l.organization_id = r.organization_id AND l.id = r.owner_invoice_line_id
      JOIN invoices i ON i.id = l.invoice_id
      WHERE r.organization_id = p_organization_id AND r.property_id = p_property_id
        AND r.responsibility = 'owner' AND r.responsible_person_id = p_owner_person_id
        AND l.source_type = 'owner_expense' AND l.source_id = r.id AND l.property_id = r.property_id
        AND e.currency = p_currency AND e.status IN ('approved','posted','paid') AND e.archived_at IS NULL
      UNION ALL
      SELECT 'reversal', a.id, a.amount, a.adjustment_date
      FROM public.expense_customer_adjustments a JOIN invoices i ON i.id = a.owner_invoice_id
      WHERE a.organization_id = p_organization_id AND a.property_id = p_property_id
        AND a.responsibility = 'owner' AND a.currency = p_currency
    ), pending AS (
      SELECT c.amount FROM charges c
      WHERE c.day <= p_as_of_date AND NOT EXISTS (
        SELECT FROM public.owner_event_allocation_sets s
        WHERE s.organization_id = p_organization_id AND s.source_type = c.kind AND s.source_line_id = c.id)
    ), totals AS (
      SELECT coalesce((SELECT sum(amount) FROM posted_due),0) AS owed,
        coalesce(sum(amount),0) AS outstanding, count(*) AS pending_count FROM pending
    )
    SELECT jsonb_build_object(
      'owner_balance', (held - owed - outstanding)::numeric(15,2)::text,
      'posted_owner_due', owed::numeric(15,2)::text,
      'pending_owner_charges', outstanding::numeric(15,2)::text,
      'pending_charge_count', pending_count
    ) INTO v_owner_balance FROM totals;
    v_result := v_result || v_owner_balance;
  END IF;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'status', v_status,
    'period_status', v_period_status,
    'available_withdrawal', CASE WHEN v_status = 'available'
      THEN v_result->'available_withdrawal' ELSE 'null'::jsonb END
  );
END;
$function$
;
-- Use the existing checked adjustment command for a reviewed end-of-month
-- target. The owner lock taken by that command is held to transaction end.
-- Any mismatch aborts the entire adjustment, including its cash reservations.
CREATE FUNCTION public.record_owner_balance_target(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_adjustment_date date,
  p_expected_balance text, p_target_balance text, p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  result jsonb;
  balance_after numeric;
  month_end date := (date_trunc('month',p_adjustment_date) + interval '1 month - 1 day')::date;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    OR coalesce(p_expected_balance,'') !~ '^-?(0|[1-9][0-9]{0,12})[.][0-9]{2}$'
    OR coalesce(p_target_balance,'') !~ '^-?(0|[1-9][0-9]{0,12})[.][0-9]{2}$' THEN
    RAISE EXCEPTION 'owner_balance_target_invalid' USING ERRCODE = '22023';
  END IF;
  result := public.record_owner_balance_adjustment(p_organization_id, p_property_id, p_owner_person_id,
    p_adjustment_date, p_target_balance::numeric - p_expected_balance::numeric, p_reason, p_idempotency_key);
  IF result->>'status' = 'replayed' THEN RETURN result; END IF;
  balance_after := (public.get_owner_available_withdrawal(
    p_organization_id,p_property_id,p_owner_person_id,'USD',month_end)->>'owner_balance')::numeric;
  IF balance_after IS DISTINCT FROM p_target_balance::numeric THEN
    RAISE EXCEPTION 'owner_balance_target_stale' USING ERRCODE = '40001';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.record_owner_balance_target(uuid,uuid,uuid,date,text,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_owner_balance_target(uuid,uuid,uuid,date,text,text,text,text)
  TO authenticated;
COMMIT;
