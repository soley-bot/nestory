BEGIN;
-- One list of money moves. Every original entry is one row, on its own date, with
-- its effect on the owner's balance. An owner's balance on any date is the sum of
-- owner_effect up to that date, so the screens that read it cannot disagree.
--
-- Cost-to-cash matching (owner_invoice_payment) is left out on purpose: it takes
-- the same amount from held cash and from what the owner owes, so its effect on
-- the balance is always zero.
CREATE VIEW public.money_moves WITH (security_invoker = true) AS
WITH moves AS (
  -- Rent and other money received by the company. Only rent belongs to the owner.
  SELECT i.organization_id, i.property_id, i.unit_id, i.lease_id, NULL::uuid AS owner_person_id, p.currency,
    CASE WHEN l.line_type='rent' THEN 'rent_received' ELSE 'other_received' END AS kind,
    p.received_date AS happened_on, a.signed_amount AS amount,
    CASE WHEN l.line_type='rent' THEN a.signed_amount ELSE 0 END AS owner_effect, 0::numeric AS deposit_effect,
    p.reference AS note, NULL::text AS payee, 'tenant_invoice_payment'::text AS source_type, a.id AS source_id,
    a.reversal_of_allocation_id AS corrects_source_id, a.created_at AS typed_at, a.created_by AS typed_by,
    'tenant_invoice_payment'::text AS flag_type, p.id AS flag_id
  FROM public.tenant_invoice_payment_allocations a
  JOIN public.tenant_invoice_payments p ON p.organization_id=a.organization_id AND p.id=a.payment_id
  JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
  JOIN public.tenant_invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id
  UNION ALL
  -- Rent the tenant paid straight to the owner. The company never held it.
  SELECT i.organization_id, i.property_id, i.unit_id, i.lease_id, a.owner_person_id_snapshot, a.currency,
    'rent_paid_to_owner', c.confirmed_date, a.signed_amount, 0, 0, NULL, NULL,
    'owner_collection_confirmation', a.id, a.reversal_of_allocation_id, a.created_at, a.created_by, NULL, NULL
  FROM public.owner_collection_confirmation_allocations a
  JOIN public.owner_collection_confirmations c ON c.organization_id=a.organization_id AND c.id=a.confirmation_id
  JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
  JOIN public.tenant_invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id
  WHERE l.line_type='rent' AND a.settlement_contract_version='owner_collection.v1'
  UNION ALL
  SELECT f.organization_id, f.property_id, i.unit_id, f.lease_id, NULL, f.currency,
    'management_fee', app_private.owner_management_fee_event_date(f), f.amount, -f.amount, 0, NULL, NULL,
    'management_fee_occurrence', f.id, f.reversal_of_id, f.created_at, f.created_by, NULL, NULL
  FROM public.management_fee_occurrences f
  JOIN public.tenant_invoices i ON i.organization_id=f.organization_id AND i.id=f.tenant_invoice_id
  UNION ALL
  SELECT r.organization_id, r.property_id, e.unit_id, NULL, r.responsible_person_id, e.currency,
    'cost', e.invoice_date, r.customer_total_amount, -r.customer_total_amount, 0, r.customer_label, e.vendor_label,
    'ips_expense_responsibility', r.id, NULL, r.created_at, r.created_by, 'expense_transaction', s.transaction_id
  FROM public.ips_expense_responsibilities r
  JOIN public.finance_expense_items e ON e.organization_id=r.organization_id AND e.id=r.finance_expense_item_id
  LEFT JOIN (
    SELECT DISTINCT ON (submission.approved_responsibility_id) submission.approved_responsibility_id AS responsibility_id, line.transaction_id
    FROM public.expense_submissions submission
    JOIN public.expense_transaction_lines line ON line.organization_id=submission.organization_id AND line.submission_id=submission.id
    WHERE submission.approved_responsibility_id IS NOT NULL
    ORDER BY submission.approved_responsibility_id, line.transaction_id) s ON s.responsibility_id=r.id
  WHERE r.responsibility='owner'
  UNION ALL
  SELECT a.organization_id, a.property_id, e.unit_id, NULL, r.responsible_person_id, a.currency,
    'cost', a.adjustment_date, a.amount, -a.amount, 0, a.reason, NULL,
    'expense_customer_adjustment', a.id, a.responsibility_id, a.created_at, a.created_by, NULL, NULL
  FROM public.expense_customer_adjustments a
  LEFT JOIN public.ips_expense_responsibilities r ON r.organization_id=a.organization_id AND r.id=a.responsibility_id
  LEFT JOIN public.finance_expense_items e ON e.organization_id=r.organization_id AND e.id=r.finance_expense_item_id
  WHERE a.responsibility='owner'
  UNION ALL
  SELECT w.organization_id, w.property_id, NULL, NULL, w.owner_person_id, w.currency,
    'paid_to_owner', w.withdrawal_date, CASE WHEN w.reversal_of_id IS NULL THEN w.amount ELSE -w.amount END,
    CASE WHEN w.reversal_of_id IS NULL THEN -w.amount ELSE w.amount END, 0, w.reference, NULL,
    CASE WHEN w.reversal_of_id IS NULL THEN 'property_withdrawal' ELSE 'property_withdrawal_reversal' END,
    w.id, w.reversal_of_id, w.created_at, w.created_by, 'property_withdrawal', w.id
  FROM public.property_withdrawals w
  UNION ALL
  SELECT c.organization_id, c.property_id, c.unit_id, NULL, c.owner_person_id, c.currency,
    'owner_added_money', c.event_date, c.amount, c.amount, 0,
    CASE WHEN c.corrects_event_id IS NULL THEN coalesce(c.reference,c.reason) ELSE c.reference END, NULL,
    'owner_contribution', c.id, c.reversal_of_id, c.created_at, c.created_by, 'owner_cash_event', c.id
  FROM public.owner_cash_events c WHERE c.event_type='owner_contribution'
  UNION ALL
  SELECT b.organization_id, b.property_id, NULL, NULL, b.owner_person_id, b.currency,
    'balance_adjustment', b.adjustment_date, b.signed_amount, b.signed_amount, 0, b.reason, NULL,
    'owner_balance_adjustment', b.id, coalesce(b.reversal_of_id,b.corrects_id), b.created_at, b.created_by, NULL, NULL
  FROM public.owner_balance_adjustments b
  UNION ALL
  -- A corrected starting balance shows only the change from the one before it.
  SELECT o.organization_id, o.property_id, u.unit_id, NULL, o.owner_person_id, o.currency,
    'starting_balance', o.effective_date, e.amount,
    CASE WHEN o.component='owner_due_to_ips' THEN -e.amount ELSE e.amount END, 0, NULL, NULL,
    'owner_opening_balance', o.id, previous.id, o.created_at, o.created_by, NULL, NULL
  FROM public.owner_opening_balance_entries o
  JOIN public.owner_opening_balance_requests q ON q.organization_id=o.organization_id AND q.id=o.request_id
  LEFT JOIN public.owner_opening_balance_entries previous
    ON previous.organization_id=q.organization_id AND previous.id=q.correction_of_entry_id
  LEFT JOIN public.pilot_owner_opening_activity u ON u.organization_id=o.organization_id AND u.entry_id=o.id
  CROSS JOIN LATERAL (SELECT o.signed_amount-coalesce(previous.signed_amount,0) AS amount) e
  WHERE o.component<>'security_deposit_custody' AND o.entry_kind<>'correction_reversal' AND e.amount<>0
  UNION ALL
  -- Deposits are the tenant's money and never change the owner's balance here.
  SELECT d.organization_id, d.property_id, x.unit_id, x.id, NULL, d.currency,
    CASE coalesce(o.event_type,d.event_type) WHEN 'received' THEN 'deposit_received' WHEN 'refunded' THEN 'deposit_returned'
      WHEN 'applied' THEN 'deposit_used' ELSE 'deposit_kept' END,
    d.event_date, CASE WHEN d.event_type='reversed' THEN -d.amount ELSE d.amount END, 0,
    CASE WHEN coalesce(o.event_type,d.event_type)='received' THEN 1 ELSE -1 END
      * CASE WHEN d.event_type='reversed' THEN -d.amount ELSE d.amount END,
    d.reference, NULL, 'lease_deposit_event', d.id, d.reversal_of_id, d.created_at, d.created_by, 'lease_deposit_event', d.id
  FROM public.lease_deposit_events d
  JOIN public.lease_deposits held ON held.organization_id=d.organization_id AND held.id=d.lease_deposit_id
  JOIN public.leases x ON x.organization_id=held.organization_id AND x.id=held.lease_id
  LEFT JOIN public.lease_deposit_events o ON o.organization_id=d.organization_id AND o.id=d.reversal_of_id
  UNION ALL
  -- The part of a kept deposit that was credited to the owner.
  SELECT s.organization_id, s.property_id, x.unit_id, x.id, s.explicit_owner_person_id, s.currency,
    'deposit_credited_to_owner', s.event_date, s.gross_signed_amount, s.gross_signed_amount, 0, NULL, NULL,
    'retained_deposit_owner_credit', s.source_line_id, NULL, s.created_at, s.created_by, NULL, NULL
  FROM public.owner_event_allocation_sets s
  JOIN public.lease_deposit_events d ON d.organization_id=s.organization_id AND d.id=s.source_line_id
  JOIN public.lease_deposits held ON held.organization_id=d.organization_id AND held.id=d.lease_deposit_id
  JOIN public.leases x ON x.organization_id=held.organization_id AND x.id=held.lease_id
  WHERE s.source_type='retained_deposit_owner_credit'
  UNION ALL
  -- Held deposit used to pay rent, at the amount settled on the bill.
  SELECT s.organization_id, s.property_id, i.unit_id, i.lease_id, s.explicit_owner_person_id, s.currency,
    'deposit_used_for_rent', s.event_date, s.gross_signed_amount, s.gross_signed_amount, 0, NULL, NULL,
    'deposit_rent_application', s.source_id, s.reversal_of_allocation_set_id, s.created_at, s.created_by, NULL, NULL
  FROM public.owner_event_allocation_sets s
  JOIN (
    SELECT a.organization_id, a.property_id, a.application_id, a.invoice_id, sum(a.signed_amount) AS amount
    FROM public.deposit_rent_allocations a GROUP BY a.organization_id, a.property_id, a.application_id, a.invoice_id
  ) settled ON settled.organization_id=s.organization_id AND settled.property_id=s.property_id
    AND settled.application_id=s.source_line_id AND settled.amount=s.gross_signed_amount
  JOIN public.tenant_invoices i ON i.organization_id=s.organization_id AND i.id=settled.invoice_id
  WHERE s.source_type='deposit_rent_application' AND s.source_id=s.source_line_id
  UNION ALL
  -- Entry types nobody has used yet. They stay in the list so a balance is never short.
  SELECT c.organization_id, c.property_id, c.unit_id, NULL, c.owner_person_id, c.currency,
    'owner_repaid', c.event_date, c.amount, -c.amount, 0, coalesce(c.reference,c.reason), NULL,
    'owner_reimbursement', c.id, NULL, c.created_at, c.created_by, 'owner_cash_event', c.id
  FROM public.owner_cash_events c WHERE c.event_type='owner_reimbursement'
  UNION ALL
  SELECT p.organization_id, p.property_id, NULL, NULL, p.owner_person_id, p.currency,
    'owner_paid_bill', p.received_date, a.signed_amount, a.signed_amount, 0, p.reference, NULL,
    'owner_payment', a.id, a.reversal_of_allocation_id, a.created_at, a.created_by, NULL, NULL
  FROM public.owner_payment_allocations a
  JOIN public.owner_payments p ON p.organization_id=a.organization_id AND p.id=a.owner_payment_id
  UNION ALL
  SELECT c.organization_id, c.property_id, NULL, NULL, c.owner_person_id, c.currency,
    'balance_adjustment', c.effective_date, c.signed_amount,
    CASE WHEN c.component='owner_due_to_ips' THEN -c.signed_amount ELSE c.signed_amount END, 0, c.reason, NULL,
    'owner_close_correction', c.id, NULL, c.created_at, c.created_by, NULL, NULL
  FROM public.owner_close_corrections c WHERE c.component<>'security_deposit_custody'
  UNION ALL
  SELECT t.organization_id, t.property_id, NULL, NULL, side.owner_person_id, t.currency,
    'moved_between_owners', t.effective_date, side.sign*t.amount,
    CASE WHEN t.component='owner_due_to_ips' THEN -side.sign*t.amount ELSE side.sign*t.amount END, 0, t.reason, NULL,
    side.source_type, t.id, NULL, t.created_at, t.created_by, NULL, NULL
  FROM public.owner_component_transfer_instructions t
  CROSS JOIN LATERAL (VALUES (t.from_owner_person_id,-1,'owner_transfer_out'),(t.to_owner_person_id,1,'owner_transfer_in'))
    side(owner_person_id,sign,source_type)
  WHERE t.component<>'security_deposit_custody'
)
SELECT m.organization_id, m.property_id, m.unit_id, m.lease_id,
  -- Rent and fees do not name an owner, so they go to the owner on that day.
  coalesce(m.owner_person_id,(
    SELECT o.person_id FROM public.property_owners o
    WHERE o.organization_id=m.organization_id AND o.property_id=m.property_id AND o.is_primary AND o.archived_at IS NULL
      AND (o.started_on IS NULL OR o.started_on<=m.happened_on) AND (o.ended_on IS NULL OR o.ended_on>=m.happened_on)
    ORDER BY o.started_on DESC NULLS LAST, o.id LIMIT 1)) AS owner_person_id,
  m.currency, m.kind, m.happened_on, m.amount::numeric(14,2) AS amount, m.owner_effect::numeric(14,2) AS owner_effect,
  m.deposit_effect::numeric(14,2) AS deposit_effect, m.note, m.payee, m.source_type, m.source_id, m.corrects_source_id,
  m.typed_at, m.typed_by, flag.id IS NOT NULL AS not_clear, flag.note AS not_clear_note
