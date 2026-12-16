BEGIN;

-- This is an owner subledger transfer, never a second bank receipt. The
-- existing unique (organization_id, source_type, source_line_id) key makes
-- the retained event the permanent identity, even if staff reopen a flag.
ALTER TABLE public.owner_event_allocation_sets
  DROP CONSTRAINT owner_event_allocation_sets_source_type_check,
  ADD CONSTRAINT owner_event_allocation_sets_source_type_check CHECK (source_type IN (
    'tenant_rent_receipt','owner_direct_rent_receipt','management_fee_occurrence',
    'owner_paid_cost','owner_invoice_payment','owner_contribution','owner_reimbursement',
    'owner_distribution','security_deposit_receipt','security_deposit_refund',
    'owner_component_transfer','owner_close_correction','reversal','deposit_rent_application',
    'retained_deposit_owner_credit'
  ));

-- Bind the official source to immutable event facts and its original unit.
-- Later edits to a person's display name must not invalidate a statement.
CREATE FUNCTION app_private.retained_credit_source_hash(
  p_event public.lease_deposit_events, p_unit uuid, p_owner uuid
) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT app_private.canonical_financial_payload_hash(jsonb_build_object(
    'type','retained_deposit_owner_credit','event',p_event.id,'deposit',p_event.lease_deposit_id,
    'org',p_event.organization_id,'property',p_event.property_id,'unit',p_unit,'owner',p_owner,
    'date',p_event.event_date,'currency',p_event.currency,'amount',p_event.amount
  ));
