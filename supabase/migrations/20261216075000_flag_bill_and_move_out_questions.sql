BEGIN;

-- Only the review list gets these historical questions. Keep the live money
-- resolver and flag_finance_entry_not_clear limited to their original sources.
ALTER TABLE public.finance_entry_flags
  DROP CONSTRAINT finance_entry_flags_source_type_check,
  ADD CONSTRAINT finance_entry_flags_source_type_check CHECK (
    source_type IN (
      'expense_transaction', 'tenant_invoice_payment', 'lease_deposit_event',
      'owner_cash_event', 'property_withdrawal',
      'tenant_invoice_line', 'tenant_invoice_correction', 'lease_lifecycle_event'
    )
  );

-- Keep the source's own finance access requirement in addition to property
-- scope, including for direct reads of the review table.
CREATE POLICY finance_entry_flags_lease_question_select ON public.finance_entry_flags
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (source_type <> 'lease_lifecycle_event' OR app_private.can_read_finance(organization_id));

CREATE OR REPLACE FUNCTION app_private.finance_entry_flag_permission(p_source_type text)
RETURNS public.organization_permission_key
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_source_type
    WHEN 'expense_transaction' THEN 'finance.submit_expenses'
    WHEN 'lease_deposit_event' THEN 'leases.change_terms'
    WHEN 'lease_lifecycle_event' THEN 'leases.close'
    WHEN 'tenant_invoice_line' THEN 'finance.correct_records'
    WHEN 'tenant_invoice_correction' THEN 'finance.correct_records'
    ELSE 'finance.record_payments'
  END::public.organization_permission_key;
$$;

-- Use the bill month, not the day staff imported or voided the bill. A void
-- reason can also appear on reversal lines and derived reports. Import the
-- correction once, never those copies. Only explicitly marked questions count.
CREATE FUNCTION app_private.flag_finance_review_questions(p_organization_id uuid)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH questions AS (
    SELECT bill.organization_id, 'tenant_invoice_line'::text AS source_type, line.id AS source_id,
      bill.property_id, bill.unit_id, bill.billing_period_start AS booked_date,
      line.description AS note, line.created_by
    FROM public.tenant_invoice_lines AS line
    JOIN public.tenant_invoices AS bill
      ON bill.organization_id = line.organization_id AND bill.id = line.invoice_id
    WHERE bill.lifecycle = 'issued'
      AND line.reversal_of_id IS NULL AND line.correction_occurrence_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.tenant_invoice_lines AS later
        WHERE later.organization_id = line.organization_id
          AND (later.reversal_of_id = line.id OR later.supersedes_line_id = line.id)
      )
    UNION ALL
    SELECT bill.organization_id, 'tenant_invoice_correction', correction.id,
      bill.property_id, bill.unit_id, bill.billing_period_start, correction.reason, correction.created_by
    FROM public.tenant_invoice_corrections AS correction
    JOIN public.tenant_invoices AS bill
      ON bill.organization_id = correction.organization_id AND bill.id = correction.tenant_invoice_id
    WHERE correction.action = 'void' AND bill.lifecycle = 'void'
    UNION ALL
    SELECT lease.organization_id, 'lease_lifecycle_event', event.id,
      lease.property_id, lease.unit_id, event.effective_date, event.reason, event.created_by
    FROM public.lease_lifecycle_events AS event
    JOIN public.leases AS lease
      ON lease.organization_id = event.organization_id AND lease.id = event.lease_id
    WHERE event.transition = 'end' AND lease.status = 'ended'
  ), added AS (
    INSERT INTO public.finance_entry_flags (
      organization_id, source_type, source_id, property_id, unit_id,
      booked_date, day_unknown, note, created_by
    )
    SELECT q.organization_id, q.source_type, q.source_id, q.property_id, q.unit_id,
      q.booked_date, false, left(btrim(q.note), 300), q.created_by
    FROM questions AS q
    WHERE (p_organization_id IS NULL OR q.organization_id = p_organization_id)
      AND q.created_by IS NOT NULL AND q.booked_date IS NOT NULL
      AND q.note ~* '(^\s*|[.!?]\s+)not\s+clear\s*:\s*\S'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_entry_flags AS flag
        WHERE flag.organization_id = q.organization_id
          AND flag.source_type = q.source_type AND flag.source_id = q.source_id
      )
    ON CONFLICT (organization_id, source_type, source_id) WHERE status = 'open' DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer FROM added;
$$;
REVOKE ALL ON FUNCTION app_private.flag_finance_review_questions(uuid) FROM PUBLIC, anon, authenticated;

SELECT app_private.flag_finance_review_questions(NULL);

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
      AND (
        flag.source_type IN ('tenant_invoice_line', 'tenant_invoice_correction', 'lease_lifecycle_event')
        OR EXISTS (
          SELECT 1 FROM app_private.finance_entry_flag_source(flag.organization_id, flag.source_type, flag.source_id)
        )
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
    UNION ALL
    -- Historical questions survive a void or a move-out. They have no amount
    -- or correction link, and clearing them cannot change the source record.
    SELECT flag.id, flag.source_type, flag.source_id, flag.property_id, flag.unit_id,
      CASE flag.source_type
        WHEN 'tenant_invoice_line' THEN 'Rent bill question'
        WHEN 'tenant_invoice_correction' THEN 'Voided bill question'
        WHEN 'lease_lifecycle_event' THEN 'Move-out question'
      END, NULL::numeric, flag.booked_date, false, flag.note, flag.created_at, NULL::uuid
    FROM open_flags AS flag
    WHERE flag.source_type IN ('tenant_invoice_line', 'tenant_invoice_correction', 'lease_lifecycle_event')
      AND app_private.can_read_finance_property(flag.organization_id, flag.property_id)
      AND (flag.source_type <> 'lease_lifecycle_event' OR app_private.can_read_finance(flag.organization_id))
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
  'Open questions by unit. Historical bill and move-out questions have no amount or correction link.';

COMMIT;
