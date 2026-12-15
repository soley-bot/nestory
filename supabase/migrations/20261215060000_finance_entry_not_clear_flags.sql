BEGIN;

-- Staff often enter money from Excel or paper where the day, or another
-- detail, is a best guess. They can now save the entry and mark it "Not
-- clear". The flag is a note beside the entry: it never changes the posted
-- expense, payment, ledger, owner balance or statement. When the real day is
-- known it is stored here as the actual day. It must stay in the booked month,
-- so the owner statement month never moves and no cancel is needed.
CREATE TABLE public.finance_entry_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  property_id uuid NOT NULL,
  unit_id uuid,
  booked_date date NOT NULL,
  day_unknown boolean NOT NULL DEFAULT false,
  note text,
  actual_date date,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  cleared_at timestamptz,
  cleared_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, property_id)
    REFERENCES public.properties(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT finance_entry_flags_source_type_check CHECK (
    source_type IN ('expense_transaction', 'tenant_invoice_payment')
  ),
  CONSTRAINT finance_entry_flags_status_check CHECK (status IN ('open', 'cleared')),
  CONSTRAINT finance_entry_flags_reason_check CHECK (
    day_unknown OR note IS NOT NULL
  ),
  CONSTRAINT finance_entry_flags_note_check CHECK (
    note IS NULL OR length(btrim(note)) BETWEEN 2 AND 300
  ),
  CONSTRAINT finance_entry_flags_day_unknown_first_check CHECK (
    NOT day_unknown OR extract(day FROM booked_date) = 1
  ),
  CONSTRAINT finance_entry_flags_actual_same_month_check CHECK (
    actual_date IS NULL OR (
      day_unknown AND date_trunc('month', actual_date) = date_trunc('month', booked_date)
    )
  ),
  CONSTRAINT finance_entry_flags_cleared_check CHECK (
    (status = 'open' AND cleared_at IS NULL AND cleared_by IS NULL)
    OR (status = 'cleared' AND cleared_at IS NOT NULL AND cleared_by IS NOT NULL)
  )
);

-- One open flag per entry. A cleared flag stays as history.
CREATE UNIQUE INDEX finance_entry_flags_one_open_idx
  ON public.finance_entry_flags (organization_id, source_type, source_id)
  WHERE status = 'open';
CREATE INDEX finance_entry_flags_org_status_idx
  ON public.finance_entry_flags (organization_id, status, booked_date);

ALTER TABLE public.finance_entry_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.finance_entry_flags FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.finance_entry_flags TO authenticated;
-- Same organization-wide guards as every other organization table.
CREATE TRIGGER privileged_email_step_up_enforcement BEFORE INSERT OR UPDATE OR DELETE
  ON public.finance_entry_flags FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_privileged_email_step_up_on_organization_mutation();
CREATE TRIGGER zzzzz_financial_reset_checkpoint_seal AFTER INSERT OR UPDATE OR DELETE
  ON public.finance_entry_flags FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_financial_reset_checkpoint_row();
CREATE POLICY finance_entry_flags_select ON public.finance_entry_flags
  FOR SELECT TO authenticated
  USING (
    app_private.can_access_property(
      organization_id, property_id, 'finance.view'::public.organization_permission_key)
    AND (source_type <> 'expense_transaction'
      OR app_private.can_read_expense_transaction(organization_id, source_id))
  );

COMMENT ON TABLE public.finance_entry_flags IS
  'Staff "Not clear" notes on a saved expense or rent payment. Never changes money, dates or statements; actual_date stays in the booked month.';

-- Resolve the entry behind a flag. Returns no row when the entry is not live
-- (rejected, reversed, replaced or another organization).
CREATE FUNCTION app_private.finance_entry_flag_source(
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
    );
$$;
REVOKE ALL ON FUNCTION app_private.finance_entry_flag_source(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.flag_finance_entry_not_clear(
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
  v_permission public.organization_permission_key;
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
  v_permission := CASE p_source_type
    WHEN 'expense_transaction' THEN 'finance.submit_expenses'
    ELSE 'finance.record_payments' END;
  PERFORM app_private.assert_property_permission(p_organization_id, v_source.property_id, v_permission);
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
REVOKE ALL ON FUNCTION public.flag_finance_entry_not_clear(uuid, text, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.flag_finance_entry_not_clear(uuid, text, uuid, boolean, text) TO authenticated;
COMMENT ON FUNCTION public.flag_finance_entry_not_clear(uuid, text, uuid, boolean, text) IS
  'Mark a live expense or rent payment "Not clear" (day not known and/or a short note). Changes no money or dates.';

-- Clear a flag, optionally with the real day. The real day must be in the
-- booked month. A locked or published month is allowed on purpose: nothing
-- posted changes, so published statements and totals stay exactly the same.
CREATE FUNCTION public.clear_finance_entry_flag(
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
    CASE v_flag.source_type WHEN 'expense_transaction' THEN 'finance.submit_expenses'
      ELSE 'finance.record_payments' END::public.organization_permission_key);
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
REVOKE ALL ON FUNCTION public.clear_finance_entry_flag(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_finance_entry_flag(uuid, uuid, date) TO authenticated;
COMMENT ON FUNCTION public.clear_finance_entry_flag(uuid, uuid, date) IS
  'Mark a "Not clear" entry as clear, optionally saving the real day in the same month. Changes no money, dates or statements.';

-- The "Not clear" list, unit first. An owner statement can pass its
-- property and month to see only its entries. An expense that covers several
-- properties shows once per property, with that property's amount, so every
-- affected statement sees it. An expense is listed only to someone who can
-- read the whole expense. Entries that were cancelled or replaced drop out;
-- their flags stay as history.
CREATE FUNCTION public.list_open_finance_entry_flags(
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
REVOKE ALL ON FUNCTION public.list_open_finance_entry_flags(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_open_finance_entry_flags(uuid, uuid, date) TO authenticated;
COMMENT ON FUNCTION public.list_open_finance_entry_flags(uuid, uuid, date) IS
  'Open "Not clear" expenses and rent payments the caller can see, unit first.';

COMMIT;