$$;
REVOKE ALL ON FUNCTION app_private.retained_credit_source_hash(public.lease_deposit_events,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Only *posted* credits can be resolved. In particular, Prepare draft and
-- allocate_owner_event cannot turn an unverified retention into income.
ALTER FUNCTION app_private.resolve_owner_event_source(uuid,text,uuid)
  RENAME TO resolve_owner_event_source_before_retained_credit;
CREATE FUNCTION app_private.resolve_owner_event_source(
  p_organization_id uuid,p_source_type text,p_source_line_id uuid
) RETURNS TABLE(source_id uuid,property_id uuid,currency public.currency_code,event_date date,
  gross_signed_amount numeric,allocation_basis text,explicit_owner_person_id uuid,
  component public.owner_balance_component,activity_only boolean,source_fingerprint text,
  reversal_of_allocation_set_id uuid)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF btrim(p_source_type)='retained_deposit_owner_credit' THEN
    RETURN QUERY
      SELECT e.id,e.property_id,e.currency,e.event_date,e.amount,'explicit_owner'::text,
        s.explicit_owner_person_id,NULL::public.owner_balance_component,false,
        app_private.retained_credit_source_hash(e,l.unit_id,s.explicit_owner_person_id),NULL::uuid
      FROM public.owner_event_allocation_sets s
      JOIN public.lease_deposit_events e ON e.organization_id=s.organization_id AND e.id=s.source_line_id
      JOIN public.lease_deposits d ON d.organization_id=e.organization_id AND d.id=e.lease_deposit_id
      JOIN public.leases l ON l.organization_id=d.organization_id AND l.id=d.lease_id AND l.property_id=s.property_id
      WHERE s.organization_id=p_organization_id AND s.source_type='retained_deposit_owner_credit'
        AND s.source_line_id=p_source_line_id AND s.source_id=e.id AND e.event_type='retained'
        AND e.property_id=s.property_id AND e.event_date=s.event_date AND e.currency=s.currency
        AND e.amount=s.gross_signed_amount AND e.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events r WHERE r.reversal_of_id=e.id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Retained deposit credit source missing' USING ERRCODE='23514';
    END IF;
  ELSE
    RETURN QUERY SELECT * FROM app_private.resolve_owner_event_source_before_retained_credit(
      p_organization_id,p_source_type,p_source_line_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_private.resolve_owner_event_source(uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION app_private.owner_statement_source_description(uuid,uuid)
  RENAME TO owner_statement_source_description_before_retained_credit;
CREATE FUNCTION app_private.owner_statement_source_description(p_org uuid,p_set uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_org
    AND s.id=p_set AND s.source_type='retained_deposit_owner_credit') THEN
    RETURN 'Retained deposit credited to owner';
  END IF;
  RETURN app_private.owner_statement_source_description_before_retained_credit(p_org,p_set);
END;
$$;
REVOKE ALL ON FUNCTION app_private.owner_statement_source_description(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Include posted credits in close checks, statement input hashes and stale
-- detection. Preserve the installed queue's historical reversal handling.
DO $queue$
DECLARE
  definition text := pg_get_functiondef(
    'app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)'::regprocedure);
  anchor text := 'SELECT ''deposit_rent_application'', application.id';
BEGIN
  IF regexp_count(definition,anchor,1,'q') <> 1 THEN
    RAISE EXCEPTION 'Unexpected deposit source queue definition';
  END IF;
  EXECUTE replace(definition,anchor,$credit$SELECT 'retained_deposit_owner_credit', credit.source_line_id
    FROM public.owner_event_allocation_sets credit
    WHERE credit.organization_id=p_organization_id AND credit.property_id=p_property_id
      AND credit.currency=p_currency AND credit.source_type='retained_deposit_owner_credit'
      AND credit.event_date BETWEEN p_period_start AND p_period_end
    UNION ALL
    $credit$ || anchor);
END;
$queue$;

-- Resolve the source entirely on the server. A flag, including its free
-- text, never supplies the beneficiary or amount. No monetary writes here.
CREATE FUNCTION app_private.preview_retained_deposit_credit(p_organization_id uuid,p_flag_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  f public.finance_entry_flags%ROWTYPE;
  e public.lease_deposit_events%ROWTYPE;
  receipt public.lease_deposit_events%ROWTYPE;
  beneficiary public.property_owners%ROWTYPE;
  owner_name text;
  unit_label text;
  fingerprint text;
BEGIN
  SELECT * INTO f FROM public.finance_entry_flags
    WHERE organization_id=p_organization_id AND id=p_flag_id;
  PERFORM app_private.deposit_rent_authorize(p_organization_id,f.property_id,'finance.record_payments');
  IF f.status<>'open' OR f.source_type<>'lease_deposit_event' OR f.day_unknown THEN
    RAISE EXCEPTION 'Open deposit question with confirmed date required' USING ERRCODE='23514';
  END IF;
  SELECT * INTO e FROM public.lease_deposit_events
    WHERE organization_id=f.organization_id AND property_id=f.property_id AND id=f.source_id
      AND event_type='retained' AND event_date=f.booked_date AND reversal_of_id IS NULL
      AND amount>0 AND amount<'Infinity'::numeric AND currency='USD';
  IF NOT FOUND OR e.event_date>(now() AT TIME ZONE 'Asia/Phnom_Penh')::date THEN
    RAISE EXCEPTION 'Invalid retained deposit' USING ERRCODE='23514';
  END IF;
  SELECT u.unit_number INTO unit_label
  FROM public.lease_deposits d
  JOIN public.leases l ON l.organization_id=d.organization_id AND l.id=d.lease_id
  JOIN public.properties p ON p.organization_id=l.organization_id AND p.id=l.property_id
  JOIN public.units u ON u.organization_id=p.organization_id AND u.property_id=p.id AND u.id=l.unit_id
  WHERE d.id=e.lease_deposit_id AND d.organization_id=f.organization_id AND d.currency=e.currency
    AND p.id=f.property_id AND u.id=f.unit_id AND l.archived_at IS NULL AND p.archived_at IS NULL
    AND u.archived_at IS NULL AND l.status='ended' AND d.status='forfeited'
    -- An imported remainder can look fully settled when the refund and rent
    -- split have not been recorded. Never treat it as a full forfeiture.
    AND d.amount=e.amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'Check the lease and unit' USING ERRCODE='23514'; END IF;

  -- Only a fully retained, single-receipt settlement. Partial refunds,
  -- applications to rent, owner-held money and split receipts require review.
  SELECT * INTO receipt FROM public.lease_deposit_events r
  WHERE r.organization_id=e.organization_id AND r.lease_deposit_id=e.lease_deposit_id
    AND r.property_id=e.property_id AND r.currency=e.currency AND r.event_type='received'
    AND r.amount=e.amount AND r.event_date<=e.event_date
    AND r.liability_account_id IS NOT DISTINCT FROM e.liability_account_id AND r.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events x WHERE x.reversal_of_id=r.id);
  IF NOT FOUND OR app_private.deposit_rent_held(f.organization_id,e.lease_deposit_id)<>0
    OR EXISTS (SELECT 1 FROM public.lease_deposit_events x WHERE x.reversal_of_id=e.id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_events x
      WHERE x.organization_id=f.organization_id AND x.lease_deposit_id=e.lease_deposit_id
        AND x.id NOT IN (receipt.id,e.id) AND x.reversal_of_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events r WHERE r.reversal_of_id=x.id))
    OR EXISTS (SELECT 1 FROM public.deposit_rent_custody_confirmations c
      WHERE c.organization_id=f.organization_id AND c.lease_deposit_id=e.lease_deposit_id AND c.custodian<>'ips')
    OR EXISTS (SELECT 1 FROM public.deposit_rent_applications a WHERE a.organization_id=f.organization_id
      AND a.lease_deposit_id=e.lease_deposit_id) THEN
    RAISE EXCEPTION 'Deposit requires reconciliation' USING ERRCODE='23514';
  END IF;

  SELECT * INTO beneficiary FROM public.property_owners o
  WHERE o.organization_id=f.organization_id AND o.property_id=f.property_id AND o.archived_at IS NULL
    AND o.started_on<=receipt.event_date AND (o.ended_on IS NULL OR o.ended_on>e.event_date)
    AND o.ownership_percent=100;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.property_owners o WHERE o.organization_id=f.organization_id
    AND o.property_id=f.property_id AND o.id<>beneficiary.id AND o.started_on<=e.event_date
    AND (o.ended_on IS NULL OR o.ended_on>receipt.event_date)) THEN
    RAISE EXCEPTION 'One unchanged owner required' USING ERRCODE='23514';
  END IF;
  SELECT p.display_name INTO owner_name FROM public.people p
    JOIN public.person_roles r ON r.organization_id=p.organization_id AND r.person_id=p.id
    WHERE p.organization_id=f.organization_id AND p.id=beneficiary.person_id AND p.archived_at IS NULL
      AND r.archived_at IS NULL AND r.role='owner' AND r.status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active owner required' USING ERRCODE='23514'; END IF;

  -- Legacy manual credits may predate the retention or lack a unit. Rent
  -- with the same amount is not an owner contribution.
  IF EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=f.organization_id
        AND s.source_type='retained_deposit_owner_credit' AND s.source_line_id=e.id)
    OR EXISTS (SELECT 1 FROM public.owner_cash_events c WHERE c.organization_id=f.organization_id
        AND c.property_id=f.property_id AND (c.unit_id=f.unit_id OR c.unit_id IS NULL)
        AND c.currency=e.currency AND c.event_type='owner_contribution' AND c.reversal_of_id IS NULL
        AND (c.amount=e.amount OR concat_ws(' ',c.reason,c.reference) ILIKE '%deposit%')
        AND NOT EXISTS (SELECT 1 FROM public.owner_cash_events rev WHERE rev.reversal_of_id=c.id))
    OR EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
      JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE s.organization_id=f.organization_id AND s.property_id=f.property_id AND s.currency=e.currency
        AND s.source_type='owner_close_correction' AND o.owner_person_id=beneficiary.person_id
        AND m.component='ips_held_owner_cash' AND m.signed_amount=e.amount
        AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements rev WHERE rev.reversal_of_movement_id=m.id))
  THEN RAISE EXCEPTION 'Possible existing deposit credit' USING ERRCODE='23505'; END IF;

  fingerprint:=app_private.canonical_financial_payload_hash(jsonb_build_object(
    'source',app_private.retained_credit_source_hash(e,f.unit_id,beneficiary.person_id),
    'receipt',receipt.id,'receiptDate',receipt.event_date,'flag',f.id,'note',f.note,
    'ownerAssignment',beneficiary.id,'ownerName',owner_name,'unitLabel',unit_label));
  RETURN jsonb_build_object('owner_name',owner_name,'owner_person_id',beneficiary.person_id,
    'unit_label',unit_label,'amount',e.amount,'event_date',e.event_date,'currency',e.currency,
    'fingerprint',fingerprint);