FROM moves m
LEFT JOIN LATERAL (
  SELECT f.id, f.note FROM public.finance_entry_flags f
  WHERE f.organization_id=m.organization_id AND f.source_type=m.flag_type AND f.source_id=m.flag_id AND f.status='open'
  LIMIT 1) flag ON true;
REVOKE ALL ON public.money_moves FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.money_moves TO authenticated, service_role;

-- The property account list: the same rows with the names staff see. Rent paid
-- straight to the owner stays in the list, but does not change the balance.
CREATE OR REPLACE VIEW public.property_account_entries WITH (security_invoker = true) AS
WITH events AS (
  SELECT m.organization_id, m.property_id, m.unit_id, m.lease_id, m.happened_on AS event_date,
    CASE m.kind WHEN 'rent_received' THEN 'rent_income' WHEN 'rent_paid_to_owner' THEN 'rent_income'
      WHEN 'deposit_used_for_rent' THEN 'rent_income' WHEN 'management_fee' THEN 'management_fee_expense'
      WHEN 'cost' THEN CASE m.source_type WHEN 'expense_customer_adjustment' THEN 'owner_expense_reversal' ELSE 'owner_expense' END
      WHEN 'paid_to_owner' THEN 'withdrawal' WHEN 'owner_added_money' THEN 'owner_contribution'
      WHEN 'starting_balance' THEN 'owner_opening_balance' WHEN 'balance_adjustment' THEN 'owner_balance_adjustment'
      WHEN 'deposit_credited_to_owner' THEN 'retained_deposit_owner_credit' ELSE m.kind END AS category,
    CASE m.kind
      WHEN 'rent_received' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Rent' ELSE 'Rent reversal' END
      WHEN 'rent_paid_to_owner' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Rent' ELSE 'Rent reversal' END
      WHEN 'deposit_used_for_rent' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Deposit applied to rent' ELSE 'Reversal of deposit applied to rent' END
      WHEN 'management_fee' THEN 'Management fee'
      WHEN 'cost' THEN CASE m.source_type WHEN 'expense_customer_adjustment' THEN 'Expense reversal' ELSE m.note END
      WHEN 'paid_to_owner' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Owner distribution' ELSE 'Distribution reversal' END
      WHEN 'owner_added_money' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Owner contribution' ELSE 'Owner contribution reversal' END
      WHEN 'starting_balance' THEN 'Opening balance' WHEN 'balance_adjustment' THEN 'Balance adjustment'
      WHEN 'owner_paid_bill' THEN 'Paid by owner' WHEN 'owner_repaid' THEN 'Repaid to owner'
      WHEN 'moved_between_owners' THEN 'Moved between owners' ELSE 'Retained deposit credit' END AS label,
    CASE m.kind
      WHEN 'rent_received' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Collected by IPS' ELSE 'IPS collection reversed' END
      WHEN 'rent_paid_to_owner' THEN CASE WHEN m.corrects_source_id IS NULL THEN 'Collected by owner' ELSE 'Owner collection reversed' END
      WHEN 'deposit_used_for_rent' THEN 'Previously held deposit. No new receipt.'
      WHEN 'deposit_credited_to_owner' THEN 'Previously held deposit applied to owner balance; no new receipt'
      WHEN 'cost' THEN CASE m.source_type WHEN 'expense_customer_adjustment' THEN m.note ELSE m.payee END
      ELSE m.note END AS note,
    m.amount, m.owner_effect::numeric AS balance_effect, m.source_type, m.source_id, m.typed_at AS created_at
  FROM public.money_moves m
  WHERE m.kind NOT IN ('other_received','deposit_received','deposit_returned','deposit_kept','deposit_used')
)
SELECT organization_id, property_id, unit_id, lease_id, event_date, category, label, note, amount, balance_effect,
  (sum(balance_effect) OVER (PARTITION BY organization_id, property_id ORDER BY event_date, created_at, source_type, source_id
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW))::numeric(14,2) AS running_balance,
  source_type, source_id, created_at
