BEGIN;

-- A reviewed historical deposit was settled the same day. Its owner net
-- is already in the ledger. Bind the entire deposit history and posted
-- contribution, not an editable description or a staff-supplied amount.
CREATE FUNCTION app_private.reviewed_net_deposit_owner(p_org uuid,p_deposit uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT net.explicit_owner_person_id
  FROM public.lease_deposits d
  JOIN public.leases l ON l.organization_id=d.organization_id AND l.id=d.lease_id
  JOIN public.owner_event_allocation_sets net ON net.organization_id=d.organization_id
    AND net.property_id=l.property_id AND net.source_type='owner_contribution'
  WHERE d.organization_id=p_org AND d.id=p_deposit AND d.status='forfeited'
    AND p_org='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND NOT EXISTS (SELECT FROM public.deposit_rent_applications a
      WHERE a.organization_id=p_org AND a.lease_deposit_id=d.id)
    AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets rev
      WHERE rev.organization_id=p_org AND rev.reversal_of_allocation_set_id=net.id)
    AND EXISTS (SELECT FROM public.owner_event_owner_allocations o
      JOIN public.owner_component_movements m ON m.organization_id=o.organization_id AND m.owner_event_owner_allocation_id=o.id
      WHERE o.organization_id=p_org AND o.allocation_set_id=net.id AND o.owner_person_id=net.explicit_owner_person_id
        AND m.component='ips_held_owner_cash' AND m.signed_amount=net.gross_signed_amount AND m.signed_amount>0)
    AND encode(sha256(convert_to(concat_ws('|',d.organization_id,d.id,d.amount::text,d.currency,d.status,
    net.id,net.property_id,net.explicit_owner_person_id,net.source_fingerprint,
    net.gross_signed_amount::text,to_char(net.event_date,'YYYY-MM-DD'),
    (select string_agg(concat_ws(':',e.id,e.event_type,e.amount::text,e.currency,e.property_id,
      to_char(e.event_date,'YYYY-MM-DD'),e.liability_account_id,e.reversal_of_id),',' order by e.id)
     from public.lease_deposit_events e where e.organization_id=d.organization_id and e.lease_deposit_id=d.id)
    ),'UTF8')),'hex')='3f4fd03bb7e41ecf715e4bf65f86961c55d6cc07ff83bbf7367a8d8eee3efc2a';
$$;
REVOKE ALL ON FUNCTION app_private.reviewed_net_deposit_owner(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Expand the existing allowlist without changing any saved allocation.
ALTER TABLE public.owner_event_allocation_sets
  DROP CONSTRAINT owner_event_allocation_sets_source_type_check,
  ADD CONSTRAINT owner_event_allocation_sets_source_type_check CHECK (source_type IN (
    'tenant_rent_receipt','owner_direct_rent_receipt','management_fee_occurrence',
    'owner_paid_cost','owner_invoice_payment','owner_contribution','owner_reimbursement',
    'owner_distribution','security_deposit_receipt','security_deposit_refund',
    'owner_component_transfer','owner_close_correction','reversal','deposit_rent_application',
    'retained_deposit_owner_credit','owner_balance_adjustment','security_deposit_retained'
  ));

-- Only the existing authenticated allocator posts these sources. It checks
-- the owner and period and writes one custody debit per active retention.
-- The retained amount cannot also become rent, owner cash or a refund.
DO $source$
DECLARE def text; patch record;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('app_private.owner_event_source_rule(text)',
     '66a23e534808fee50e3ecec899698ba290f4613e0a66d0b0703b7a817bfe47fd',
     $a$      ('security_deposit_refund',$a$,
     $b$      ('security_deposit_retained', 'explicit_owner', 'security_deposit_custody'::public.owner_balance_component, -1, false),
$b$),
    ('app_private.resolve_owner_event_source(uuid,text,uuid)',
     '12aedd5d27c77a5f74d9c2e7de9fcd85e06631da8bea41da4e16412b08be37d6',
     $a$  IF pg_catalog.btrim(p_source_type) = 'owner_balance_adjustment' THEN$a$,
     $b$  IF btrim(p_source_type)='security_deposit_retained' THEN
    RETURN QUERY
      SELECT e.lease_deposit_id,e.property_id,e.currency,e.event_date,-e.amount,'explicit_owner'::text,
        reviewed.owner_id,'security_deposit_custody'::public.owner_balance_component,false,
        app_private.canonical_financial_payload_hash(jsonb_build_object('type','security_deposit_retained',
          'id',e.id,'org',e.organization_id,'deposit',e.lease_deposit_id,'property',e.property_id,
          'owner',reviewed.owner_id,'currency',e.currency,'amount',e.amount,'date',e.event_date)),NULL::uuid
      FROM public.lease_deposit_events e
      CROSS JOIN LATERAL (SELECT app_private.reviewed_net_deposit_owner(e.organization_id,e.lease_deposit_id) owner_id) reviewed
      WHERE e.organization_id=p_organization_id AND e.id=p_source_line_id
        AND e.event_type='retained' AND e.reversal_of_id IS NULL AND reviewed.owner_id IS NOT NULL
        AND NOT EXISTS (SELECT FROM public.lease_deposit_events rev
          WHERE rev.organization_id=e.organization_id AND rev.reversal_of_id=e.id)
        AND NOT EXISTS (SELECT FROM public.owner_event_allocation_sets paid WHERE paid.organization_id=e.organization_id
          AND paid.source_line_id=e.id AND paid.source_type<>'security_deposit_retained');
    IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE='23514'; END IF;
    RETURN;
  END IF;
$b$),
    ('app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)',
     '501d51bba562acecae50f3108318dc160ed176996951878fe3d17f193927cf75',
     $a$SELECT 'owner_balance_adjustment', adjustment.id$a$,
     $b$SELECT 'security_deposit_retained', e.id
    FROM public.lease_deposit_events e
    WHERE e.organization_id=p_organization_id AND e.property_id=p_property_id AND e.currency=p_currency
      AND e.event_date BETWEEN p_period_start AND p_period_end AND e.event_type='retained'
      AND (EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=e.organization_id
             AND s.source_type='security_deposit_retained' AND s.source_line_id=e.id)
        OR (NOT EXISTS (SELECT FROM public.lease_deposit_events r WHERE r.organization_id=e.organization_id
              AND r.reversal_of_id=e.id)
          AND app_private.reviewed_net_deposit_owner(e.organization_id,e.lease_deposit_id) IS NOT NULL))
    UNION ALL
    $b$),
    ('app_private.owner_statement_source_description(uuid,uuid)',
     '9dad82ab5094d030686182ef71961700734cc1dbfdad8eca1dcee8da6eff5b12',
     $a$  SELECT CASE WHEN a.reversal_of_id IS NULL THEN$a$,
     $b$  IF EXISTS (SELECT FROM public.owner_event_allocation_sets s WHERE s.organization_id=p_org
      AND s.id=p_set AND s.source_type='security_deposit_retained') THEN
    RETURN 'Deposit retained. Net amount already credited to owner.';
  END IF;
$b$)
  ) AS changes(signature,sha,needle,addition)
  LOOP
    def:=replace(pg_get_functiondef(patch.signature::regprocedure),chr(13),'');
    IF encode(sha256(convert_to(def,'UTF8')),'hex')<>patch.sha
      OR cardinality(string_to_array(def,patch.needle))<>2 THEN
      RAISE EXCEPTION 'Unexpected deposit source predecessor %',patch.signature;
    END IF;
    EXECUTE replace(def,patch.needle,patch.addition||patch.needle);
  END LOOP;
