-- Preparing an owner statement stopped when a cost was larger than the money
-- held for the owner on that day. Staff had to open the payment timing review
-- and move or cancel the deduction by hand. Do that step inside the draft with
-- the same audited command: pay the cost on the first later day of the month
-- with enough money, else leave it owed to IPS. The later cash job then pays it
-- from the next rent. The net owner balance does not change.
--
-- A later month also stopped when an earlier open month had changed, so an old
-- payout meant preparing every month by hand in order. Prepare them together.
BEGIN;
SET LOCAL search_path TO public, extensions;

DO $guard$
BEGIN
  IF encode(sha256(convert_to(replace(pg_get_functiondef(
    'public.prepare_pilot_owner_statement_draft(uuid,uuid,uuid,date,text)'::regprocedure),chr(13),''),'UTF8')),'hex')
    <> '492a44f780598a8237ab8979ab044b2f92b47c55db44e96f0d0beae3c4876875'
  THEN RAISE EXCEPTION 'Unexpected owner draft definition'; END IF;
END;
$guard$;

-- A payment canceled before it was taken moves no owner money. This now covers
-- a management fee payment as well as a cost payment.
CREATE OR REPLACE FUNCTION app_private.cancelled_pending_expense(cash owner_charge_cash_allocations)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT cash.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND cash.reversal_of_id IS NULL AND cash.amount>0 AND EXISTS (
      SELECT 1 FROM public.owner_charge_cash_allocations r
      JOIN public.owner_invoice_lines l ON l.organization_id=r.organization_id
        AND l.id=r.owner_invoice_line_id AND l.property_id=r.property_id AND l.source_type IN ('owner_expense','management_fee')
      WHERE r.organization_id=cash.organization_id AND r.property_id=cash.property_id
        AND r.owner_invoice_line_id=cash.owner_invoice_line_id AND r.reversal_of_id=cash.id
        AND r.allocation_date=cash.allocation_date AND r.amount=-cash.amount
    ) AND NOT EXISTS (
      SELECT 1 FROM public.owner_event_allocation_sets s
      JOIN public.owner_event_owner_allocations a ON a.organization_id=s.organization_id AND a.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=a.organization_id AND m.owner_event_owner_allocation_id=a.id
      WHERE s.organization_id=cash.organization_id AND s.source_type='owner_invoice_payment' AND s.source_line_id=cash.id
    );
$function$;

