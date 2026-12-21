BEGIN;

-- A same-day retention canceled before credit has no owner movement.
-- Keep the existing exact rent split exception and all original filters on
-- the pair (deposit, property, date, amount, currency, flag, no allocation).
-- Never omit the receipt, refund, a linked rent application or a live credit.
DO $queue$
DECLARE
  def text:=replace(pg_get_functiondef(
    'app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)'::regprocedure),chr(13),'');
  needle text:=$old$          AND app_private.is_confirmed_rent_split(flag.organization_id,flag.id)$old$;
BEGIN
  IF encode(sha256(convert_to(def,'UTF8')),'hex')<>'6e66c18b9ab6ac7564d7622b9aafa0c8746b2f38576d509a7534d717a424f337'
    OR cardinality(string_to_array(def,needle))<>2 THEN
    RAISE EXCEPTION 'Unexpected owner allocation queue predecessor';
  END IF;
  EXECUTE replace(def,needle,$new$          AND (app_private.is_confirmed_rent_split(flag.organization_id,flag.id) OR (
            retained.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
            AND flag.property_id=retained.property_id AND flag.booked_date=retained.event_date
            AND retained.amount>0 AND retained.currency='USD'
            AND event.liability_account_id IS NOT DISTINCT FROM retained.liability_account_id
            AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets posted
              WHERE posted.organization_id=retained.organization_id AND posted.source_line_id=event.id)
            AND NOT EXISTS (SELECT FROM public.deposit_rent_applications paid
              WHERE paid.organization_id=retained.organization_id AND paid.deposit_event_id IN (retained.id,event.id))
            AND NOT EXISTS (SELECT FROM public.lease_deposit_events other
              WHERE other.organization_id=retained.organization_id AND other.reversal_of_id=retained.id AND other.id<>event.id)
          ))$new$);
END;
$queue$;

-- Preserve the audited single-expense command, including its write guard,
-- idempotency, vendor and ownership checks, reversal history, reserved cash
-- check and balanced movement assertions. A carry is allowed only to the
-- first posted rent date of the immediately following open month.
DO $carry$
DECLARE
  def text:=replace(pg_get_functiondef(
    'public.correct_pending_expense_deduction_date(uuid,uuid,uuid,uuid,date,numeric,date,text,text)'::regprocedure),chr(13),'');
  patch record;
