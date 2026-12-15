BEGIN;

-- "Not clear" now also covers deposit activity, money from the owner and
-- payments to the owner. As before, a flag is only a note beside the entry:
-- it never changes the posted amount, date, ledger, owner balance or
-- statement, and a real day must stay in the booked month.
ALTER TABLE public.finance_entry_flags
  DROP CONSTRAINT finance_entry_flags_source_type_check;
ALTER TABLE public.finance_entry_flags
  ADD CONSTRAINT finance_entry_flags_source_type_check CHECK (
    source_type IN (
      'expense_transaction', 'tenant_invoice_payment',
      'lease_deposit_event', 'owner_cash_event', 'property_withdrawal'
    )
  );

COMMENT ON TABLE public.finance_entry_flags IS
  'Staff "Not clear" notes on a saved expense, rent payment, deposit activity or owner money entry. Never changes money, dates or statements; actual_date stays in the booked month.';

-- The permission that may flag or clear each kind of entry: the same one that
-- may record it.
CREATE FUNCTION app_private.finance_entry_flag_permission(p_source_type text)
RETURNS public.organization_permission_key
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_source_type
    WHEN 'expense_transaction' THEN 'finance.submit_expenses'
    WHEN 'lease_deposit_event' THEN 'leases.change_terms'
    ELSE 'finance.record_payments'
  END::public.organization_permission_key;
$$;
REVOKE ALL ON FUNCTION app_private.finance_entry_flag_permission(text) FROM PUBLIC, anon, authenticated;

-- Resolve the entry behind a flag. Returns no row when the entry is not live
-- (rejected, reversed, replaced or another organization).
CREATE OR REPLACE FUNCTION app_private.finance_entry_flag_source(
  p_organization_id uuid,
  p_source_type text,
  p_source_id uuid
)
RETURNS TABLE (property_id uuid, unit_id uuid, booked_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT first_line.property_id, first_line.unit_id, transaction.expense_date
  FROM public.expense_transactions AS transaction
  CROSS JOIN LATERAL (
    SELECT submission.property_id, submission.unit_id
    FROM public.expense_transaction_lines AS line
    JOIN public.expense_submissions AS submission
      ON submission.organization_id = line.organization_id AND submission.id = line.submission_id
    WHERE line.organization_id = transaction.organization_id AND line.transaction_id = transaction.id
    ORDER BY line.sort_order
    LIMIT 1
  ) AS first_line
  WHERE p_source_type = 'expense_transaction'
    AND transaction.organization_id = p_organization_id
    AND transaction.id = p_source_id
    AND transaction.status IN ('submitted', 'approved')
  UNION ALL
  SELECT invoice.property_id, invoice.unit_id, payment.received_date
  FROM public.tenant_invoice_payments AS payment
  JOIN public.tenant_invoices AS invoice
    ON invoice.organization_id = payment.organization_id AND invoice.id = payment.invoice_id
  WHERE p_source_type = 'tenant_invoice_payment'
    AND payment.organization_id = p_organization_id
    AND payment.id = p_source_id
    AND payment.reversal_of_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.tenant_invoice_payments AS reversal
      WHERE reversal.organization_id = payment.organization_id
        AND reversal.reversal_of_id = payment.id
    )
  UNION ALL
  SELECT event.property_id, lease.unit_id, event.event_date
  FROM public.lease_deposit_events AS event
  JOIN public.lease_deposits AS deposit
    ON deposit.organization_id = event.organization_id AND deposit.id = event.lease_deposit_id
  JOIN public.leases AS lease
    ON lease.organization_id = deposit.organization_id AND lease.id = deposit.lease_id
  WHERE p_source_type = 'lease_deposit_event'
    AND event.organization_id = p_organization_id
    AND event.id = p_source_id
    AND event.reversal_of_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.lease_deposit_events AS reversal
      WHERE reversal.reversal_of_id = event.id
    )
  UNION ALL
  SELECT event.property_id, event.unit_id, event.event_date
  FROM public.owner_cash_events AS event
  WHERE p_source_type = 'owner_cash_event'
    AND event.organization_id = p_organization_id
    AND event.id = p_source_id
    AND event.reversal_of_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.owner_cash_events AS later
      WHERE later.organization_id = event.organization_id
        AND (later.reversal_of_id = event.id OR later.corrects_event_id = event.id)
    )
  UNION ALL
  SELECT withdrawal.property_id, NULL::uuid, withdrawal.withdrawal_date
  FROM public.property_withdrawals AS withdrawal
  WHERE p_source_type = 'property_withdrawal'
    AND withdrawal.organization_id = p_organization_id
    AND withdrawal.id = p_source_id
    AND withdrawal.reversal_of_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.property_withdrawals AS reversal
      WHERE reversal.organization_id = withdrawal.organization_id
        AND reversal.reversal_of_id = withdrawal.id
    );
