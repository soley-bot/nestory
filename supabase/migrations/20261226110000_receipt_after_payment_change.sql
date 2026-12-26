-- Changing a payment removes it and saves it again in one command. Both rows get
-- the same time, so the receipt of the new payment was refused as "order unknown".
-- Read the order from the command itself. No payment or balance changes.
CREATE OR REPLACE FUNCTION app_private.tenant_receipt_historical_money(p_org uuid,p_payment uuid)
RETURNS TABLE(invoice_total numeric,previously_paid numeric,ambiguous_order boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
WITH RECURSIVE source AS (
  SELECT p.*,i.total_amount AS issued_total
  FROM public.tenant_invoice_payments p
  JOIN public.tenant_invoices i ON i.organization_id=p.organization_id AND i.id=p.invoice_id
  WHERE p.organization_id=p_org AND p.id=p_payment AND p.reversal_of_id IS NULL
), replays AS (
  SELECT r.*
  FROM public.historical_rent_settlement_reapplications r
  JOIN public.tenant_invoice_corrections c ON c.organization_id=r.organization_id AND c.id=r.correction_occurrence_id
  JOIN source s ON c.organization_id=s.organization_id AND c.tenant_invoice_id=s.invoice_id
), source_replay AS (
  SELECT r.* FROM replays r WHERE r.settlement_kind='ips_payment' AND r.replacement_settlement_id=p_payment
), later_corrections AS (
  -- Consuming this payment proves an atomic correction came afterwards.
  -- Follow its signed-line successors transitively: payment replacement
  -- lineage can end at a zero reapplication while later corrections continue.
  SELECT r.correction_occurrence_id AS id FROM replays r
  WHERE r.settlement_kind='ips_payment' AND r.original_settlement_id=p_payment
  UNION
  SELECT child.correction_occurrence_id
  FROM later_corrections c
  JOIN public.tenant_invoice_lines parent ON parent.organization_id=p_org AND parent.correction_occurrence_id=c.id
  JOIN source s ON s.organization_id=parent.organization_id AND s.invoice_id=parent.invoice_id
  JOIN public.tenant_invoice_lines child ON child.organization_id=parent.organization_id
    AND child.invoice_id=parent.invoice_id AND child.supersedes_line_id=parent.id
  WHERE child.correction_occurrence_id IS NOT NULL
), line_ancestry AS (
  SELECT l.id,l.supersedes_line_id,l.correction_occurrence_id
  FROM public.tenant_invoice_lines l
  JOIN public.tenant_invoice_payment_allocations a ON a.organization_id=l.organization_id AND a.invoice_line_id=l.id
  JOIN source s ON s.organization_id=a.organization_id AND s.id=a.payment_id AND s.invoice_id=l.invoice_id
  UNION
  SELECT parent.id,parent.supersedes_line_id,parent.correction_occurrence_id
  FROM line_ancestry child
  JOIN public.tenant_invoice_lines parent ON parent.organization_id=p_org AND parent.id=child.supersedes_line_id
), correction_times AS (
  SELECT c.id,max(l.created_at) AS recorded_at
  FROM public.tenant_invoice_corrections c JOIN source s
    ON s.organization_id=c.organization_id AND s.invoice_id=c.tenant_invoice_id
  JOIN public.tenant_invoice_lines l ON l.organization_id=c.organization_id
    AND l.invoice_id=c.tenant_invoice_id AND l.correction_occurrence_id=c.id
  GROUP BY c.id
), known_corrections AS (
  SELECT c.id FROM correction_times c CROSS JOIN source s
  -- Correction headers retain transaction time; signed invoice lines carry
  -- the immutable financial statement-time stamp introduced in 20261005.
  WHERE c.recorded_at<s.created_at
    OR c.id IN (SELECT correction_occurrence_id FROM line_ancestry)
    OR c.id IN (SELECT correction_occurrence_id FROM source_replay)
), swaps AS (
  -- One command that removes a payment and saves it again stamps both rows with
  -- the same time. Its two command keys prove that the removal came first.
  SELECT removed.id AS reversal_id,saved.id AS replacement_id,original.id AS original_id,
    original.received_date AS original_date,original.created_at AS original_created_at
  FROM source s
  JOIN public.tenant_invoice_payments removed ON removed.organization_id=s.organization_id
    AND removed.invoice_id=s.invoice_id AND removed.created_at=s.created_at AND removed.reversal_of_id IS NOT NULL
  JOIN public.tenant_invoice_payments original ON original.organization_id=removed.organization_id
    AND original.id=removed.reversal_of_id
  JOIN app_private.financial_idempotency_requests undo ON undo.organization_id=s.organization_id
    AND undo.operation='reverse_tenant_invoice_payment' AND undo.result_ids->>'reversalPaymentId'=removed.id::text
  JOIN app_private.financial_idempotency_requests again ON again.organization_id=s.organization_id
    AND again.operation='record_tenant_invoice_payment' AND again.created_at=undo.created_at
    AND again.idempotency_key=CASE
      WHEN undo.idempotency_key ~ '^(rent-date|payment-fix)-[0-9a-f-]{36}:reverse(:[0-9-]{10})?$'
        THEN pg_catalog.regexp_replace(undo.idempotency_key,':reverse(:[0-9-]{10})?$',':replace')
      WHEN undo.idempotency_key ~ '^lease-price:[0-9a-f-]{36}:undo:[0-9a-f-]{36}$'
        THEN pg_catalog.replace(undo.idempotency_key,':undo:',':again:') END
  JOIN public.tenant_invoice_payments saved ON saved.organization_id=s.organization_id
    AND saved.invoice_id=s.invoice_id AND saved.created_at=s.created_at AND saved.id::text=again.result_ids->>'paymentId'
), events AS (
  SELECT 'ips_payment'::text AS kind,p.id,p.received_date AS event_date,p.created_at,p.reversal_of_id,
    CASE WHEN p.reversal_of_id IS NULL THEN p.amount ELSE -p.amount END AS amount
  FROM public.tenant_invoice_payments p JOIN source s ON s.organization_id=p.organization_id AND s.invoice_id=p.invoice_id
  UNION ALL
  SELECT 'owner_confirmation',p.id,p.confirmed_date,p.created_at,p.reversal_of_id,
    CASE WHEN p.reversal_of_id IS NULL THEN p.amount ELSE -p.amount END
  FROM public.owner_collection_confirmations p JOIN source s ON s.organization_id=p.organization_id AND s.invoice_id=p.invoice_id
  UNION ALL
  SELECT 'deposit_application',p.id,p.settlement_date,e.created_at,p.reversal_of_application_id,
    CASE WHEN p.reversal_of_application_id IS NULL THEN p.amount ELSE -p.amount END
  FROM public.deposit_rent_applications p JOIN source s ON s.organization_id=p.organization_id AND s.invoice_id=p.invoice_id
  JOIN public.lease_deposit_events e ON e.organization_id=p.organization_id AND e.id=p.deposit_event_id
), event_line_ancestry AS (
  SELECT a.payment_id,l.id,l.supersedes_line_id,l.correction_occurrence_id
  FROM public.tenant_invoice_payment_allocations a
  JOIN public.tenant_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.invoice_line_id
  JOIN source s ON s.organization_id=a.organization_id AND s.invoice_id=l.invoice_id
  UNION
  SELECT child.payment_id,parent.id,parent.supersedes_line_id,parent.correction_occurrence_id
  FROM event_line_ancestry child
  JOIN public.tenant_invoice_lines parent ON parent.organization_id=p_org AND parent.id=child.supersedes_line_id
), ordered_events AS (
  SELECT e.*,produced.correction_occurrence_id AS produced_by,produced.reversal_settlement_id,
    original.correction_occurrence_id AS replaced_by,
    predecessor.event_date AS original_date,predecessor.created_at AS original_created_at,
    predecessor.id AS original_id
  FROM events e
  LEFT JOIN replays produced ON produced.settlement_kind=e.kind
    AND e.id IN (produced.reversal_settlement_id,produced.replacement_settlement_id)
  LEFT JOIN replays original ON original.settlement_kind=e.kind AND original.original_settlement_id=e.id
  LEFT JOIN events predecessor ON predecessor.kind=produced.settlement_kind AND predecessor.id=produced.original_settlement_id
), decisions AS (
  SELECT e.amount,CASE
    WHEN e.kind='ips_payment' AND (e.id=s.id OR e.reversal_of_id=s.id) THEN false
    -- Recorded-later backdating must not change a historical receipt.
    WHEN e.created_at>s.created_at OR e.event_date>s.received_date THEN false
    WHEN e.produced_by IS NOT NULL AND e.produced_by NOT IN (SELECT id FROM known_corrections) THEN false
    WHEN e.kind='ips_payment' AND EXISTS(SELECT 1 FROM event_line_ancestry a
      WHERE a.payment_id=e.id AND a.correction_occurrence_id IS NOT NULL
        AND a.correction_occurrence_id NOT IN (SELECT id FROM known_corrections)) THEN false
    -- Remove the whole current batch's old settlements, including all linked
    -- reversals, before adding earlier replacements in original replay order.
    WHEN e.replaced_by=sr.correction_occurrence_id THEN false
    WHEN e.produced_by=sr.correction_occurrence_id THEN
      e.id<>e.reversal_settlement_id AND
      (CASE e.kind WHEN 'ips_payment' THEN 0 ELSE 1 END,e.original_date,e.original_created_at,e.original_id)
       < (0,source_original.event_date,source_original.created_at,source_original.id)
    -- Earlier causal batches are complete, even when all now() values tie.
    WHEN e.produced_by IN (SELECT id FROM known_corrections)
      OR e.replaced_by IN (SELECT id FROM known_corrections) THEN true
    -- An ordinary payment allocated to this batch's successor can only follow
    -- the atomic command. It is not a predecessor of a replacement receipt.
    WHEN sr.correction_occurrence_id IS NOT NULL AND e.created_at=s.created_at
      AND e.kind='ips_payment' AND EXISTS(SELECT 1 FROM event_line_ancestry a
        WHERE a.payment_id=e.id AND a.correction_occurrence_id=sr.correction_occurrence_id) THEN false
    -- Remove every payment the command replaced, then add its new payments in
    -- the order of the old ones. A rent correction can follow in the same command.
    WHEN e.kind='ips_payment' AND e.created_at=s.created_at AND e.id IN (SELECT reversal_id FROM swaps)
      AND (own_swap.replacement_id IS NOT NULL OR sr.correction_occurrence_id IS NOT NULL) THEN true
    WHEN e.kind='ips_payment' AND e.created_at=s.created_at AND other_swap.replacement_id IS NOT NULL
      AND own_swap.replacement_id IS NOT NULL THEN
      (other_swap.original_date,other_swap.original_created_at,other_swap.original_id)
       < (own_swap.original_date,own_swap.original_created_at,own_swap.original_id)
    -- No sequence is recorded for unrelated same-transaction commands. UUID
    -- order is not financial evidence; let the checked caller fail closed.
    WHEN e.created_at=s.created_at THEN NULL
    ELSE true
  END AS precedes
  FROM ordered_events e CROSS JOIN source s
  LEFT JOIN source_replay sr ON true
  LEFT JOIN events source_original ON source_original.kind='ips_payment' AND source_original.id=sr.original_settlement_id
  LEFT JOIN swaps own_swap ON own_swap.replacement_id=s.id
  LEFT JOIN swaps other_swap ON other_swap.replacement_id=e.id
), previous AS (
  SELECT coalesce(sum(amount) FILTER(WHERE precedes),0) AS amount,
    coalesce(bool_or(precedes IS NULL),false) AS ambiguous FROM decisions
), charge_history AS (
  -- Base charges can append to an issued header. Remove later additions;
  -- expense reversals remain separate signed adjustments, just as in the
  -- authoritative invoice balance view. Both carry statement-time stamps.
  SELECT coalesce((SELECT sum(l.amount) FROM public.tenant_invoice_lines l
    WHERE l.organization_id=s.organization_id AND l.invoice_id=s.invoice_id
      AND l.correction_occurrence_id IS NULL AND l.created_at>s.created_at),0) AS later_base,
    coalesce((SELECT sum(a.amount) FROM public.expense_customer_adjustments a
      WHERE a.organization_id=s.organization_id AND a.tenant_invoice_id=s.invoice_id
        AND a.responsibility='tenant' AND a.created_at<s.created_at),0) AS adjustment,
    EXISTS(SELECT 1 FROM correction_times c WHERE c.recorded_at=s.created_at
      AND c.id NOT IN(SELECT id FROM known_corrections)
      -- Proven descendants are after this receipt, never known-before totals.
      AND c.id NOT IN(SELECT id FROM later_corrections))
    OR EXISTS(SELECT 1 FROM public.tenant_invoice_lines l
      WHERE l.organization_id=s.organization_id AND l.invoice_id=s.invoice_id
        AND l.correction_occurrence_id IS NULL AND l.created_at=s.created_at
        AND l.id NOT IN(SELECT id FROM line_ancestry)
        -- A price change adds the parking before it saves any payment again.
        AND NOT (app_private.is_owner_parking_line(l.organization_id,l.line_type,l.finance_category_id,l.reversal_of_id)
          AND EXISTS(SELECT 1 FROM app_private.financial_idempotency_requests saved
            JOIN app_private.financial_idempotency_requests price ON price.organization_id=saved.organization_id
              AND price.operation='change_lease_price' AND price.created_at=saved.created_at
            JOIN public.tenant_invoices i ON i.organization_id=s.organization_id AND i.id=s.invoice_id
              AND i.lease_id::text=price.result_ids->>'leaseId'
            WHERE saved.organization_id=s.organization_id AND saved.operation='record_tenant_invoice_payment'
              AND saved.result_ids->>'paymentId'=s.id::text)))
    OR EXISTS(SELECT 1 FROM public.expense_customer_adjustments a
      WHERE a.organization_id=s.organization_id AND a.tenant_invoice_id=s.invoice_id
        AND a.responsibility='tenant' AND a.created_at=s.created_at) AS ambiguous
  FROM source s
)
SELECT (s.issued_total-charge_history.later_base+charge_history.adjustment
  +coalesce((SELECT sum(l.amount) FROM public.tenant_invoice_lines l
  WHERE l.organization_id=s.organization_id AND l.invoice_id=s.invoice_id
    AND l.correction_occurrence_id IN (SELECT id FROM known_corrections)),0))::numeric(20,2),
  previous.amount::numeric(20,2),previous.ambiguous OR charge_history.ambiguous
FROM source s CROSS JOIN previous CROSS JOIN charge_history;
$$;
REVOKE ALL ON FUNCTION app_private.tenant_receipt_historical_money(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