FROM events;

-- One balance per owner and property on any date.
CREATE FUNCTION app_private.owner_money_balance(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_currency public.currency_code, p_as_of_date date
) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(sum(m.owner_effect),0)::numeric(15,2) FROM public.money_moves m
  WHERE m.organization_id=p_organization_id AND m.property_id=p_property_id AND m.owner_person_id=p_owner_person_id
    AND m.currency=p_currency AND m.happened_on<=p_as_of_date
$$;
REVOKE ALL ON FUNCTION app_private.owner_money_balance(uuid,uuid,uuid,public.currency_code,date)
  FROM PUBLIC, anon, authenticated, service_role;

-- The finance page: the same balance, split into what IPS holds and what the owner still owes.
CREATE OR REPLACE VIEW public.property_finance_positions WITH (security_invoker = true) AS
WITH money AS (
  SELECT m.organization_id, m.property_id,
    sum(m.amount) FILTER (WHERE m.kind IN ('rent_received','rent_paid_to_owner','deposit_used_for_rent')) AS rent,
    sum(m.amount) FILTER (WHERE m.kind='management_fee') AS fees,
    sum(m.amount) FILTER (WHERE m.kind='cost') AS costs,
    sum(m.amount) FILTER (WHERE m.kind='paid_to_owner') AS paid,
    sum(m.owner_effect) AS balance
  FROM public.money_moves m WHERE m.currency='USD' GROUP BY m.organization_id, m.property_id
), unpaid_charges AS (
  SELECT due.organization_id, due.property_id, sum(due.amount) AS amount FROM (
    SELECT line.organization_id, line.property_id, line.amount FROM public.owner_invoice_lines line
    UNION ALL
    SELECT a.organization_id, a.property_id, a.amount FROM public.expense_customer_adjustments a WHERE a.responsibility='owner'
    UNION ALL
    SELECT o.organization_id, o.property_id, o.signed_amount FROM public.owner_opening_balance_entries o
    WHERE o.component='owner_due_to_ips'
    UNION ALL
    SELECT c.organization_id, c.property_id, -c.amount FROM public.owner_charge_cash_allocations c
    UNION ALL
    SELECT i.organization_id, i.property_id, -a.amount FROM public.owner_payment_allocations a
    JOIN public.owner_invoices i ON i.organization_id=a.organization_id AND i.id=a.owner_invoice_id
  ) due GROUP BY due.organization_id, due.property_id
), current_owner AS (
  SELECT o.organization_id, o.property_id, o.person_id AS owner_person_id
  FROM public.property_owners o
  WHERE o.is_primary AND o.archived_at IS NULL AND (o.started_on IS NULL OR o.started_on<=current_date)
    AND (o.ended_on IS NULL OR o.ended_on>=current_date)
)
SELECT p.organization_id, p.id AS property_id, p.code AS property_code, p.name AS property_name,
  current_owner.owner_person_id, 'USD'::public.currency_code AS currency,
  coalesce(money.rent,0)::numeric(14,2) AS rent_income,
  coalesce(money.fees,0)::numeric(14,2) AS management_fee_expense,
  coalesce(money.costs,0)::numeric(14,2) AS owner_expense,
  coalesce(money.paid,0)::numeric(14,2) AS withdrawals,
  net.balance::numeric(14,2) AS running_balance,
  greatest(net.balance+net.owed,0)::numeric(14,2) AS cash_held_by_ips,
  net.owed::numeric(14,2) AS owner_owes_ips,
  greatest(net.balance,0)::numeric(14,2) AS available_withdrawal
FROM public.properties p
LEFT JOIN current_owner ON current_owner.organization_id=p.organization_id AND current_owner.property_id=p.id
LEFT JOIN money ON money.organization_id=p.organization_id AND money.property_id=p.id
LEFT JOIN unpaid_charges ON unpaid_charges.organization_id=p.organization_id AND unpaid_charges.property_id=p.id
CROSS JOIN LATERAL (SELECT coalesce(money.balance,0) AS balance,
  greatest(coalesce(unpaid_charges.amount,0),-coalesce(money.balance,0),0) AS owed) net
WHERE p.archived_at IS NULL;

-- Pay owner reads the same balance. What is still owed and not yet assigned is shown beside it.
CREATE OR REPLACE FUNCTION app_private.pilot_owner_net_balance(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_as_of_date date
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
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
  SELECT pg_catalog.jsonb_build_object(
    'owner_balance', app_private.owner_money_balance(
      p_organization_id, p_property_id, p_owner_person_id, p_currency, p_as_of_date)::text,
    'posted_owner_due', owed::numeric(15,2)::text,
    'pending_owner_charges', outstanding::numeric(15,2)::text,
    'pending_charge_count', pending_count
  ) FROM totals
$$;
COMMIT;
