BEGIN;

-- Only the preview plan changes. The same locked, idempotent save still
-- reverses the exact deduction, replaces it on the same day and reserves
-- the replacement from real sources. It never creates a tenant receipt.
DO $migration$
DECLARE
  definition text := replace(pg_get_functiondef(
    'app_private.pilot_held_fee_plan(public.management_fee_occurrences,numeric,date)'::regprocedure),chr(13),'');
  patch record;
BEGIN
  IF encode(extensions.digest(definition,'sha256'),'hex') <> '103672e49e73455907f999c70e5b0b7ffbdbd9e579cde2a06659dd563da1cc6a' THEN
    RAISE EXCEPTION 'Unexpected held fee plan predecessor';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ('  min_balance numeric;', $new$  min_balance numeric;
  spendable numeric;
  funding_hash text;
  property_cash numeric;
  insufficient CONSTANT jsonb := '{"blocker":"management_fee_held_insufficient_cash"}';$new$),
    ($old$  IF target > fee.amount THEN RETURN '{"blocker":"management_fee_held_increase"}'; END IF;$old$, ''),
    ('    UNION ALL SELECT cash.allocation_date,0', $new$    UNION ALL
    -- Imported deductions can already be spent without having an owner
    -- movement yet. Reserve the other outstanding ones on their actual dates.
    SELECT a.allocation_date,-a.amount
    FROM public.owner_charge_cash_allocations a
    JOIN public.owner_invoice_lines l ON l.organization_id=a.organization_id AND l.id=a.owner_invoice_line_id
    JOIN public.owner_invoices b ON b.organization_id=l.organization_id AND b.id=l.invoice_id
    WHERE target>fee.amount AND a.organization_id=fee.organization_id AND a.property_id=fee.property_id
      AND a.id<>cash.id AND a.reversal_of_id IS NULL AND b.owner_person_id=bill.owner_person_id AND b.currency=fee.currency
      AND NOT EXISTS (SELECT 1 FROM public.owner_charge_cash_allocations r
        WHERE r.organization_id=a.organization_id AND r.reversal_of_id=a.id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
        WHERE s.organization_id=a.organization_id AND s.source_type='owner_invoice_payment' AND s.source_line_id=a.id)
    UNION ALL SELECT cash.allocation_date,0$new$),
    ($old$  IF min_balance < (CASE WHEN assigned.id IS NULL THEN cash.amount ELSE 0 END) THEN RETURN review; END IF;$old$,
     $new$  IF target > fee.amount THEN
    -- Assigned cash is already in the balance. An unassigned fee will
    -- consume the original, release it and consume the full replacement.
    property_cash := app_private.property_held_cash_balance(fee.organization_id,fee.property_id);
    IF min_balance < target - (CASE WHEN assigned.id IS NULL THEN 0 ELSE cash.amount END)
       OR property_cash < target - cash.amount THEN
      RETURN insufficient;
    END IF;

    -- Mirror consume_owner_held_cash as of the deduction. A positive
    -- balance alone is insufficient: later consumers can reserve older
    -- receipts. Only this deduction's own reservation will be released.
    WITH sources AS (
      SELECT e.id,true AS opening,e.signed_amount
      FROM public.owner_opening_balance_entries e
      WHERE e.organization_id=fee.organization_id AND e.property_id=fee.property_id
        AND e.owner_person_id=bill.owner_person_id AND e.currency=fee.currency
        AND e.component='ips_held_owner_cash' AND e.effective_date<=cash.allocation_date AND e.signed_amount>0
        AND NOT EXISTS (SELECT 1 FROM public.owner_opening_balance_entries r
          WHERE r.organization_id=e.organization_id AND r.reversal_of_entry_id=e.id)
      UNION ALL
      SELECT m.id,false,m.signed_amount
      FROM public.owner_component_movements m
      WHERE m.organization_id=fee.organization_id AND m.property_id=fee.property_id
        AND m.owner_person_id=bill.owner_person_id AND m.currency=fee.currency
        AND m.component='ips_held_owner_cash' AND m.event_date<=cash.allocation_date AND m.signed_amount>0
        AND m.reversal_of_movement_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements r
          WHERE r.organization_id=m.organization_id AND r.reversal_of_movement_id=m.id)
        AND NOT EXISTS (SELECT 1 FROM app_private.owner_contribution_opening_transfers t
          WHERE t.organization_id=m.organization_id AND t.movement_id=m.id)
    ), available AS (
      SELECT s.id,s.opening,s.signed_amount-coalesce((
        SELECT sum(c.consumed_amount)
        FROM app_private.owner_carryover_cash_reservations c
        WHERE c.organization_id=fee.organization_id
          AND (CASE WHEN s.opening THEN c.source_opening_entry_id ELSE c.source_movement_id END)=s.id
          AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements r
            WHERE r.organization_id=c.organization_id AND r.reversal_of_movement_id=c.consumer_movement_id)
          AND NOT EXISTS (
            SELECT 1 FROM public.owner_component_movements m
            JOIN public.owner_event_owner_allocations o
              ON o.organization_id=m.organization_id AND o.id=m.owner_event_owner_allocation_id
            WHERE m.organization_id=c.organization_id AND m.id=c.consumer_movement_id
              AND o.allocation_set_id=assigned.id AND m.component='ips_held_owner_cash'
              AND m.owner_person_id=bill.owner_person_id AND m.signed_amount=-cash.amount)
      ),0) AS unreserved FROM sources s
    )
    SELECT coalesce(sum(greatest(a.unreserved,0)),0),
      app_private.canonical_financial_payload_hash(jsonb_build_object(
        'sources',jsonb_agg(to_jsonb(a) ORDER BY a.opening,a.id),'propertyCash',property_cash,'minimum',min_balance))
    INTO spendable,funding_hash FROM available a;
    IF spendable < target THEN RETURN insufficient; END IF;
  ELSIF min_balance < (CASE WHEN assigned.id IS NULL THEN cash.amount ELSE 0 END) THEN
    RETURN review;
  END IF;$new$),
    ($old$    'bill',to_jsonb(bill),$old$, $new$    'funding',funding_hash,'bill',to_jsonb(bill),$new$)
  ) AS edits(anchor,replacement) LOOP
    IF cardinality(string_to_array(definition,patch.anchor)) <> 2 THEN
      RAISE EXCEPTION 'Unexpected held fee plan anchor: %',patch.anchor;
    END IF;
    definition := replace(definition,patch.anchor,patch.replacement);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

COMMIT;