$$;

CREATE OR REPLACE FUNCTION public.flag_finance_entry_not_clear(
  p_organization_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_day_unknown boolean,
  p_note text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_source record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT coalesce(p_day_unknown, false) AND v_note IS NULL THEN
    RAISE EXCEPTION 'Say what is not clear' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_source
  FROM app_private.finance_entry_flag_source(p_organization_id, p_source_type, p_source_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entry not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM app_private.assert_property_permission(p_organization_id, v_source.property_id,
    app_private.finance_entry_flag_permission(p_source_type));
  IF p_source_type = 'expense_transaction'
    AND NOT app_private.can_read_expense_transaction(p_organization_id, p_source_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_day_unknown, false) AND extract(day FROM v_source.booked_date) <> 1 THEN
    RAISE EXCEPTION 'Day not known entries are saved on the 1st of the month' USING ERRCODE = '22023';
  END IF;

  -- Saving twice (for example a retried request) updates the open flag.
  UPDATE public.finance_entry_flags AS flag
  SET day_unknown = flag.day_unknown OR coalesce(p_day_unknown, false),
      note = coalesce(v_note, flag.note)
  WHERE flag.organization_id = p_organization_id
    AND flag.source_type = p_source_type
    AND flag.source_id = p_source_id
    AND flag.status = 'open'
  RETURNING flag.id INTO v_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  INSERT INTO public.finance_entry_flags (
    organization_id, source_type, source_id, property_id, unit_id,
    booked_date, day_unknown, note, created_by
  ) VALUES (
    p_organization_id, p_source_type, p_source_id, v_source.property_id, v_source.unit_id,
    v_source.booked_date, coalesce(p_day_unknown, false), v_note, v_actor
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
COMMENT ON FUNCTION public.flag_finance_entry_not_clear(uuid, text, uuid, boolean, text) IS
  'Mark a live expense, rent payment, deposit activity or owner money entry "Not clear" (day not known and/or a short note). Changes no money or dates.';

CREATE OR REPLACE FUNCTION public.clear_finance_entry_flag(
  p_organization_id uuid,
  p_flag_id uuid,
  p_actual_date date
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_flag public.finance_entry_flags%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_flag FROM public.finance_entry_flags AS flag
  WHERE flag.organization_id = p_organization_id AND flag.id = p_flag_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entry not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM app_private.assert_property_permission(p_organization_id, v_flag.property_id,
    app_private.finance_entry_flag_permission(v_flag.source_type));
  IF v_flag.source_type = 'expense_transaction'
    AND NOT app_private.can_read_expense_transaction(p_organization_id, v_flag.source_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_flag.status <> 'open' THEN
    RETURN;
  END IF;
  IF p_actual_date IS NOT NULL AND NOT v_flag.day_unknown THEN
    RAISE EXCEPTION 'This entry already has its day' USING ERRCODE = '22023';
  END IF;
  IF p_actual_date IS NOT NULL
    AND date_trunc('month', p_actual_date) <> date_trunc('month', v_flag.booked_date) THEN
    RAISE EXCEPTION 'The day must be in the same month' USING ERRCODE = '22023';
  END IF;
  UPDATE public.finance_entry_flags
  SET status = 'cleared', actual_date = p_actual_date, cleared_at = now(), cleared_by = v_actor
  WHERE id = v_flag.id;
END;
$$;

-- The "Not clear" list, unit first. open_id is what "Fix" opens: the first
-- expense line, the rent bill, the lease (deposit activity) or the owner
-- (owner money).
CREATE OR REPLACE FUNCTION public.list_open_finance_entry_flags(
  p_organization_id uuid,
  p_property_id uuid DEFAULT NULL,
  p_month_start date DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  source_type text,
  source_id uuid,
  property_id uuid,
  property_label text,
  unit_id uuid,
  unit_label text,
  entry_label text,
  amount numeric,
  booked_date date,
  day_unknown boolean,
  note text,
  created_at timestamptz,
  open_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH open_flags AS (
    SELECT flag.*
    FROM public.finance_entry_flags AS flag
    WHERE flag.organization_id = p_organization_id
      AND flag.status = 'open'
      AND (SELECT auth.uid()) IS NOT NULL
      AND (p_month_start IS NULL OR date_trunc('month', flag.booked_date) = date_trunc('month', p_month_start))
      AND EXISTS (
        SELECT 1 FROM app_private.finance_entry_flag_source(flag.organization_id, flag.source_type, flag.source_id)
      )
  ), entry_rows AS (
    SELECT flag.id, flag.source_type, flag.source_id, scope.property_id, scope.unit_id,
      'Expense · ' || transaction.payee_label AS entry_label, scope.amount,
      flag.booked_date, flag.day_unknown, flag.note, flag.created_at, scope.open_id
    FROM open_flags AS flag
    JOIN public.expense_transactions AS transaction
      ON transaction.organization_id = flag.organization_id AND transaction.id = flag.source_id
    CROSS JOIN LATERAL (
      SELECT submission.property_id,
        (array_agg(submission.unit_id ORDER BY line.sort_order))[1] AS unit_id,
        sum(submission.internal_cost_amount) AS amount,
        (array_agg(line.submission_id ORDER BY line.sort_order))[1] AS open_id
      FROM public.expense_transaction_lines AS line
      JOIN public.expense_submissions AS submission
        ON submission.organization_id = line.organization_id AND submission.id = line.submission_id
      WHERE line.organization_id = flag.organization_id AND line.transaction_id = flag.source_id
      GROUP BY submission.property_id
    ) AS scope
    WHERE flag.source_type = 'expense_transaction'
      AND app_private.can_read_expense_transaction(flag.organization_id, flag.source_id)
    UNION ALL
    SELECT flag.id, flag.source_type, flag.source_id, invoice.property_id, invoice.unit_id,
      'Rent payment · ' || invoice.invoice_number, payment.amount,
      flag.booked_date, flag.day_unknown, flag.note, flag.created_at, invoice.id
    FROM open_flags AS flag
    JOIN public.tenant_invoice_payments AS payment
      ON payment.organization_id = flag.organization_id AND payment.id = flag.source_id
    JOIN public.tenant_invoices AS invoice
      ON invoice.organization_id = payment.organization_id AND invoice.id = payment.invoice_id
    WHERE flag.source_type = 'tenant_invoice_payment'
      AND app_private.can_access_property(
        flag.organization_id, invoice.property_id, 'finance.view'::public.organization_permission_key)
    UNION ALL
    SELECT flag.id, flag.source_type, flag.source_id, event.property_id, lease.unit_id,
      CASE event.event_type
        WHEN 'received' THEN 'Deposit received'
        WHEN 'applied' THEN 'Deposit used for rent'
        WHEN 'retained' THEN 'Deposit kept'
        WHEN 'refunded' THEN 'Deposit returned'
        ELSE 'Deposit'
      END, event.amount,
      flag.booked_date, flag.day_unknown, flag.note, flag.created_at, lease.id
    FROM open_flags AS flag
    JOIN public.lease_deposit_events AS event
      ON event.organization_id = flag.organization_id AND event.id = flag.source_id
    JOIN public.lease_deposits AS deposit
      ON deposit.organization_id = event.organization_id AND deposit.id = event.lease_deposit_id
    JOIN public.leases AS lease
      ON lease.organization_id = deposit.organization_id AND lease.id = deposit.lease_id
    WHERE flag.source_type = 'lease_deposit_event'
      AND app_private.can_access_property(
        flag.organization_id, event.property_id, 'finance.view'::public.organization_permission_key)
    UNION ALL
    SELECT flag.id, flag.source_type, flag.source_id, event.property_id, event.unit_id,
      CASE event.event_type WHEN 'owner_contribution' THEN 'Money from owner' ELSE 'Owner paid back' END,
      event.amount, flag.booked_date, flag.day_unknown, flag.note, flag.created_at, event.owner_person_id
    FROM open_flags AS flag
    JOIN public.owner_cash_events AS event
      ON event.organization_id = flag.organization_id AND event.id = flag.source_id
    WHERE flag.source_type = 'owner_cash_event'
      AND app_private.can_read_finance_property(flag.organization_id, event.property_id)
    UNION ALL
    SELECT flag.id, flag.source_type, flag.source_id, withdrawal.property_id, NULL::uuid,
      'Payment to owner', withdrawal.amount,
      flag.booked_date, flag.day_unknown, flag.note, flag.created_at, withdrawal.owner_person_id
    FROM open_flags AS flag
    JOIN public.property_withdrawals AS withdrawal
      ON withdrawal.organization_id = flag.organization_id AND withdrawal.id = flag.source_id
    WHERE flag.source_type = 'property_withdrawal'
      AND app_private.can_read_finance_property(flag.organization_id, withdrawal.property_id)
  )
  SELECT entry.id, entry.source_type, entry.source_id, entry.property_id,
    coalesce(nullif(btrim(property.code), ''), property.name),
    entry.unit_id, unit.unit_number, entry.entry_label, entry.amount,
    entry.booked_date, entry.day_unknown, entry.note, entry.created_at, entry.open_id
  FROM entry_rows AS entry
  JOIN public.properties AS property
    ON property.organization_id = p_organization_id AND property.id = entry.property_id
  LEFT JOIN public.units AS unit
    ON unit.organization_id = p_organization_id AND unit.id = entry.unit_id
  WHERE p_property_id IS NULL OR entry.property_id = p_property_id
  ORDER BY unit.unit_number NULLS LAST, 5, entry.booked_date, entry.created_at
  LIMIT 500;
$$;
COMMENT ON FUNCTION public.list_open_finance_entry_flags(uuid, uuid, date) IS
  'Open "Not clear" expenses, rent payments, deposit activity and owner money the caller can see, unit first.';

-- Before the tick box existed, staff wrote "Not clear: <question>" in the
-- reference or reason. Add those live entries to the list, with that text as
-- the note. Only the flag table is written; the entries stay unchanged. An
-- entry that already has a flag (open or cleared) is left alone, so running it
-- again adds nothing.
CREATE FUNCTION app_private.flag_entries_written_not_clear(p_organization_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_count integer;
BEGIN
  WITH written AS (
    SELECT transaction.organization_id, 'expense_transaction'::text AS source_type,
      transaction.id AS source_id, transaction.reference AS text_value,
      coalesce(transaction.submitted_by, transaction.reviewed_by) AS actor
    FROM public.expense_transactions AS transaction
    WHERE transaction.reference ~* '^\s*not\s+clear'
    UNION ALL
    SELECT payment.organization_id, 'tenant_invoice_payment', payment.id, payment.reference, payment.created_by
    FROM public.tenant_invoice_payments AS payment
    WHERE payment.reference ~* '^\s*not\s+clear'
    UNION ALL
    SELECT event.organization_id, 'lease_deposit_event', event.id, event.reference, event.created_by
    FROM public.lease_deposit_events AS event
    WHERE event.reference ~* '^\s*not\s+clear'
    UNION ALL
    SELECT event.organization_id, 'owner_cash_event', event.id,
      CASE WHEN event.reason ~* '^\s*not\s+clear' THEN event.reason ELSE event.reference END,
      event.created_by
    FROM public.owner_cash_events AS event
    WHERE event.reason ~* '^\s*not\s+clear' OR event.reference ~* '^\s*not\s+clear'
    UNION ALL
    SELECT withdrawal.organization_id, 'property_withdrawal', withdrawal.id, withdrawal.reference, withdrawal.created_by
    FROM public.property_withdrawals AS withdrawal
    WHERE withdrawal.reference ~* '^\s*not\s+clear'
  )
  INSERT INTO public.finance_entry_flags (
    organization_id, source_type, source_id, property_id, unit_id,
    booked_date, day_unknown, note, created_by
  )
  SELECT written.organization_id, written.source_type, written.source_id,
    source.property_id, source.unit_id, source.booked_date, false,
    left(btrim(written.text_value), 300), written.actor
  FROM written
  CROSS JOIN LATERAL app_private.finance_entry_flag_source(
    written.organization_id, written.source_type, written.source_id) AS source
  WHERE written.actor IS NOT NULL
    AND (p_organization_id IS NULL OR written.organization_id = p_organization_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.finance_entry_flags AS flag
      WHERE flag.organization_id = written.organization_id
        AND flag.source_type = written.source_type
        AND flag.source_id = written.source_id
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION app_private.flag_entries_written_not_clear(uuid) FROM PUBLIC, anon, authenticated;

SELECT app_private.flag_entries_written_not_clear();

COMMIT;
