BEGIN;

-- These notes came from People, not financial entries. Limit the copy to an
-- explicitly marked question with an unambiguous current owner assignment.
-- Only a Super Admin can read or clear the copied profile note, even if
-- another role can read payment flags for the same property.
ALTER TABLE public.finance_entry_flags
  DROP CONSTRAINT finance_entry_flags_source_type_check,
  ADD CONSTRAINT finance_entry_flags_source_type_check CHECK (
    source_type IN (
      'expense_transaction', 'tenant_invoice_payment', 'lease_deposit_event',
      'owner_cash_event', 'property_withdrawal', 'tenant_invoice_line',
      'tenant_invoice_correction', 'lease_lifecycle_event', 'owner_profile_question'
    )
  );

CREATE POLICY finance_entry_flags_owner_question_select ON public.finance_entry_flags
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (source_type <> 'owner_profile_question' OR app_private.is_super_admin(organization_id));

CREATE FUNCTION app_private.flag_owner_profile_questions(p_organization_id uuid)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH assignments AS (
    SELECT po.organization_id, po.id, po.person_id, po.property_id, po.started_on,
      count(*) OVER (PARTITION BY po.organization_id, po.person_id) AS active_count
    FROM public.property_owners AS po
    WHERE (p_organization_id IS NULL OR po.organization_id = p_organization_id)
      AND po.archived_at IS NULL AND po.started_on <= CURRENT_DATE
      AND (po.ended_on IS NULL OR po.ended_on > CURRENT_DATE)
  ), added AS (
    INSERT INTO public.finance_entry_flags (
      organization_id, source_type, source_id, property_id, unit_id,
      booked_date, day_unknown, note, created_by
    )
    SELECT a.organization_id, 'owner_profile_question', a.id, a.property_id, scope.unit_id,
      a.started_on, false, btrim(person.notes), person.created_by
    FROM assignments AS a
    JOIN public.people AS person
      ON person.organization_id = a.organization_id AND person.id = a.person_id
    JOIN public.properties AS property
      ON property.organization_id = a.organization_id AND property.id = a.property_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(unit.id))[1] END AS unit_id
      FROM public.units AS unit
      WHERE unit.organization_id = a.organization_id AND unit.property_id = a.property_id
        AND unit.archived_at IS NULL
    ) AS scope
    WHERE a.active_count = 1 AND property.archived_at IS NULL
      AND person.archived_at IS NULL AND person.created_by IS NOT NULL
      AND length(btrim(person.notes)) <= 300
      AND person.notes ~* '^\s*not\s+clear\s*:\s*\S'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_entry_flags AS flag
        WHERE flag.organization_id = a.organization_id
          AND flag.source_type = 'owner_profile_question' AND flag.source_id = a.id
      )
    ON CONFLICT (organization_id, source_type, source_id) WHERE status = 'open' DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer FROM added;
$$;
REVOKE ALL ON FUNCTION app_private.flag_owner_profile_questions(uuid) FROM PUBLIC, anon, authenticated;

SELECT app_private.flag_owner_profile_questions(NULL);

-- The existing clear operation only changes review status. Profile questions
-- require the same Super Admin check as the list and the direct read policy.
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
  IF v_flag.source_type = 'owner_profile_question' THEN
    IF NOT app_private.is_super_admin(p_organization_id) THEN
      RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM app_private.assert_property_permission(p_organization_id, v_flag.property_id,
      app_private.finance_entry_flag_permission(v_flag.source_type));
  END IF;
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
        flag.source_type IN ('tenant_invoice_line', 'tenant_invoice_correction', 'lease_lifecycle_event', 'owner_profile_question')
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
        WHEN 'owner_profile_question' THEN 'Owner details question'
      END, NULL::numeric, flag.booked_date, false, flag.note, flag.created_at, NULL::uuid
    FROM open_flags AS flag
    WHERE flag.source_type IN ('tenant_invoice_line', 'tenant_invoice_correction', 'lease_lifecycle_event', 'owner_profile_question')
      AND app_private.can_read_finance_property(flag.organization_id, flag.property_id)
      AND (flag.source_type <> 'lease_lifecycle_event' OR app_private.can_read_finance(flag.organization_id))
      AND (flag.source_type <> 'owner_profile_question' OR app_private.is_super_admin(flag.organization_id))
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
  'Open questions by unit. Bill, move-out and owner profile questions carry no amount or correction link. Owner profile questions are restricted to Super Admins.';

COMMIT;