BEGIN
  IF encode(sha256(convert_to(def,'UTF8')),'hex')<>'e123ccea465df19e786addb3a78b849564e9787af44d4a07fabbc11530cc4666' THEN
    RAISE EXCEPTION 'Unexpected expense timing predecessor';
  END IF;
  FOR patch IN SELECT * FROM (VALUES
    ($a$  today date;$a$,
     $b$  next_start date:=(target_month+interval '1 month')::date;
  today date;$b$),
    ($a$OR date_trunc('month',p_new_date)::date<>target_month$a$,
     $b$OR p_new_date<target_month OR p_new_date>=next_start+interval '1 month'$b$),
    ($a$  PERFORM app_private.lock_open_property_financial_month(org,prop,'USD',target_month);$a$,
     $b$  IF p_new_date>=next_start THEN
    PERFORM app_private.lock_financial_month_scope(org,branch,next_start);
  END IF;
  PERFORM app_private.lock_open_property_financial_month(org,prop,'USD',target_month);
  IF p_new_date>=next_start THEN
    PERFORM app_private.lock_open_property_financial_month(org,prop,'USD',next_start);
  END IF;$b$),
    ($a$  IF p_new_date IS NOT NULL THEN
    balance:=public.get_owner_available_withdrawal$a$,
     $b$  IF p_new_date>=next_start THEN
    IF EXISTS (SELECT FROM public.property_owners po WHERE po.organization_id=org AND po.property_id=prop
        AND po.archived_at IS NULL AND po.started_on<=p_new_date
        AND (po.ended_on IS NULL OR po.ended_on>p_original_date)
        AND (po.person_id<>p_owner_person_id OR po.started_on>p_original_date
          OR po.ended_on<=p_new_date OR po.ownership_percent<>100)) THEN
      RAISE EXCEPTION 'expense_timing_owner_changed' USING ERRCODE='23514';
    END IF;
    IF p_new_date IS DISTINCT FROM (
      SELECT min(m.event_date) FROM public.owner_component_movements m
      JOIN public.owner_event_owner_allocations o ON o.organization_id=m.organization_id
        AND o.id=m.owner_event_owner_allocation_id AND o.owner_person_id=p_owner_person_id
      JOIN public.owner_event_allocation_sets a ON a.organization_id=o.organization_id
        AND a.id=o.allocation_set_id AND a.source_type='tenant_rent_receipt' AND a.property_id=prop
      WHERE m.organization_id=org AND m.property_id=prop AND m.owner_person_id=p_owner_person_id
        AND m.currency='USD' AND m.component='ips_held_owner_cash' AND m.signed_amount>0
        AND m.event_date BETWEEN next_start AND p_new_date AND m.reversal_of_movement_id IS NULL
        AND NOT EXISTS (SELECT FROM public.owner_component_movements rev
          WHERE rev.organization_id=org AND rev.reversal_of_movement_id=m.id)
        AND NOT EXISTS (SELECT FROM public.tenant_invoice_payment_allocations rev
          WHERE rev.organization_id=org AND rev.reversal_of_allocation_id=a.source_line_id)
    ) THEN RAISE EXCEPTION 'expense_timing_invalid' USING ERRCODE='22023'; END IF;
    balance:=public.get_owner_available_withdrawal(org,prop,p_owner_person_id,'USD',next_start-1);
    IF (balance->>'authoritative_held_cash')::numeric IS NULL
      OR (balance->>'authoritative_held_cash')::numeric>=p_amount THEN
      RAISE EXCEPTION 'expense_timing_prior_cash' USING ERRCODE='23514';
    END IF;
    -- FIFO uses the oldest unreserved rent first. When this owner has
    -- prior cash, finish the earlier pending debits before consuming any
    -- of it. With zero cash, multiple unfunded bills can safely follow the
    -- same new receipt. Ignore fully canceled pairs and this bill itself.
    IF (balance->>'authoritative_held_cash')::numeric>0 AND EXISTS (
      SELECT FROM public.owner_charge_cash_allocations c
      JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
      JOIN public.owner_invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id
      WHERE c.organization_id=org AND c.property_id=prop AND c.id<>p_allocation_id
        AND i.owner_person_id=p_owner_person_id AND i.currency='USD'
        AND c.reversal_of_id IS NULL AND c.amount>0 AND app_private.owner_fee_cash_event_date(c)<next_start
        AND NOT EXISTS (SELECT FROM public.owner_charge_cash_allocations r
          WHERE r.organization_id=c.organization_id AND r.reversal_of_id=c.id AND r.amount=-c.amount)
        AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets done
          WHERE done.organization_id=c.organization_id AND done.source_type='owner_invoice_payment'
            AND done.source_line_id=c.id)
    ) THEN RAISE EXCEPTION 'expense_timing_prior_cash' USING ERRCODE='23514'; END IF;
  END IF;
  IF p_new_date IS NOT NULL THEN
    balance:=public.get_owner_available_withdrawal$b$)
  ) AS changes(needle,replacement)
  LOOP
    IF cardinality(string_to_array(def,patch.needle))<>2 THEN RAISE EXCEPTION 'Expense timing anchor changed'; END IF;
    def:=replace(def,patch.needle,patch.replacement);
  END LOOP;
  EXECUTE def;
END;
$carry$;

-- A bill and its later replacement are both in this open month, but the
-- rent reserved by the replacement can be unspent prior-month rent. Only
-- the two in-month deductions are rematched. Never reopen a closed period.
DO $rematch$
DECLARE
  def text:=replace(pg_get_functiondef(
    'app_private.requeue_dated_owner_deduction(uuid,uuid,uuid,date,uuid)'::regprocedure),chr(13),'');
  needle text:='AND rent.event_date BETWEEN p_month AND earlier)';
BEGIN
  IF encode(sha256(convert_to(def,'UTF8')),'hex')<>'c5fec192e1e7e6060dfe517906c3d07a4498343c39056ded09d2a13fd82912a8'
    OR cardinality(string_to_array(def,needle))<>2 THEN
    RAISE EXCEPTION 'Unexpected dated deduction predecessor';
  END IF;
  EXECUTE replace(def,needle,$new$AND rent.event_date BETWEEN (p_month-interval '1 month')::date AND earlier
        AND (rent.event_date>=p_month OR (
          NOT EXISTS (SELECT FROM public.owner_balance_periods b WHERE b.organization_id=p_org
            AND b.property_id=p_property AND b.owner_person_id=p_owner AND b.currency='USD'
            AND b.month_start=rent.month_start AND (b.status='closed' OR b.closed_revision_id IS NOT NULL))
          AND NOT EXISTS (SELECT FROM public.owner_close_series s WHERE s.organization_id=p_org
            AND s.property_id=p_property AND s.owner_person_id=p_owner AND s.currency='USD'
            AND s.month_start=rent.month_start AND s.current_closed_revision_id IS NOT NULL)
        )))$new$);
END;
$rematch$;

COMMIT;
