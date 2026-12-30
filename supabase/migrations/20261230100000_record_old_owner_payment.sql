-- Record an old owner payment for a month that has none. The check and the
-- payment are one step, so two people cannot both record the same month.
-- It adds no money rule: record_owner_distribution still decides everything else.
BEGIN;

CREATE FUNCTION public.record_old_owner_payment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_amount numeric, p_distribution_date date,
  p_reference text, p_idempotency_key text, p_old_month date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_month date := pg_catalog.date_trunc('month', p_old_month)::date;
  v_result jsonb;
BEGIN
  PERFORM app_private.assert_property_permission(p_organization_id, p_property_id, 'finance.record_payments');
  IF v_month IS NULL OR p_distribution_date IS NULL
    OR pg_catalog.date_trunc('month', p_distribution_date)::date <> v_month THEN
    RAISE EXCEPTION 'old_owner_payment_month_mismatch' USING ERRCODE = '22023';
  END IF;
  -- The same request sent again returns the payment it already made.
  IF EXISTS (SELECT 1 FROM public.property_withdrawals AS payment
    WHERE payment.organization_id = p_organization_id
      AND payment.idempotency_key = pg_catalog.btrim(p_idempotency_key)) THEN
    RETURN public.record_owner_distribution(p_organization_id, p_property_id, p_owner_person_id,
      p_currency, p_amount, p_distribution_date, p_reference, p_idempotency_key);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_private.owner_months_without_payment(
      p_organization_id, p_property_id, p_owner_person_id) AS unpaid
    WHERE unpaid.month_start = v_month) THEN
    RAISE EXCEPTION 'old_owner_payment_already_recorded' USING ERRCODE = '23514';
  END IF;

  v_result := public.record_owner_distribution(p_organization_id, p_property_id, p_owner_person_id,
    p_currency, p_amount, p_distribution_date, p_reference, p_idempotency_key);

  -- record_owner_distribution now holds this month's lock until we finish. A
  -- payment saved while we waited for that lock is visible here, so undo ours.
  IF EXISTS (SELECT 1 FROM public.property_withdrawals AS payment
    WHERE payment.organization_id = p_organization_id
      AND payment.property_id = p_property_id
      AND payment.owner_person_id = p_owner_person_id
      AND payment.withdrawal_date >= v_month
      AND payment.withdrawal_date < v_month + interval '1 month'
      AND payment.idempotency_key <> pg_catalog.btrim(p_idempotency_key)
      AND payment.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.property_withdrawals AS reversal
        WHERE reversal.organization_id = payment.organization_id
          AND reversal.reversal_of_id = payment.id)) THEN
    RAISE EXCEPTION 'old_owner_payment_already_recorded' USING ERRCODE = '23514';
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.record_old_owner_payment(
  uuid, uuid, uuid, public.currency_code, numeric, date, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_old_owner_payment(
  uuid, uuid, uuid, public.currency_code, numeric, date, text, text, date) TO authenticated;

COMMIT;