END;
$source$;

-- The matched custody lines depend on the entire reviewed deposit. Keep
-- the original reversal protection and serialize it with the first match.
CREATE OR REPLACE FUNCTION app_private.protect_credited_deposit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.lease_deposits d
    WHERE d.organization_id=NEW.organization_id AND d.id=NEW.lease_deposit_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_events e
    JOIN public.owner_event_allocation_sets s ON s.organization_id=e.organization_id AND s.source_line_id=e.id
    WHERE e.organization_id=NEW.organization_id AND e.lease_deposit_id=NEW.lease_deposit_id
      AND (s.source_type='security_deposit_retained'
        OR (NEW.reversal_of_id IS NOT NULL AND s.source_type='retained_deposit_owner_credit'))) THEN
    RAISE EXCEPTION 'Deposit already credited to owner. Review the owner credit first.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.protect_credited_deposit() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER protect_settled_deposit_history BEFORE INSERT ON public.lease_deposit_events
  FOR EACH ROW WHEN (NEW.reversal_of_id IS NULL AND NEW.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid)
  EXECUTE FUNCTION app_private.protect_credited_deposit();

-- A correction to the original contribution also requires reviewing
-- custody first. Never protect unrelated contributions to the same account.
CREATE FUNCTION app_private.lock_reviewed_deposit_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  deposit uuid;
  credit uuid;
BEGIN
  IF TG_TABLE_NAME='owner_cash_events' THEN
    SELECT net.id INTO credit FROM public.owner_event_allocation_sets net
    WHERE net.organization_id=NEW.organization_id AND net.source_type='owner_contribution'
      AND net.source_line_id=NEW.reversal_of_id AND encode(sha256(convert_to(net.id::text,'UTF8')),'hex')=
        '8f5ca59d23cb1753d3008b482a17ee50ddaa577b80995b8e16d3fcc534d9fc54' FOR UPDATE;
    IF FOUND AND EXISTS (SELECT FROM public.owner_event_allocation_sets posted
        WHERE posted.organization_id=NEW.organization_id AND posted.property_id=NEW.property_id
          AND posted.source_type='security_deposit_retained') THEN
      RAISE EXCEPTION 'Review matched deposit custody first' USING ERRCODE='23514';
    END IF;
  ELSE
    SELECT d.id INTO STRICT deposit FROM public.lease_deposits d
      WHERE d.organization_id=NEW.organization_id AND d.id=NEW.source_id FOR UPDATE;
    PERFORM 1 FROM public.owner_event_allocation_sets net
      WHERE net.organization_id=NEW.organization_id AND net.property_id=NEW.property_id
        AND net.source_type='owner_contribution' AND net.explicit_owner_person_id=NEW.explicit_owner_person_id
      ORDER BY net.id FOR UPDATE;
    IF NEW.explicit_owner_person_id IS NULL OR app_private.reviewed_net_deposit_owner(NEW.organization_id,deposit)
        IS DISTINCT FROM NEW.explicit_owner_person_id THEN
      RAISE EXCEPTION 'Reviewed deposit changed' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.lock_reviewed_deposit_settlement() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lock_reviewed_deposit_settlement BEFORE INSERT ON public.owner_event_allocation_sets
  FOR EACH ROW WHEN (NEW.source_type='security_deposit_retained')
  EXECUTE FUNCTION app_private.lock_reviewed_deposit_settlement();
CREATE TRIGGER protect_reviewed_net_contribution BEFORE INSERT ON public.owner_cash_events
  FOR EACH ROW WHEN (NEW.reversal_of_id IS NOT NULL AND NEW.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid)
  EXECUTE FUNCTION app_private.lock_reviewed_deposit_settlement();

COMMIT;
