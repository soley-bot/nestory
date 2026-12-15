-- One checked command for staff to fix or remove a deposit entry.
--
-- Remove: cancel the entry on its own date (not today), with a reason.
-- Fix:    cancel the entry on its own date and record the corrected entry,
--         in the same transaction, so staff never end up half-way.
--
-- Both steps delegate to the existing checked commands
-- (public.reverse_lease_deposit_event and
-- public.record_lease_deposit_event_idempotent), which keep owning the month
-- lock, balance, chronology, Ledger and permission rules. History stays
-- immutable: the original entry and its cancel are both kept.
CREATE FUNCTION public.correct_lease_deposit_event(
  p_organization_id uuid,
  p_event_id uuid,
  p_reason text,
  p_new_event_type text,
  p_new_event_date date,
  p_new_amount numeric,
  p_new_reference text,
  p_liability_account_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_original public.lease_deposit_events%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_new_reference text := nullif(btrim(coalesce(p_new_reference, '')), '');
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_is_fix boolean := p_new_event_type IS NOT NULL;
  v_cancel_reference text;
  v_payload jsonb;
  v_replay jsonb;
  v_claim record;
  v_reversal_id uuid;
  v_new_event_id uuid;
  v_result jsonb;
  v_held numeric;
  v_record_first boolean := false;
BEGIN
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT app_private.is_org_admin(p_organization_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL OR length(v_reason) > 150
    OR length(v_key) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'deposit_correction_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT event.* INTO v_original
  FROM public.lease_deposit_events AS event
  WHERE event.organization_id = p_organization_id
    AND event.id = p_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit event not found' USING ERRCODE = '23503';
  END IF;
  -- Deposit used for rent is undone from the rent bill, which also restores
  -- the rent due. A plain cancel here would leave the rent bill paid.
  IF v_original.event_type NOT IN ('received', 'retained', 'refunded') THEN
    RAISE EXCEPTION 'deposit_correction_unsupported_type' USING ERRCODE = '22023';
  END IF;

  IF v_is_fix THEN
    IF p_new_event_type NOT IN ('received', 'retained', 'refunded')
      OR p_new_event_date IS NULL OR p_new_amount IS NULL OR p_new_amount <= 0
      OR p_new_amount::text IN ('NaN', 'Infinity', '-Infinity')
      OR p_new_amount <> round(p_new_amount, 2)
      OR length(coalesce(v_new_reference, '')) > 200 THEN
      RAISE EXCEPTION 'deposit_correction_invalid' USING ERRCODE = '22023';
    END IF;
    IF p_new_event_type = v_original.event_type
      AND p_new_event_date = v_original.event_date
      AND p_new_amount = v_original.amount
      AND coalesce(v_new_reference, '') = coalesce(btrim(v_original.reference), '')
      AND p_liability_account_id IS NOT DISTINCT FROM v_original.liability_account_id THEN
      RAISE EXCEPTION 'deposit_correction_no_change' USING ERRCODE = '22023';
    END IF;
  ELSIF p_new_event_date IS NOT NULL OR p_new_amount IS NOT NULL
    OR v_new_reference IS NOT NULL THEN
    RAISE EXCEPTION 'deposit_correction_invalid' USING ERRCODE = '22023';
  END IF;

  v_payload := jsonb_build_object(
    'eventId', p_event_id, 'reason', v_reason,
    'newEventType', p_new_event_type, 'newEventDate', p_new_event_date,
    'newAmount', p_new_amount::numeric(14, 2), 'newReference', v_new_reference,
    'liabilityAccountId', p_liability_account_id
  );
  v_replay := app_private.get_financial_idempotency_replay(
    p_organization_id, 'correct_lease_deposit_event', v_key, v_actor_id, v_payload
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  -- Same lock order as the deposit writers: financial month(s) first, then
  -- the deposit parent. Two months are locked in date order so two
  -- corrections never wait on each other.
  PERFORM app_private.lock_open_financial_month(
    p_organization_id, least(v_original.event_date, coalesce(p_new_event_date, v_original.event_date))
  );
  IF v_is_fix AND date_trunc('month', p_new_event_date) <> date_trunc('month', v_original.event_date) THEN
    PERFORM app_private.lock_open_financial_month(
      p_organization_id, greatest(v_original.event_date, p_new_event_date)
    );
  END IF;
  PERFORM 1 FROM public.lease_deposits AS deposit
  WHERE deposit.organization_id = p_organization_id
    AND deposit.id = v_original.lease_deposit_id
  FOR UPDATE;

  SELECT * INTO STRICT v_claim FROM app_private.claim_financial_idempotency(
    p_organization_id, 'correct_lease_deposit_event', v_key, v_actor_id, v_payload
  );
  IF v_claim.is_replay THEN
    RETURN v_claim.result_ids;
  END IF;

  v_cancel_reference := left(
    CASE WHEN v_is_fix THEN 'Fixed: ' ELSE 'Removed: ' END || v_reason, 200
  );

  -- Cancel first, so a corrected receipt still fits the deposit amount.
  -- Only when cancelling a receipt first would make the held balance dip below
  -- zero (money was already refunded from it) is the corrected receipt
  -- recorded first. Both steps keep their own checks either way.
  IF v_is_fix AND v_original.event_type = 'received' THEN
    SELECT coalesce(sum(CASE WHEN event.event_type = 'received' THEN event.amount ELSE -event.amount END), 0)
    INTO v_held
    FROM public.lease_deposit_events AS event
    WHERE event.organization_id = p_organization_id
      AND event.lease_deposit_id = v_original.lease_deposit_id
      AND event.reversal_of_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_events AS reversal
        WHERE reversal.reversal_of_id = event.id
      );
    v_record_first := v_held - v_original.amount < 0;
    -- Neither order fits: the receipt funds a later refund or retention and
    -- the corrected receipt is bigger than the deposit room left.
    IF v_record_first AND p_new_event_type = 'received' AND p_new_amount > (
      SELECT deposit.amount - v_held FROM public.lease_deposits AS deposit
      WHERE deposit.organization_id = p_organization_id
        AND deposit.id = v_original.lease_deposit_id
    ) THEN
      RAISE EXCEPTION 'deposit_correction_blocked_by_later_entry' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_record_first THEN
    v_new_event_id := public.record_lease_deposit_event_idempotent(
      p_organization_id, v_original.lease_deposit_id, p_liability_account_id,
      p_new_event_type, p_new_event_date, p_new_amount, v_new_reference,
      'deposit-fix:' || v_claim.request_id::text
    );
  END IF;

  v_reversal_id := public.reverse_lease_deposit_event(
    p_organization_id, p_event_id, v_original.event_date, v_cancel_reference
  );

  IF v_is_fix AND v_new_event_id IS NULL THEN
    v_new_event_id := public.record_lease_deposit_event_idempotent(
      p_organization_id, v_original.lease_deposit_id, p_liability_account_id,
      p_new_event_type, p_new_event_date, p_new_amount, v_new_reference,
      'deposit-fix:' || v_claim.request_id::text
    );
  END IF;

  v_result := jsonb_build_object('reversalId', v_reversal_id, 'newEventId', v_new_event_id);
  PERFORM app_private.complete_financial_idempotency(
    v_claim.request_id, p_organization_id, v_actor_id, v_result
  );
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.correct_lease_deposit_event(
  uuid, uuid, text, text, date, numeric, text, uuid, text
) IS 'Fix or remove one deposit entry: cancel it on its own date and, for a fix, record the corrected entry in the same transaction.';

REVOKE ALL ON FUNCTION public.correct_lease_deposit_event(
  uuid, uuid, text, text, date, numeric, text, uuid, text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.correct_lease_deposit_event(
  uuid, uuid, text, text, date, numeric, text, uuid, text
) TO authenticated;