-- True when the deduction was moved or left owed. False when staff may not
-- correct it, so the caller keeps its original error.
CREATE FUNCTION app_private.move_short_owner_deduction(
  p_org uuid, p_property uuid, p_owner uuid, p_month_end date, p_allocation uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  item record;
  v_day date;
  v_reversal uuid;
BEGIN
  IF app_private.is_super_admin(p_org) IS NOT TRUE
    OR app_private.can_access_property(p_org,p_property,'finance.correct_records') IS NOT TRUE
    THEN RETURN false; END IF;
  SELECT c.allocation_date,c.amount,c.owner_invoice_line_id,l.source_type,l.source_id INTO item
  FROM public.owner_charge_cash_allocations c
  JOIN public.owner_invoice_lines l ON l.organization_id=c.organization_id AND l.id=c.owner_invoice_line_id
    AND l.source_type IN ('owner_expense','management_fee') AND l.reversal_of_id IS NULL
  WHERE c.organization_id=p_org AND c.property_id=p_property AND c.id=p_allocation
    AND c.reversal_of_id IS NULL AND c.amount>0;
  IF NOT FOUND THEN RETURN false; END IF;

  IF item.source_type='owner_expense' THEN
    SELECT min(m.event_date) INTO v_day
    FROM public.owner_component_movements m
    WHERE m.organization_id=p_org AND m.property_id=p_property AND m.owner_person_id=p_owner
      AND m.currency='USD' AND m.component='ips_held_owner_cash' AND m.signed_amount>0
      AND m.reversal_of_movement_id IS NULL AND m.event_date>item.allocation_date
      AND m.event_date<=least(p_month_end,app_private.rent_business_date(p_org))
      AND app_private.unused_owner_cash_on(p_org,p_property,p_owner,'USD',m.event_date)>=item.amount;

    IF v_day IS NOT NULL THEN
      BEGIN
        PERFORM public.correct_pending_expense_deduction_date(p_org,p_property,p_owner,p_allocation,
          item.allocation_date,item.amount,v_day,'Moved to the next money received while preparing the statement',
          'draft-short-move:'||p_allocation);
        RETURN true;
      EXCEPTION WHEN check_violation THEN
        -- Another use of that money comes first, or the cost is from an earlier
        -- month. Leave this cost owed instead.
        IF SQLERRM NOT IN ('insufficient_authoritative_held_cash','expense_timing_changed') THEN RAISE; END IF;
      END;
    END IF;
    BEGIN
      PERFORM public.correct_pending_expense_deduction_date(p_org,p_property,p_owner,p_allocation,
        item.allocation_date,item.amount,NULL,'Left owed to IPS while preparing the statement',
        'draft-short-owed:'||p_allocation);
      RETURN true;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM<>'expense_timing_changed' THEN RAISE; END IF;
    END;
  END IF;

  -- A fee, or part of an older cost that a later edit tried to pay. It was never
  -- taken from owner money, so cancel the payment and keep the charge owed.
  IF EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_org
      AND s.source_type='owner_invoice_payment' AND s.source_line_id=p_allocation)
    OR EXISTS (SELECT FROM public.owner_charge_cash_allocations r WHERE r.organization_id=p_org
      AND r.reversal_of_id=p_allocation)
    OR EXISTS (SELECT FROM public.owner_balance_periods b WHERE b.organization_id=p_org AND b.property_id=p_property
      AND b.owner_person_id=p_owner AND b.currency='USD' AND b.status='closed'
      AND b.month_start>=date_trunc('month',item.allocation_date)::date)
    THEN RETURN false; END IF;
  INSERT INTO public.owner_charge_cash_allocations(organization_id,property_id,owner_invoice_line_id,
    allocation_date,amount,created_by,reversal_of_id)
  VALUES(p_org,p_property,item.owner_invoice_line_id,item.allocation_date,-item.amount,auth.uid(),p_allocation)
  RETURNING id INTO v_reversal;
  PERFORM public.allocate_owner_event(p_org,'owner_invoice_payment',p_allocation,'draft-short-original:'||p_allocation);
  PERFORM public.allocate_owner_event(p_org,'reversal',v_reversal,'draft-short-reverse:'||v_reversal);
  IF item.source_type='management_fee' THEN
    UPDATE public.management_fee_occurrences fee
    SET settlement_status=CASE WHEN app_private.owner_invoice_line_outstanding(p_org,item.owner_invoice_line_id)<fee.amount
      THEN 'split' ELSE 'owner_due' END
    WHERE fee.organization_id=p_org AND fee.id=item.source_id;
  ELSE
    UPDATE public.ips_expense_responsibilities r
    SET held_cash_amount=r.held_cash_amount-item.amount, ips_advance_amount=r.ips_advance_amount+item.amount,
      updated_by=auth.uid()
    WHERE r.organization_id=p_org AND r.id=item.source_id;
  END IF;
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)
  VALUES(p_org,auth.uid(),'owner_invoice_line',item.owner_invoice_line_id,'left_owner_charge_owed',
    jsonb_build_object('allocationId',p_allocation,'reversalId',v_reversal,'date',item.allocation_date,'amount',item.amount));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION app_private.move_short_owner_deduction(uuid,uuid,uuid,date,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.prepare_pilot_owner_statement_draft(p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_month_start date, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  month_end date := (p_month_start + interval '1 month' - interval '1 day')::date;
  previous_month date := (p_month_start - interval '1 month')::date;
  source record;
  rematched uuid;
  rematch_used boolean := false;
  draft jsonb;
BEGIN
  IF p_organization_id IS DISTINCT FROM '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR auth.uid() IS NULL
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.close_periods') IS NOT TRUE
    OR app_private.can_access_property(p_organization_id,p_property_id,'finance.record_payments') IS NOT TRUE THEN
    RAISE EXCEPTION 'owner_balance_generation_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_month_start IS NULL OR extract(day FROM p_month_start)<>1 OR p_idempotency_key IS NULL
    OR length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023';
  END IF;
  IF p_month_start > date_trunc('month',now() AT TIME ZONE 'Asia/Phnom_Penh')::date OR EXISTS (
      SELECT 1 FROM app_private.financial_write_controls w WHERE w.organization_id=p_organization_id AND
        p_month_start < date_trunc('month',w.financial_start_date)::date
    ) THEN RAISE EXCEPTION 'owner_statement_draft_month_invalid' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.property_owners a WHERE a.organization_id=p_organization_id AND a.property_id=p_property_id
        AND a.person_id=p_owner_person_id AND a.archived_at IS NULL AND a.started_on<=month_end
        AND (a.ended_on IS NULL OR a.ended_on>=p_month_start)
    ) THEN RAISE EXCEPTION 'owner_statement_draft_scope_invalid' USING ERRCODE='22023'; END IF;
  -- Bring changed earlier months up to date first, oldest first, so their locks
  -- are taken in date order. A closed earlier month still has to be reopened.
  -- The earlier month can wait itself on a month before it.
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
      AND p.property_id=p_property_id AND p.owner_person_id=p_owner_person_id AND p.currency='USD'
      AND p.month_start=previous_month AND p.status<>'closed'
      AND (p.status<>'ready' OR EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
        p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start)->'blockers') b
        WHERE b->>'code'='earlier_dependent_period_stale')))
    AND NOT EXISTS (SELECT 1 FROM app_private.financial_write_controls w WHERE w.organization_id=p_organization_id
      AND previous_month<date_trunc('month',w.financial_start_date)::date) THEN
    PERFORM public.prepare_pilot_owner_statement_draft(p_organization_id,p_property_id,p_owner_person_id,
      previous_month,md5(p_idempotency_key)||':'||previous_month);
  END IF;
  PERFORM app_private.lock_property_financial_month(p_organization_id,p_property_id,'USD',p_month_start);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods p WHERE p.organization_id=p_organization_id
      AND p.property_id=p_property_id AND p.owner_person_id=p_owner_person_id AND p.currency='USD'
      AND p.month_start=p_month_start AND p.status='closed') THEN
    RAISE EXCEPTION 'owner_balance_period_closed' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.build_owner_close_readiness(
      p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start)->'blockers') b
    WHERE b->>'code'='earlier_dependent_period_stale') THEN
    RAISE EXCEPTION 'owner_statement_draft_earlier_month_unresolved' USING ERRCODE='23514';
  END IF;
  LOOP
    -- Match the funding order in prepare_owner_distribution_sources. Reread the
    -- queue after each allocation so newly eligible reversals keep their date.
    SELECT q.source_type,q.source_line_id INTO source
    FROM public.get_owner_event_allocation_queue(p_organization_id,p_property_id,'USD',p_month_start,month_end) q
    WHERE q.allocation_state='pending' AND q.allocation_set_id IS NULL
    ORDER BY q.event_date, CASE
      WHEN q.source_type IN ('management_fee_occurrence','owner_paid_cost') THEN 0
      WHEN q.source_type IN ('tenant_rent_receipt','owner_contribution','owner_direct_rent_receipt','security_deposit_receipt') THEN 1
      WHEN q.source_type='reversal' THEN 2
      WHEN q.source_type='owner_invoice_payment' THEN 3
      ELSE 4 END, q.source_type,q.source_line_id
    LIMIT 1;
    EXIT WHEN NOT FOUND;
    BEGIN
      PERFORM public.allocate_owner_event(p_organization_id,source.source_type,source.source_line_id,
        'owner-draft:' || auth.uid()::text || ':' || source.source_type || ':' || source.source_line_id::text);
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM<>'insufficient_authoritative_held_cash' OR source.source_type<>'owner_invoice_payment'
        THEN RAISE; END IF;
      IF NOT rematch_used THEN
        rematched:=app_private.requeue_dated_owner_deduction(
          p_organization_id,p_property_id,p_owner_person_id,p_month_start,source.source_line_id);
        IF rematched IS NOT NULL THEN rematch_used:=true; CONTINUE; END IF;
      END IF;
      IF NOT app_private.move_short_owner_deduction(
        p_organization_id,p_property_id,p_owner_person_id,month_end,source.source_line_id) THEN RAISE; END IF;
      -- The rematched deduction itself was short, so it is no longer paid here.
      IF source.source_line_id=rematched THEN rematched:=NULL; END IF;
      CONTINUE;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_organization_id
        AND s.property_id=p_property_id AND s.source_type=source.source_type AND s.source_line_id=source.source_line_id) THEN
      RAISE EXCEPTION 'owner_statement_draft_source_unresolved' USING ERRCODE='23514';
    END IF;
  END LOOP;
  draft:=public.generate_owner_balance_period(p_organization_id,p_property_id,p_owner_person_id,'USD',p_month_start,p_idempotency_key);
  IF rematched IS NOT NULL AND (draft->>'status' IS DISTINCT FROM 'ready'
    OR NOT EXISTS (SELECT FROM public.owner_event_allocation_sets s
      JOIN public.owner_event_owner_allocations a ON a.organization_id=s.organization_id AND a.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=a.organization_id AND m.owner_event_owner_allocation_id=a.id
      WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id AND a.owner_person_id=p_owner_person_id
        AND s.source_type='owner_invoice_payment' AND s.source_line_id=rematched
        AND m.component='ips_held_owner_cash' AND m.signed_amount=s.gross_signed_amount AND m.signed_amount<0)
    OR EXISTS (SELECT FROM public.get_owner_event_allocation_queue(
       p_organization_id,p_property_id,'USD',p_month_start,month_end) q WHERE q.allocation_state<>'allocated')) THEN
    RAISE EXCEPTION 'owner_statement_draft_source_unresolved' USING ERRCODE='23514';
  END IF;
  RETURN draft;
END; $function$;

COMMIT;