END;
$$;

CREATE FUNCTION app_private.apply_retained_deposit_to_owner(
  p_organization_id uuid,p_flag_id uuid,p_fingerprint text,p_verified boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  f public.finance_entry_flags%ROWTYPE;
  e public.lease_deposit_events%ROWTYPE;
  receipt public.lease_deposit_events%ROWTYPE;
  beneficiary public.property_owners%ROWTYPE;
  prior public.owner_event_allocation_sets%ROWTYPE;
  actor uuid := auth.uid();
  proposed jsonb;
  owner_id uuid;
  roster_hash text;
  set_id uuid;
  line_id uuid;
  old_context text := current_setting('app.owner_balance_write_context',true);
  lease_id uuid;
  received_set_id uuid;
  request_hash text;
BEGIN
  SELECT * INTO f FROM public.finance_entry_flags
    WHERE organization_id=p_organization_id AND id=p_flag_id;
  PERFORM app_private.deposit_rent_authorize(p_organization_id,f.property_id,'finance.record_payments');
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  IF p_verified IS NOT TRUE OR f.source_type<>'lease_deposit_event' THEN
    RAISE EXCEPTION 'Verify the retained deposit first' USING ERRCODE='23514';
  END IF;
  IF p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Preview required' USING ERRCODE='40001';
  END IF;
  request_hash:=app_private.canonical_financial_payload_hash(jsonb_build_object(
    'flag',f.id,'verified',true,'preview',p_fingerprint));
  -- Serialize two confirmation clicks before reading the saved receipt.
  -- An exact retry is a read, even if the flag is now closed.
  SELECT * INTO STRICT f FROM public.finance_entry_flags
    WHERE organization_id=p_organization_id AND id=p_flag_id FOR UPDATE;
  SELECT * INTO prior FROM public.owner_event_allocation_sets s
    WHERE s.organization_id=f.organization_id AND s.source_type='retained_deposit_owner_credit'
      AND s.source_line_id=f.source_id;
  IF FOUND THEN
    IF prior.command_payload_hash=request_hash THEN RETURN prior.id; END IF;
    RAISE EXCEPTION 'Already credited' USING ERRCODE='23505';
  END IF;

  proposed:=app_private.preview_retained_deposit_credit(p_organization_id,p_flag_id);
  IF proposed->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN
    RAISE EXCEPTION 'Deposit preview changed' USING ERRCODE='40001';
  END IF;
  owner_id:=(proposed->>'owner_person_id')::uuid;
  SELECT * INTO STRICT e FROM public.lease_deposit_events WHERE organization_id=f.organization_id AND id=f.source_id;
  SELECT * INTO STRICT receipt FROM public.lease_deposit_events r
    WHERE r.organization_id=f.organization_id AND r.lease_deposit_id=e.lease_deposit_id
      AND r.event_type='received' AND r.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events x WHERE x.reversal_of_id=r.id);

  -- Take both months chronologically before the deposit and owner locks.
  -- A previously allocated, closed receipt needs no historical write.
  SELECT s.id INTO received_set_id FROM public.owner_event_allocation_sets s
    WHERE s.organization_id=f.organization_id AND s.source_type='security_deposit_receipt'
      AND s.source_line_id=receipt.id;
  IF received_set_id IS NULL THEN
    PERFORM app_private.lock_open_property_financial_month(f.organization_id,f.property_id,e.currency,receipt.event_date);
  END IF;
  PERFORM app_private.lock_open_property_financial_month(f.organization_id,f.property_id,e.currency,e.event_date);
  SELECT d.lease_id INTO STRICT lease_id FROM public.lease_deposits d
    WHERE d.organization_id=f.organization_id AND d.id=e.lease_deposit_id FOR UPDATE;
  PERFORM 1 FROM public.leases l WHERE l.organization_id=f.organization_id AND l.id=lease_id FOR SHARE;
  PERFORM app_private.lock_owner_opening_roster_inputs(f.organization_id,f.property_id,e.event_date);
  PERFORM app_private.lock_owner_balance_mutation(f.organization_id,f.property_id,owner_id,e.currency,e.event_date);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods bp WHERE bp.organization_id=f.organization_id
      AND bp.property_id=f.property_id AND bp.owner_person_id=owner_id AND bp.currency=e.currency
      AND bp.status='closed' AND bp.month_start>=date_trunc('month',
        CASE WHEN received_set_id IS NULL THEN receipt.event_date ELSE e.event_date END)::date) THEN
    RAISE EXCEPTION 'Owner period is closed' USING ERRCODE='55000';
  END IF;
  IF app_private.preview_retained_deposit_credit(p_organization_id,p_flag_id)->>'fingerprint'
    IS DISTINCT FROM p_fingerprint THEN
    RAISE EXCEPTION 'Deposit preview changed' USING ERRCODE='40001';
  END IF;

  SELECT * INTO STRICT beneficiary FROM public.property_owners o WHERE o.organization_id=f.organization_id
    AND o.property_id=f.property_id AND o.person_id=owner_id AND o.archived_at IS NULL
    AND o.started_on<=receipt.event_date AND (o.ended_on IS NULL OR o.ended_on>e.event_date);
  SELECT a.ownership_roster_hash INTO STRICT roster_hash
  FROM app_private.allocate_owner_roster_amount(f.organization_id,f.property_id,e.event_date,e.amount) a
  WHERE a.owner_person_id=owner_id AND a.property_owner_id=beneficiary.id AND a.allocated_amount=e.amount;

  -- Reuse the original receipt. Allocating it records who held the existing
  -- deposit, never a new tenant payment. Roll back both sides on any failure.
  IF NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s WHERE s.organization_id=f.organization_id
      AND s.source_type='security_deposit_receipt' AND s.source_line_id=receipt.id) THEN
    PERFORM public.allocate_owner_event(f.organization_id,'security_deposit_receipt',receipt.id,
      'retained-receipt:' || receipt.id::text);
  END IF;
  SELECT s.id INTO received_set_id FROM public.owner_event_allocation_sets s
    JOIN public.owner_event_owner_allocations o ON o.organization_id=s.organization_id AND o.allocation_set_id=s.id
    JOIN public.owner_component_movements m ON m.organization_id=o.organization_id
      AND m.owner_event_owner_allocation_id=o.id
    WHERE s.organization_id=f.organization_id AND s.property_id=f.property_id AND s.currency=e.currency
      AND s.source_type='security_deposit_receipt' AND s.source_line_id=receipt.id
      AND s.source_id=e.lease_deposit_id AND s.event_date=receipt.event_date AND s.gross_signed_amount=e.amount
      AND s.source_fingerprint=(SELECT r.source_fingerprint FROM app_private.resolve_owner_event_source(
        f.organization_id,'security_deposit_receipt',receipt.id) r)
      AND o.property_owner_id=beneficiary.id AND o.owner_person_id=owner_id AND o.ownership_percent_snapshot=100
      AND o.allocated_gross_signed_amount=e.amount AND m.owner_person_id=owner_id
      AND m.component='security_deposit_custody' AND m.signed_amount=e.amount
      AND NOT EXISTS (SELECT 1 FROM public.owner_component_movements rev WHERE rev.reversal_of_movement_id=m.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt allocation mismatch' USING ERRCODE='23514'; END IF;

  PERFORM set_config('app.owner_balance_write_context','checked-owner-balance-v1',true);
  INSERT INTO public.owner_event_allocation_sets(organization_id,property_id,currency,event_date,source_type,
    source_id,source_line_id,gross_signed_amount,source_fingerprint,allocation_basis,explicit_owner_person_id,
    idempotency_key,command_payload_hash,created_by)
  VALUES(f.organization_id,f.property_id,e.currency,e.event_date,'retained_deposit_owner_credit',
    e.id,e.id,e.amount,app_private.retained_credit_source_hash(e,f.unit_id,owner_id),'explicit_owner',owner_id,
    'retained-credit:'||e.id::text,request_hash,actor) RETURNING id INTO set_id;
  INSERT INTO public.owner_event_owner_allocations(allocation_set_id,organization_id,property_owner_id,
    owner_person_id,ownership_percent_snapshot,ownership_started_on_snapshot,ownership_ended_on_snapshot,
    ownership_roster_hash,allocated_gross_signed_amount,allocation_order,created_by)
  VALUES(set_id,f.organization_id,beneficiary.id,owner_id,100,beneficiary.started_on,beneficiary.ended_on,
    roster_hash,e.amount,1,actor) RETURNING id INTO line_id;
  INSERT INTO public.owner_component_movements(organization_id,owner_event_owner_allocation_id,property_id,
    owner_person_id,currency,event_date,month_start,component,signed_amount,movement_order,created_by)
  VALUES(f.organization_id,line_id,f.property_id,owner_id,e.currency,e.event_date,date_trunc('month',e.event_date)::date,
    'security_deposit_custody',-e.amount,1,actor),
    (f.organization_id,line_id,f.property_id,owner_id,e.currency,e.event_date,date_trunc('month',e.event_date)::date,
    'ips_held_owner_cash',e.amount,2,actor);
  PERFORM set_config('app.owner_balance_write_context',coalesce(old_context,''),true);
  PERFORM public.clear_finance_entry_flag(p_organization_id,p_flag_id,NULL);
  INSERT INTO public.activity_logs(organization_id,actor_id,entity_type,entity_id,action,new_values)
    VALUES(f.organization_id,actor,'lease',lease_id,'retained_deposit_credited_to_owner',
      jsonb_build_object('flagId',f.id,'eventId',e.id,'receiptId',receipt.id,'receiptAllocationId',received_set_id,
        'allocationId',set_id,'unitId',f.unit_id,'ownerPersonId',owner_id,'amount',e.amount,
        'eventDate',e.event_date,'verifiedIpsCustody',true,'newReceipt',false));
  RETURN set_id;
END;
$$;

-- A later Fix/Remove must not resurrect a deposit after its owner was credited.
CREATE FUNCTION app_private.protect_credited_deposit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.lease_deposits d
    WHERE d.organization_id=NEW.organization_id AND d.id=NEW.lease_deposit_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_events e
    JOIN public.owner_event_allocation_sets s ON s.organization_id=e.organization_id AND s.source_line_id=e.id
    WHERE e.organization_id=NEW.organization_id AND e.lease_deposit_id=NEW.lease_deposit_id
      AND s.source_type='retained_deposit_owner_credit') THEN
    RAISE EXCEPTION 'Deposit already credited to owner. Review the owner credit first.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.protect_credited_deposit() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER protect_credited_deposit BEFORE INSERT ON public.lease_deposit_events
  FOR EACH ROW WHEN (NEW.reversal_of_id IS NOT NULL) EXECUTE FUNCTION app_private.protect_credited_deposit();

CREATE FUNCTION public.preview_retained_deposit_credit(p_organization_id uuid,p_flag_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT app_private.preview_retained_deposit_credit(p_organization_id,p_flag_id);
$$;
CREATE FUNCTION public.apply_retained_deposit_to_owner(
  p_organization_id uuid,p_flag_id uuid,p_fingerprint text,p_verified boolean
) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT app_private.apply_retained_deposit_to_owner(p_organization_id,p_flag_id,p_fingerprint,p_verified);
$$;
REVOKE ALL ON FUNCTION app_private.preview_retained_deposit_credit(uuid,uuid),
  app_private.apply_retained_deposit_to_owner(uuid,uuid,text,boolean),
  public.preview_retained_deposit_credit(uuid,uuid),
  public.apply_retained_deposit_to_owner(uuid,uuid,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_private.preview_retained_deposit_credit(uuid,uuid),
  app_private.apply_retained_deposit_to_owner(uuid,uuid,text,boolean),
  public.preview_retained_deposit_credit(uuid,uuid),
  public.apply_retained_deposit_to_owner(uuid,uuid,text,boolean)
  TO authenticated;

COMMIT;
