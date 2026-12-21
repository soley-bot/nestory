BEGIN;

-- A Super Admin can correct an owner's balance by a dated amount with a
-- reason, without inventing a rent payment or cost. The adjustment is its own
-- statement line and can be edited or removed (removal posts an opposite line
-- on the original date; nothing is deleted).
--
-- An adjustment changes the owner's *balance* (cash IPS holds minus what the
-- owner owes IPS), never the bank:
--   plus:  first pays down what earlier minus adjustments left owed, then adds
--          to owner cash.
--   minus: takes from owner cash that is still free on that date and every
--          later date, and records the rest as owed to IPS.
-- So owner cash never goes below zero (closing would block), a payment to the
-- owner can never use money that was adjusted away, and the hourly cost
-- settlement never touches the owed part.

CREATE TABLE public.owner_balance_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  property_id uuid NOT NULL,
  owner_person_id uuid NOT NULL,
  currency public.currency_code NOT NULL,
  adjustment_date date NOT NULL,
  signed_amount numeric(14,2) NOT NULL,
  reason text NOT NULL,
  reversal_of_id uuid,
  corrects_id uuid,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  CONSTRAINT owner_balance_adjustments_org_id_unique UNIQUE (organization_id, id),
  CONSTRAINT owner_balance_adjustments_idempotency_unique UNIQUE (organization_id, idempotency_key),
  CONSTRAINT owner_balance_adjustments_reversal_unique UNIQUE (reversal_of_id),
  CONSTRAINT owner_balance_adjustments_property_fk FOREIGN KEY (organization_id, property_id)
    REFERENCES public.properties(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_balance_adjustments_owner_fk FOREIGN KEY (organization_id, owner_person_id)
    REFERENCES public.people(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_balance_adjustments_reversal_fk FOREIGN KEY (organization_id, reversal_of_id)
    REFERENCES public.owner_balance_adjustments(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_balance_adjustments_corrects_fk FOREIGN KEY (organization_id, corrects_id)
    REFERENCES public.owner_balance_adjustments(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_balance_adjustments_amount_check CHECK (
    signed_amount <> 0 AND signed_amount = pg_catalog.round(signed_amount, 2)
    AND pg_catalog.abs(signed_amount) < 100000000
  ),
  CONSTRAINT owner_balance_adjustments_reason_check CHECK (
    pg_catalog.length(pg_catalog.btrim(reason)) BETWEEN 3 AND 500
  ),
  CONSTRAINT owner_balance_adjustments_idempotency_check CHECK (
    pg_catalog.length(pg_catalog.btrim(idempotency_key)) BETWEEN 8 AND 200
  ),
  CONSTRAINT owner_balance_adjustments_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT owner_balance_adjustments_not_self_check CHECK (
    (reversal_of_id IS NULL OR reversal_of_id <> id) AND (corrects_id IS NULL OR corrects_id <> id)
    AND (reversal_of_id IS NULL OR corrects_id IS NULL)
  )
);
CREATE INDEX owner_balance_adjustments_scope_idx ON public.owner_balance_adjustments
  (organization_id, property_id, owner_person_id, currency, adjustment_date);
CREATE INDEX owner_balance_adjustments_corrects_idx ON public.owner_balance_adjustments
  (organization_id, corrects_id) WHERE corrects_id IS NOT NULL;

ALTER TABLE public.owner_balance_adjustments OWNER TO postgres;
ALTER TABLE public.owner_balance_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.owner_balance_adjustments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.owner_balance_adjustments TO authenticated;
CREATE POLICY owner_balance_adjustments_select ON public.owner_balance_adjustments
  FOR SELECT TO authenticated
  USING (app_private.can_read_finance_property(organization_id, property_id));

-- Same history guards as the other owner balance tables: insert only, only
-- from a checked command, and fenced during a financial reset.
CREATE TRIGGER "000_financial_reset_row_action" BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.begin_financial_reset_row_action();
CREATE TRIGGER a_financial_write_fence BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_financial_write_row('adjustment_date');
CREATE TRIGGER guard_owner_balance_adjustments_append_only BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_balance_append_only();
CREATE TRIGGER privileged_email_step_up_enforcement BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_privileged_email_step_up_on_organization_mutation();
CREATE TRIGGER financial_report_source_revision AFTER INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.advance_financial_report_source_revision();
CREATE TRIGGER zzzz_financial_reset_row_action_complete AFTER INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.finish_financial_reset_row_action();
CREATE TRIGGER zzzzz_financial_reset_checkpoint_seal AFTER INSERT OR UPDATE OR DELETE
  ON public.owner_balance_adjustments FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_financial_reset_checkpoint_row();

COMMENT ON TABLE public.owner_balance_adjustments IS
  'Super Admin balance adjustments for one owner of one property. Removal adds an opposite row (reversal_of_id); an edit removes and adds (corrects_id).';

ALTER TABLE public.owner_event_allocation_sets
  DROP CONSTRAINT owner_event_allocation_sets_source_type_check,
  ADD CONSTRAINT owner_event_allocation_sets_source_type_check CHECK (source_type IN (
    'tenant_rent_receipt','owner_direct_rent_receipt','management_fee_occurrence',
    'owner_paid_cost','owner_invoice_payment','owner_contribution','owner_reimbursement',
    'owner_distribution','security_deposit_receipt','security_deposit_refund',
    'owner_component_transfer','owner_close_correction','reversal','deposit_rent_application',
    'retained_deposit_owner_credit','owner_balance_adjustment'
  ));

CREATE FUNCTION app_private.owner_balance_adjustment_hash(p public.owner_balance_adjustments)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT app_private.canonical_financial_payload_hash(pg_catalog.jsonb_build_object(
    'type','owner_balance_adjustment','id',p.id,'org',p.organization_id,'property',p.property_id,
    'owner',p.owner_person_id,'currency',p.currency,'date',p.adjustment_date,
    'amount',pg_catalog.to_char(p.signed_amount,'FM999999999990.00'),'reason',p.reason,
    'reversal_of',p.reversal_of_id,'corrects',p.corrects_id));
$$;
ALTER FUNCTION app_private.owner_balance_adjustment_hash(public.owner_balance_adjustments) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_balance_adjustment_hash(public.owner_balance_adjustments)
  FROM PUBLIC, anon, authenticated, service_role;

-- The posted set is the authority. Resolve it only when it still matches the
-- adjustment row exactly.
ALTER FUNCTION app_private.resolve_owner_event_source(uuid,text,uuid)
  RENAME TO resolve_owner_event_source_before_balance_adjustment;
CREATE FUNCTION app_private.resolve_owner_event_source(
  p_organization_id uuid,p_source_type text,p_source_line_id uuid
) RETURNS TABLE(source_id uuid,property_id uuid,currency public.currency_code,event_date date,
  gross_signed_amount numeric,allocation_basis text,explicit_owner_person_id uuid,
  component public.owner_balance_component,activity_only boolean,source_fingerprint text,
  reversal_of_allocation_set_id uuid)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF pg_catalog.btrim(p_source_type) = 'owner_balance_adjustment' THEN
    RETURN QUERY
      SELECT a.id, a.property_id, a.currency, a.adjustment_date, a.signed_amount, 'explicit_owner'::text,
        a.owner_person_id, NULL::public.owner_balance_component, false,
        app_private.owner_balance_adjustment_hash(a), s.reversal_of_allocation_set_id
      FROM public.owner_balance_adjustments a
      JOIN public.owner_event_allocation_sets s ON s.organization_id = a.organization_id
        AND s.source_type = 'owner_balance_adjustment' AND s.source_line_id = a.id
      WHERE a.organization_id = p_organization_id AND a.id = p_source_line_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Owner balance adjustment source missing' USING ERRCODE = '23514';
    END IF;
  ELSE
    RETURN QUERY SELECT * FROM app_private.resolve_owner_event_source_before_balance_adjustment(
      p_organization_id,p_source_type,p_source_line_id);
  END IF;
END;
$$;
ALTER FUNCTION app_private.resolve_owner_event_source(uuid,text,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.resolve_owner_event_source(uuid,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION app_private.owner_statement_source_description(uuid,uuid)
  RENAME TO owner_statement_source_description_before_balance_adjustment;
CREATE FUNCTION app_private.owner_statement_source_description(p_org uuid,p_set uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_text text;
BEGIN
  SELECT CASE WHEN a.reversal_of_id IS NULL THEN 'Balance adjustment: ' || pg_catalog.btrim(a.reason)
    ELSE 'Balance adjustment removed: ' || pg_catalog.btrim(original.reason) END
  INTO v_text
  FROM public.owner_event_allocation_sets s
  JOIN public.owner_balance_adjustments a ON a.organization_id = s.organization_id AND a.id = s.source_line_id
  LEFT JOIN public.owner_balance_adjustments original
    ON original.organization_id = a.organization_id AND original.id = a.reversal_of_id
  WHERE s.organization_id = p_org AND s.id = p_set AND s.source_type = 'owner_balance_adjustment';
  IF FOUND THEN RETURN v_text; END IF;
  RETURN app_private.owner_statement_source_description_before_balance_adjustment(p_org,p_set);
END;
$$;
ALTER FUNCTION app_private.owner_statement_source_description(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_statement_source_description(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.owner_close_source_rank(p_source_type text)
 RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path TO '' AS $function$
  SELECT CASE p_source_type
    WHEN 'tenant_rent_receipt' THEN 10
    WHEN 'owner_direct_rent_receipt' THEN 20
    WHEN 'management_fee_occurrence' THEN 30
    WHEN 'owner_paid_cost' THEN 40
    WHEN 'owner_invoice_payment' THEN 50
    WHEN 'owner_contribution' THEN 60
    WHEN 'owner_reimbursement' THEN 70
    WHEN 'owner_distribution' THEN 80
    WHEN 'security_deposit_receipt' THEN 90
    WHEN 'security_deposit_refund' THEN 100
    WHEN 'owner_component_transfer' THEN 110
    WHEN 'owner_close_correction' THEN 120
    WHEN 'owner_balance_adjustment' THEN 125
    WHEN 'reversal' THEN 130
    ELSE 999
  END;
$function$;
CREATE OR REPLACE FUNCTION app_private.owner_close_source_label(p_source_type text)
 RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path TO '' AS $function$
  SELECT CASE p_source_type
    WHEN 'tenant_rent_receipt' THEN 'Tenant rent receipt'
    WHEN 'owner_direct_rent_receipt' THEN 'Owner-direct rent receipt'
    WHEN 'management_fee_occurrence' THEN 'Management fee'
    WHEN 'owner_paid_cost' THEN 'Owner-paid cost'
    WHEN 'owner_invoice_payment' THEN 'Owner invoice payment'
    WHEN 'owner_contribution' THEN 'Owner contribution'
    WHEN 'owner_reimbursement' THEN 'Owner reimbursement'
    WHEN 'owner_distribution' THEN 'Owner distribution'
    WHEN 'security_deposit_receipt' THEN 'Security deposit receipt'
    WHEN 'security_deposit_refund' THEN 'Security deposit refund'
    WHEN 'owner_component_transfer' THEN 'Owner component transfer'
    WHEN 'owner_close_correction' THEN 'Owner close correction'
    WHEN 'owner_balance_adjustment' THEN 'Balance adjustment'
    WHEN 'reversal' THEN 'Reversal'
    ELSE 'Unsupported owner source'
  END;
$function$;

-- Include posted adjustments in close checks, statement input hashes and
-- stale detection.
DO $queue$
DECLARE
  definition text := pg_get_functiondef(
    'app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)'::regprocedure);
  anchor text := 'SELECT ''retained_deposit_owner_credit'', credit.source_line_id';
BEGIN
  IF regexp_count(definition,anchor,1,'q') <> 1 THEN
    RAISE EXCEPTION 'Unexpected retained credit queue definition';
  END IF;
  EXECUTE replace(definition,anchor,$adjustment$SELECT 'owner_balance_adjustment', adjustment.id
    FROM public.owner_balance_adjustments adjustment
    WHERE adjustment.organization_id=p_organization_id AND adjustment.property_id=p_property_id
      AND adjustment.currency=p_currency
      AND adjustment.adjustment_date BETWEEN p_period_start AND p_period_end
    UNION ALL
    $adjustment$ || anchor);
END;
$queue$;

-- Rebuild open drafts after an adjustment, like after any other edit.
DROP TRIGGER request_owner_draft_refresh ON public.owner_event_allocation_sets;
CREATE TRIGGER request_owner_draft_refresh
AFTER INSERT ON public.owner_event_allocation_sets
FOR EACH ROW WHEN (NEW.source_type IN ('tenant_rent_receipt','owner_direct_rent_receipt',
  'management_fee_occurrence','owner_paid_cost','owner_invoice_payment','reversal',
  'owner_balance_adjustment'))
EXECUTE FUNCTION app_private.request_owner_draft_refresh();

-- Smallest running balance of one component for one owner from p_date on.
-- Only movements matching p_source_type count when it is given.
CREATE FUNCTION app_private.owner_component_free_amount(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_component public.owner_balance_component,
  p_date date, p_source_type text DEFAULT NULL
) RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH entries AS (
    SELECT o.effective_date AS on_date, o.signed_amount AS amount
    FROM public.owner_opening_balance_entries o
    WHERE p_source_type IS NULL AND o.organization_id = p_organization_id
      AND o.property_id = p_property_id AND o.owner_person_id = p_owner_person_id
      AND o.currency = p_currency AND o.component = p_component
    UNION ALL
    SELECT m.event_date, m.signed_amount
    FROM public.owner_component_movements m
    JOIN public.owner_event_owner_allocations oa
      ON oa.organization_id = m.organization_id AND oa.id = m.owner_event_owner_allocation_id
    JOIN public.owner_event_allocation_sets s
      ON s.organization_id = oa.organization_id AND s.id = oa.allocation_set_id
    WHERE m.organization_id = p_organization_id AND m.property_id = p_property_id
      AND m.owner_person_id = p_owner_person_id AND m.currency = p_currency
      AND m.component = p_component
      AND (p_source_type IS NULL OR s.source_type = p_source_type)
    UNION ALL
    -- A payment to the owner that is not allocated yet still uses cash.
    SELECT w.withdrawal_date, -w.amount
    FROM public.property_withdrawals w
    WHERE p_source_type IS NULL AND p_component = 'ips_held_owner_cash'
      AND w.organization_id = p_organization_id AND w.property_id = p_property_id
      AND w.owner_person_id = p_owner_person_id AND w.currency = p_currency
      AND w.reversal_of_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets s
        WHERE s.organization_id = w.organization_id AND s.source_type = 'owner_distribution'
          AND s.source_line_id = w.id)
  ), daily AS (
    SELECT on_date, sum(amount) AS amount FROM entries GROUP BY on_date
  ), running AS (
    SELECT on_date, sum(amount) OVER (ORDER BY on_date) AS balance FROM daily
  )
  SELECT greatest(0, least(
    coalesce((SELECT r.balance FROM running r WHERE r.on_date <= p_date ORDER BY r.on_date DESC LIMIT 1), 0),
    coalesce((SELECT min(r.balance) FROM running r WHERE r.on_date > p_date), 'Infinity'::numeric)
  ))::numeric(14,2);
$$;
ALTER FUNCTION app_private.owner_component_free_amount(uuid,uuid,uuid,public.currency_code,public.owner_balance_component,date,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_component_free_amount(uuid,uuid,uuid,public.currency_code,public.owner_balance_component,date,text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Checks shared by every command. Locks in the same order as the other owner
-- commands, then refuses months that are locked or already closed.
CREATE FUNCTION app_private.prepare_owner_balance_adjustment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_currency public.currency_code, p_date date
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_today date;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.is_super_admin(p_organization_id) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  SELECT (pg_catalog.now() AT TIME ZONE o.operational_timezone)::date INTO STRICT v_today
    FROM public.organizations o WHERE o.id = p_organization_id;
  IF p_date IS NULL OR p_date > v_today THEN
    RAISE EXCEPTION 'owner_balance_adjustment_date_in_future' USING ERRCODE = '22023';
  END IF;
  IF p_currency IS DISTINCT FROM 'USD' THEN
    RAISE EXCEPTION 'owner_balance_adjustment_currency_unsupported' USING ERRCODE = '22023';
  END IF;
  PERFORM app_private.lock_open_property_financial_month(p_organization_id, p_property_id, p_currency, p_date);
  PERFORM app_private.lock_owner_opening_roster_inputs(p_organization_id, p_property_id, p_date);
  PERFORM app_private.lock_owner_balance_mutation(p_organization_id, p_property_id, p_owner_person_id, p_currency, p_date);
  IF EXISTS (SELECT 1 FROM public.owner_balance_periods bp WHERE bp.organization_id = p_organization_id
      AND bp.property_id = p_property_id AND bp.owner_person_id = p_owner_person_id
      AND bp.currency = p_currency AND bp.status = 'closed'
      AND bp.month_start >= pg_catalog.date_trunc('month', p_date)::date) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_period_closed' USING ERRCODE = '55000';
  END IF;
END;
$$;
ALTER FUNCTION app_private.prepare_owner_balance_adjustment(uuid,uuid,uuid,public.currency_code,date) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.prepare_owner_balance_adjustment(uuid,uuid,uuid,public.currency_code,date)
  FROM PUBLIC, anon, authenticated, service_role;

-- Posts one adjustment row (new, removal or replacement) to the owner balance.
CREATE FUNCTION app_private.post_owner_balance_adjustment(
  p_adjustment_id uuid, p_organization_id uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  a public.owner_balance_adjustments%ROWTYPE;
  v_owner record;
  v_actor uuid := (SELECT auth.uid());
  v_reversed_set uuid;
  v_set uuid;
  v_line uuid;
  v_amount numeric(14,2);
  v_cash numeric(14,2) := 0;
  v_owed numeric(14,2) := 0;
  v_order integer := 0;
  v_old_context text := pg_catalog.current_setting('app.owner_balance_write_context', true);
BEGIN
  SELECT * INTO STRICT a FROM public.owner_balance_adjustments
    WHERE organization_id = p_organization_id AND id = p_adjustment_id;
  SELECT r.* INTO v_owner
    FROM app_private.validate_owner_roster_on_date(a.organization_id, a.property_id, a.adjustment_date) r
    WHERE r.owner_person_id = a.owner_person_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'owner_balance_adjustment_owner_not_effective' USING ERRCODE = '23514';
  END IF;
  IF a.reversal_of_id IS NOT NULL THEN
    SELECT s.id INTO STRICT v_reversed_set FROM public.owner_event_allocation_sets s
      WHERE s.organization_id = a.organization_id AND s.source_type = 'owner_balance_adjustment'
        AND s.source_line_id = a.reversal_of_id;
  END IF;

  v_amount := pg_catalog.abs(a.signed_amount);
  IF a.signed_amount > 0 THEN
    v_owed := -least(v_amount, app_private.owner_component_free_amount(a.organization_id, a.property_id,
      a.owner_person_id, a.currency, 'owner_due_to_ips', a.adjustment_date, 'owner_balance_adjustment'));
    v_cash := v_amount + v_owed;
  ELSE
    v_cash := -least(v_amount, app_private.owner_component_free_amount(a.organization_id, a.property_id,
      a.owner_person_id, a.currency, 'ips_held_owner_cash', a.adjustment_date));
    v_owed := v_amount + v_cash;
  END IF;

  PERFORM pg_catalog.set_config('app.owner_balance_write_context', 'checked-owner-balance-v1', true);
  INSERT INTO public.owner_event_allocation_sets(organization_id, property_id, currency, event_date, source_type,
    source_id, source_line_id, gross_signed_amount, source_fingerprint, allocation_basis, explicit_owner_person_id,
    reversal_of_allocation_set_id, idempotency_key, command_payload_hash, created_by)
  VALUES (a.organization_id, a.property_id, a.currency, a.adjustment_date, 'owner_balance_adjustment',
    a.id, a.id, a.signed_amount, app_private.owner_balance_adjustment_hash(a), 'explicit_owner', a.owner_person_id,
    v_reversed_set, 'owner-balance-adjustment:' || a.id::text, a.payload_hash, v_actor)
  RETURNING id INTO v_set;
  INSERT INTO public.owner_event_owner_allocations(allocation_set_id, organization_id, property_owner_id,
    owner_person_id, ownership_percent_snapshot, ownership_started_on_snapshot, ownership_ended_on_snapshot,
    ownership_roster_hash, allocated_gross_signed_amount, allocation_order, created_by)
  VALUES (v_set, a.organization_id, v_owner.property_owner_id, a.owner_person_id, v_owner.ownership_percent,
    v_owner.started_on, v_owner.ended_on, v_owner.ownership_roster_hash, a.signed_amount, 1, v_actor)
  RETURNING id INTO v_line;
  IF v_cash <> 0 THEN
    v_order := v_order + 1;
    INSERT INTO public.owner_component_movements(organization_id, owner_event_owner_allocation_id, property_id,
      owner_person_id, currency, event_date, month_start, component, signed_amount, movement_order, created_by)
    VALUES (a.organization_id, v_line, a.property_id, a.owner_person_id, a.currency, a.adjustment_date,
      pg_catalog.date_trunc('month', a.adjustment_date)::date, 'ips_held_owner_cash', v_cash, v_order, v_actor);
  END IF;
  IF v_owed <> 0 THEN
    v_order := v_order + 1;
    INSERT INTO public.owner_component_movements(organization_id, owner_event_owner_allocation_id, property_id,
      owner_person_id, currency, event_date, month_start, component, signed_amount, movement_order, created_by)
    VALUES (a.organization_id, v_line, a.property_id, a.owner_person_id, a.currency, a.adjustment_date,
      pg_catalog.date_trunc('month', a.adjustment_date)::date, 'owner_due_to_ips', v_owed, v_order, v_actor);
  END IF;
  PERFORM pg_catalog.set_config('app.owner_balance_write_context', coalesce(v_old_context, ''), true);

  -- Open months from this one on must be prepared again.
  PERFORM pg_catalog.set_config('app.owner_balance_period_write_context', 'checked-rollforward-v1', true);
  UPDATE public.owner_balance_periods AS period
  SET status = 'stale', closed_revision_id = NULL, blocked_reason_code = NULL, blocked_reason_detail = NULL,
    stale_at = pg_catalog.now(), stale_reason = 'owner_balance_adjustment:' || a.id::text
  WHERE period.organization_id = a.organization_id AND period.property_id = a.property_id
    AND period.owner_person_id = a.owner_person_id AND period.currency = a.currency
    AND period.status <> 'closed'
    AND period.month_start >= pg_catalog.date_trunc('month', a.adjustment_date)::date;
  PERFORM pg_catalog.set_config('app.owner_balance_period_write_context', '', true);

  INSERT INTO public.activity_logs(organization_id, actor_id, entity_type, entity_id, action, new_values)
  VALUES (a.organization_id, v_actor, 'property', a.property_id,
    CASE WHEN a.reversal_of_id IS NOT NULL THEN 'owner_balance_adjustment_removed' ELSE 'owner_balance_adjustment_recorded' END,
    pg_catalog.jsonb_build_object('adjustmentId', a.id, 'ownerPersonId', a.owner_person_id, 'date', a.adjustment_date,
      'amount', a.signed_amount, 'toOwnerCash', v_cash, 'toOwedToIps', v_owed, 'reason', a.reason,
      'reversalOf', a.reversal_of_id, 'corrects', a.corrects_id, 'allocationSetId', v_set));

  RETURN pg_catalog.jsonb_build_object('adjustment_id', a.id, 'allocation_set_id', v_set,
    'owner_cash', pg_catalog.to_char(v_cash, 'FM999999999990.00'),
    'owed_to_ips', pg_catalog.to_char(v_owed, 'FM999999999990.00'),
    'date', a.adjustment_date, 'amount', pg_catalog.to_char(a.signed_amount, 'FM999999999990.00'));
END;
$$;
ALTER FUNCTION app_private.post_owner_balance_adjustment(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.post_owner_balance_adjustment(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION app_private.insert_owner_balance_adjustment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_date date,
  p_signed_amount numeric, p_reason text, p_reversal_of_id uuid, p_corrects_id uuid,
  p_idempotency_key text, p_payload_hash text
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_old_context text := pg_catalog.current_setting('app.owner_balance_write_context', true);
BEGIN
  PERFORM pg_catalog.set_config('app.owner_balance_write_context', 'checked-owner-balance-v1', true);
  INSERT INTO public.owner_balance_adjustments(organization_id, property_id, owner_person_id, currency,
    adjustment_date, signed_amount, reason, reversal_of_id, corrects_id, idempotency_key, payload_hash, created_by)
  VALUES (p_organization_id, p_property_id, p_owner_person_id, 'USD', p_date, p_signed_amount,
    pg_catalog.btrim(p_reason), p_reversal_of_id, p_corrects_id, p_idempotency_key, p_payload_hash, (SELECT auth.uid()))
  RETURNING id INTO v_id;
  PERFORM pg_catalog.set_config('app.owner_balance_write_context', coalesce(v_old_context, ''), true);
  RETURN v_id;
END;
$$;
ALTER FUNCTION app_private.insert_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,uuid,uuid,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.insert_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Exact retry of the same form returns the first result; other details under
-- the same key are refused.
CREATE FUNCTION app_private.owner_balance_adjustment_replay(
  p_organization_id uuid, p_idempotency_key text, p_payload_hash text
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE a public.owner_balance_adjustments%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.owner_balance_adjustments
    WHERE organization_id = p_organization_id AND idempotency_key = p_idempotency_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF a.payload_hash <> p_payload_hash OR a.created_by IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'idempotency_key_reused' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.jsonb_build_object('adjustment_id', a.id, 'status', 'replayed',
    'date', a.adjustment_date, 'amount', pg_catalog.to_char(a.signed_amount, 'FM999999999990.00'));
END;
$$;
ALTER FUNCTION app_private.owner_balance_adjustment_replay(uuid,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.owner_balance_adjustment_replay(uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.record_owner_balance_adjustment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid,
  p_adjustment_date date, p_signed_amount numeric, p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key text := pg_catalog.btrim(p_idempotency_key);
  v_hash text;
  v_replay jsonb;
  v_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.is_super_admin(p_organization_id) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_signed_amount IS NULL OR p_signed_amount = 0 OR p_signed_amount <> pg_catalog.round(p_signed_amount, 2)
    OR pg_catalog.abs(p_signed_amount) >= 100000000 THEN
    RAISE EXCEPTION 'owner_balance_adjustment_amount_invalid' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(pg_catalog.btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'owner_balance_adjustment_reason_required' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(coalesce(v_key, '')) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'owner_balance_adjustment_idempotency_key_invalid' USING ERRCODE = '22023';
  END IF;
  v_hash := app_private.canonical_financial_payload_hash(pg_catalog.jsonb_build_object(
    'command', 'record', 'property', p_property_id, 'owner', p_owner_person_id, 'date', p_adjustment_date,
    'amount', pg_catalog.to_char(p_signed_amount, 'FM999999999990.00'), 'reason', pg_catalog.btrim(p_reason)));
  v_replay := app_private.owner_balance_adjustment_replay(p_organization_id, v_key, v_hash);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;

  PERFORM app_private.prepare_owner_balance_adjustment(p_organization_id, p_property_id, p_owner_person_id,
    'USD', p_adjustment_date);
  v_replay := app_private.owner_balance_adjustment_replay(p_organization_id, v_key, v_hash);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  v_id := app_private.insert_owner_balance_adjustment(p_organization_id, p_property_id, p_owner_person_id,
    p_adjustment_date, p_signed_amount, p_reason, NULL, NULL, v_key, v_hash);
  RETURN app_private.post_owner_balance_adjustment(v_id, p_organization_id)
    || pg_catalog.jsonb_build_object('status', 'recorded');
END;
$$;

-- Removing or editing an adjustment never deletes it. It adds the opposite
-- amount on the ORIGINAL date (and, for an edit, the new adjustment).
CREATE FUNCTION app_private.change_owner_balance_adjustment(
  p_organization_id uuid, p_adjustment_id uuid, p_new_date date, p_new_amount numeric,
  p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  original public.owner_balance_adjustments%ROWTYPE;
  v_key text := pg_catalog.btrim(p_idempotency_key);
  v_editing boolean := p_new_amount IS NOT NULL;
  v_hash text;
  v_replay jsonb;
  v_removal uuid;
  v_replacement uuid;
  v_result jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.is_super_admin(p_organization_id) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_forbidden' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.length(pg_catalog.btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'owner_balance_adjustment_reason_required' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(coalesce(v_key, '')) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'owner_balance_adjustment_idempotency_key_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_editing AND (p_new_amount = 0 OR p_new_amount <> pg_catalog.round(p_new_amount, 2)
    OR pg_catalog.abs(p_new_amount) >= 100000000 OR p_new_date IS NULL) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_amount_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO original FROM public.owner_balance_adjustments
    WHERE organization_id = p_organization_id AND id = p_adjustment_id;
  IF NOT FOUND OR original.reversal_of_id IS NOT NULL THEN
    RAISE EXCEPTION 'owner_balance_adjustment_not_found' USING ERRCODE = '23503';
  END IF;
  v_hash := app_private.canonical_financial_payload_hash(pg_catalog.jsonb_build_object(
    'command', CASE WHEN v_editing THEN 'edit' ELSE 'remove' END, 'adjustment', original.id,
    'date', p_new_date, 'amount', pg_catalog.to_char(p_new_amount, 'FM999999999990.00'),
    'reason', pg_catalog.btrim(p_reason)));
  v_replay := app_private.owner_balance_adjustment_replay(p_organization_id, v_key || ':remove', v_hash);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;

  -- Lock both months in date order before reading the current state.
  PERFORM app_private.prepare_owner_balance_adjustment(p_organization_id, original.property_id,
    original.owner_person_id, original.currency, least(original.adjustment_date, coalesce(p_new_date, original.adjustment_date)));
  IF v_editing AND p_new_date <> original.adjustment_date THEN
    PERFORM app_private.prepare_owner_balance_adjustment(p_organization_id, original.property_id,
      original.owner_person_id, original.currency, greatest(original.adjustment_date, p_new_date));
  END IF;
  v_replay := app_private.owner_balance_adjustment_replay(p_organization_id, v_key || ':remove', v_hash);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  IF EXISTS (SELECT 1 FROM public.owner_balance_adjustments r
    WHERE r.organization_id = original.organization_id AND r.reversal_of_id = original.id) THEN
    RAISE EXCEPTION 'owner_balance_adjustment_already_removed' USING ERRCODE = '23505';
  END IF;
  IF v_editing AND p_new_date = original.adjustment_date AND p_new_amount = original.signed_amount
    AND pg_catalog.btrim(p_reason) = original.reason THEN
    RAISE EXCEPTION 'owner_balance_adjustment_unchanged' USING ERRCODE = '22023';
  END IF;

  v_removal := app_private.insert_owner_balance_adjustment(p_organization_id, original.property_id,
    original.owner_person_id, original.adjustment_date, -original.signed_amount,
    CASE WHEN v_editing THEN 'Edited: ' || pg_catalog.btrim(p_reason) ELSE pg_catalog.btrim(p_reason) END,
    original.id, NULL, v_key || ':remove', v_hash);
  v_result := pg_catalog.jsonb_build_object('removed', app_private.post_owner_balance_adjustment(v_removal, p_organization_id));
  IF v_editing THEN
    v_replacement := app_private.insert_owner_balance_adjustment(p_organization_id, original.property_id,
      original.owner_person_id, p_new_date, p_new_amount, p_reason, NULL, original.id, v_key || ':replace', v_hash);
    v_result := v_result || pg_catalog.jsonb_build_object('replacement',
      app_private.post_owner_balance_adjustment(v_replacement, p_organization_id));
  END IF;
  RETURN v_result || pg_catalog.jsonb_build_object('status', CASE WHEN v_editing THEN 'edited' ELSE 'removed' END,
    'adjustment_id', coalesce(v_replacement, v_removal));
END;
$$;
ALTER FUNCTION app_private.change_owner_balance_adjustment(uuid,uuid,date,numeric,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.change_owner_balance_adjustment(uuid,uuid,date,numeric,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.remove_owner_balance_adjustment(
  p_organization_id uuid, p_adjustment_id uuid, p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.change_owner_balance_adjustment(p_organization_id, p_adjustment_id, NULL, NULL,
    p_reason, p_idempotency_key);
$$;
CREATE FUNCTION public.correct_owner_balance_adjustment(
  p_organization_id uuid, p_adjustment_id uuid, p_adjustment_date date, p_signed_amount numeric,
  p_reason text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_signed_amount IS NULL OR p_adjustment_date IS NULL THEN
    RAISE EXCEPTION 'owner_balance_adjustment_amount_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN app_private.change_owner_balance_adjustment(p_organization_id, p_adjustment_id, p_adjustment_date,
    p_signed_amount, p_reason, p_idempotency_key);
END;
$$;

ALTER FUNCTION public.record_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,text) OWNER TO postgres;
ALTER FUNCTION public.remove_owner_balance_adjustment(uuid,uuid,text,text) OWNER TO postgres;
ALTER FUNCTION public.correct_owner_balance_adjustment(uuid,uuid,date,numeric,text,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,text),
  public.remove_owner_balance_adjustment(uuid,uuid,text,text),
  public.correct_owner_balance_adjustment(uuid,uuid,date,numeric,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_owner_balance_adjustment(uuid,uuid,uuid,date,numeric,text,text),
  public.remove_owner_balance_adjustment(uuid,uuid,text,text),
  public.correct_owner_balance_adjustment(uuid,uuid,date,numeric,text,text)
  TO authenticated;

COMMIT;
