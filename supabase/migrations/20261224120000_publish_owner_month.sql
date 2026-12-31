BEGIN;
-- Publishing one owner's month keeps a copy of exactly what the owner was sent.
-- It locks nothing: staff can still fix any entry, and the difference between the
-- entry now and what was sent is counted in the first month not yet published.
CREATE TABLE public.owner_month_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  property_id uuid NOT NULL,
  owner_person_id uuid NOT NULL,
  currency public.currency_code NOT NULL,
  month_start date NOT NULL,
  opening_balance numeric(14,2) NOT NULL,
  closing_balance numeric(14,2) NOT NULL,
  financial_generation integer NOT NULL DEFAULT 0,
  published_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  published_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  CONSTRAINT owner_month_statements_org_id_unique UNIQUE (organization_id, id),
  CONSTRAINT owner_month_statements_month_unique
    UNIQUE (organization_id, property_id, owner_person_id, currency, month_start, financial_generation),
  CONSTRAINT owner_month_statements_property_fk FOREIGN KEY (organization_id, property_id)
    REFERENCES public.properties(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_month_statements_owner_fk FOREIGN KEY (organization_id, owner_person_id)
    REFERENCES public.people(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_month_statements_month_check CHECK (month_start = pg_catalog.date_trunc('month', month_start::timestamp)::date)
);
CREATE INDEX owner_month_statements_owner_idx ON public.owner_month_statements (owner_person_id);
CREATE INDEX owner_month_statements_published_by_idx ON public.owner_month_statements (published_by);

CREATE TABLE public.owner_month_statement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  statement_id uuid NOT NULL,
  unit_id uuid, lease_id uuid,
  kind text NOT NULL, happened_on date NOT NULL,
  amount numeric(14,2) NOT NULL, owner_effect numeric(14,2) NOT NULL, deposit_effect numeric(14,2) NOT NULL,
  note text, payee text, source_type text NOT NULL, source_id uuid NOT NULL, corrects_source_id uuid,
  typed_at timestamptz, typed_by uuid, carried_forward boolean NOT NULL,
  CONSTRAINT owner_month_statement_lines_statement_fk FOREIGN KEY (organization_id, statement_id)
    REFERENCES public.owner_month_statements(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT owner_month_statement_lines_once UNIQUE (statement_id, source_type, source_id)
);
CREATE INDEX owner_month_statement_lines_statement_idx ON public.owner_month_statement_lines (organization_id, statement_id);

ALTER TABLE public.owner_month_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_month_statement_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_month_statements, public.owner_month_statement_lines FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.owner_month_statements, public.owner_month_statement_lines TO authenticated, service_role;
CREATE POLICY owner_month_statements_select ON public.owner_month_statements FOR SELECT TO authenticated
  USING (app_private.can_read_finance_property(organization_id, property_id)
    AND app_private.financial_row_is_current(organization_id, financial_generation));
CREATE POLICY owner_month_statement_lines_select ON public.owner_month_statement_lines FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.owner_month_statements s
    WHERE s.organization_id=owner_month_statement_lines.organization_id AND s.id=owner_month_statement_lines.statement_id));

-- What was sent never changes. Only the reviewed finance reset may remove it.
CREATE FUNCTION app_private.guard_owner_month_statement_unchanged() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user = 'postgres' AND app_private.financial_reset_action_allowed(TG_RELID,TG_OP,to_jsonb(OLD),
    CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW) END) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'owner_month_statement_immutable' USING ERRCODE='55000';
END;
$$;
REVOKE ALL ON FUNCTION app_private.guard_owner_month_statement_unchanged() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER a0_financial_generation BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_financial_generation_row();
CREATE TRIGGER "000_financial_reset_row_action" BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.begin_financial_reset_row_action();
CREATE TRIGGER a_financial_write_fence BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_financial_write_row();
CREATE TRIGGER guard_owner_month_statements_unchanged BEFORE UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_owner_month_statement_unchanged();
CREATE TRIGGER privileged_email_step_up_enforcement BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.enforce_privileged_email_step_up_on_organization_mutation();
CREATE TRIGGER financial_report_source_revision AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.advance_financial_report_source_revision();
CREATE TRIGGER zzzz_financial_reset_row_action_complete AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.finish_financial_reset_row_action();
CREATE TRIGGER zzzzz_financial_reset_checkpoint_seal AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statements
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_financial_reset_checkpoint_row();
CREATE TRIGGER "000_financial_reset_row_action" BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.begin_financial_reset_row_action();
CREATE TRIGGER a_financial_write_fence BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_financial_write_row();
CREATE TRIGGER guard_owner_month_statement_lines_unchanged BEFORE UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_owner_month_statement_unchanged();
CREATE TRIGGER privileged_email_step_up_enforcement BEFORE INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.enforce_privileged_email_step_up_on_organization_mutation();
CREATE TRIGGER financial_report_source_revision AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.advance_financial_report_source_revision();
CREATE TRIGGER zzzz_financial_reset_row_action_complete AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.finish_financial_reset_row_action();
CREATE TRIGGER zzzzz_financial_reset_checkpoint_seal AFTER INSERT OR UPDATE OR DELETE ON public.owner_month_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_financial_reset_checkpoint_row();

-- A published month reads what was sent. Everything else is the money list, less
-- what was already sent, in the entry's own month or the first one still open.
CREATE OR REPLACE VIEW public.owner_statement_moves WITH (security_invoker = true) AS
WITH sent AS (
  SELECT s.property_id, s.owner_person_id, s.currency, s.month_start, l.*
  FROM public.owner_month_statements s
  JOIN public.owner_month_statement_lines l ON l.organization_id=s.organization_id AND l.statement_id=s.id
  WHERE app_private.financial_row_is_current(s.organization_id, s.financial_generation)
), sent_entries AS (
  SELECT organization_id, property_id, owner_person_id, currency, source_type, source_id,
    sum(amount) AS amount, sum(owner_effect) AS owner_effect, sum(deposit_effect) AS deposit_effect
  FROM sent GROUP BY organization_id, property_id, owner_person_id, currency, source_type, source_id
), last_sent AS (
  SELECT s.organization_id, s.property_id, s.owner_person_id, s.currency, max(s.month_start) AS month_start
  FROM public.owner_month_statements s
  WHERE app_private.financial_row_is_current(s.organization_id, s.financial_generation)
  GROUP BY s.organization_id, s.property_id, s.owner_person_id, s.currency
), open_moves AS (
  SELECT m.organization_id, m.property_id, m.unit_id, m.lease_id, m.owner_person_id, m.currency, m.kind, m.happened_on,
    (m.amount-coalesce(e.amount,0))::numeric AS amount,
    (m.owner_effect-coalesce(e.owner_effect,0))::numeric AS owner_effect,
    (m.deposit_effect-coalesce(e.deposit_effect,0))::numeric AS deposit_effect,
    m.note, m.payee, m.source_type, m.source_id,
    CASE WHEN e.source_id IS NULL THEN m.corrects_source_id ELSE m.source_id END AS corrects_source_id,
    m.typed_at, m.typed_by, m.not_clear, m.not_clear_note
  FROM public.money_moves m
  LEFT JOIN sent_entries e ON e.organization_id=m.organization_id AND e.property_id=m.property_id
    AND e.owner_person_id=m.owner_person_id AND e.currency=m.currency
    AND e.source_type=m.source_type AND e.source_id=m.source_id
  WHERE e.source_id IS NULL OR m.owner_effect<>e.owner_effect OR m.amount<>e.amount OR m.deposit_effect<>e.deposit_effect
  UNION ALL
  -- Sent to the owner, then taken out of the list.
  SELECT x.organization_id, x.property_id, x.unit_id, x.lease_id, x.owner_person_id, x.currency, x.kind, x.happened_on,
    -e.amount::numeric, -e.owner_effect::numeric, -e.deposit_effect::numeric,
    x.note, x.payee, x.source_type, x.source_id, x.source_id, x.typed_at, x.typed_by, false, NULL
  FROM sent_entries e
  JOIN LATERAL (
    SELECT * FROM sent WHERE sent.organization_id=e.organization_id AND sent.property_id=e.property_id
      AND sent.owner_person_id=e.owner_person_id AND sent.currency=e.currency
      AND sent.source_type=e.source_type AND sent.source_id=e.source_id
    ORDER BY sent.month_start DESC LIMIT 1) x ON true
  LEFT JOIN public.money_moves m ON m.organization_id=e.organization_id AND m.property_id=e.property_id
    AND m.owner_person_id=e.owner_person_id AND m.currency=e.currency
    AND m.source_type=e.source_type AND m.source_id=e.source_id
  WHERE m.source_id IS NULL AND (e.amount<>0 OR e.owner_effect<>0 OR e.deposit_effect<>0)
)
SELECT organization_id, property_id, unit_id, lease_id, owner_person_id, currency, kind, happened_on,
  amount::numeric(14,2) AS amount, owner_effect::numeric(14,2) AS owner_effect, deposit_effect::numeric(14,2) AS deposit_effect, note, payee, source_type, source_id, corrects_source_id, typed_at, typed_by,
  false AS not_clear, NULL::text AS not_clear_note, month_start AS statement_month, carried_forward
FROM sent
UNION ALL
SELECT o.organization_id, o.property_id, o.unit_id, o.lease_id, o.owner_person_id, o.currency, o.kind, o.happened_on,
  o.amount::numeric(14,2), o.owner_effect::numeric(14,2), o.deposit_effect::numeric(14,2), o.note, o.payee, o.source_type, o.source_id, o.corrects_source_id,
  o.typed_at, o.typed_by, o.not_clear, o.not_clear_note, place.month, place.month>date_trunc('month',o.happened_on)::date
FROM open_moves o
LEFT JOIN last_sent ON last_sent.organization_id=o.organization_id AND last_sent.property_id=o.property_id
  AND last_sent.owner_person_id=o.owner_person_id AND last_sent.currency=o.currency
CROSS JOIN LATERAL (SELECT greatest(date_trunc('month',o.happened_on)::date,
  (last_sent.month_start+interval '1 month')::date) AS month) place;

DROP FUNCTION public.get_owner_statement_months(uuid,date);
CREATE FUNCTION public.get_owner_statement_months(p_organization_id uuid, p_month date)
RETURNS TABLE (
  property_id uuid, property_label text, unit_label text, owner_person_id uuid, owner_name text,
  opening_balance numeric, rent_collected numeric, rent_paid_to_owner numeric, costs numeric, management_fee numeric,
  paid_to_owner numeric, other_changes numeric, closing_balance numeric, paid_later numeric,
  entry_count bigint, carried_forward_count bigint, not_clear_count bigint, earlier_open_month date, published_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- Access is checked once per property here, not once per entry: the list covers
  -- the whole company, and the checks took longer than the sums.
  WITH allowed AS MATERIALIZED (
    SELECT p.id FROM public.properties p
    WHERE p.organization_id=p_organization_id AND app_private.can_read_finance_property(p_organization_id,p.id)
  ), period AS (
    SELECT pg_catalog.date_trunc('month',p_month)::date AS first_day,
      (pg_catalog.date_trunc('month',p_month)+interval '1 month - 1 day')::date AS last_day
  ), published AS (
    SELECT s.property_id, s.owner_person_id, s.month_start, s.published_at FROM public.owner_month_statements s
    WHERE s.organization_id=p_organization_id AND s.currency='USD'
      AND app_private.financial_row_is_current(s.organization_id,s.financial_generation)
  ), moves AS (
    SELECT m.*, m.statement_month=period.first_day AS this_month, m.statement_month>period.first_day AS later
    FROM public.owner_statement_moves m CROSS JOIN period
    WHERE m.organization_id=p_organization_id AND m.currency='USD' AND m.owner_person_id IS NOT NULL
      AND m.property_id IN (SELECT id FROM allowed)
      AND (m.statement_month<=period.first_day OR m.kind='paid_to_owner')
  ), totals AS (
    SELECT m.property_id, m.owner_person_id,
      -- A typed starting balance is where the owner started, not something that happened.
      coalesce(sum(m.owner_effect) FILTER (WHERE NOT m.later AND (NOT m.this_month
        OR (m.kind='starting_balance' AND NOT m.carried_forward))),0) AS opening,
      coalesce(sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind IN ('rent_received','deposit_used_for_rent')),0) AS rent,
      coalesce(sum(m.amount) FILTER (WHERE m.this_month AND m.kind='rent_paid_to_owner'),0) AS rent_direct,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='cost'),0) AS costs,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='management_fee'),0) AS fees,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.this_month AND m.kind='paid_to_owner'),0) AS paid,
      coalesce(sum(m.owner_effect) FILTER (WHERE NOT m.later),0) AS closing,
      coalesce(-sum(m.owner_effect) FILTER (WHERE m.later),0) AS paid_later,
      count(*) FILTER (WHERE m.this_month) AS entries,
      count(*) FILTER (WHERE m.this_month AND m.carried_forward) AS late,
      count(*) FILTER (WHERE m.this_month AND m.not_clear) AS unclear,
      min(m.statement_month) FILTER (WHERE NOT m.later AND NOT m.this_month AND NOT EXISTS (
        SELECT FROM published p WHERE p.property_id=m.property_id AND p.owner_person_id=m.owner_person_id
          AND p.month_start=m.statement_month)) AS earlier_open
    FROM moves m GROUP BY m.property_id, m.owner_person_id
  ), accounts AS (
    SELECT t.property_id, t.owner_person_id FROM totals t WHERE t.entries>0 OR t.closing<>0
    UNION
    SELECT o.property_id, o.person_id FROM public.property_owners o CROSS JOIN period
    WHERE o.organization_id=p_organization_id AND o.is_primary AND o.archived_at IS NULL
      AND (o.started_on IS NULL OR o.started_on<=period.last_day) AND (o.ended_on IS NULL OR o.ended_on>=period.first_day)
  )
  SELECT a.property_id, p.name, units.label, a.owner_person_id, person.display_name,
    coalesce(t.opening,0)::numeric(14,2), coalesce(t.rent,0)::numeric(14,2), coalesce(t.rent_direct,0)::numeric(14,2),
    coalesce(t.costs,0)::numeric(14,2), coalesce(t.fees,0)::numeric(14,2), coalesce(t.paid,0)::numeric(14,2),
    (coalesce(t.closing,0)-coalesce(t.opening,0)-coalesce(t.rent,0)+coalesce(t.costs,0)+coalesce(t.fees,0)+coalesce(t.paid,0))::numeric(14,2),
    coalesce(t.closing,0)::numeric(14,2), coalesce(t.paid_later,0)::numeric(14,2),
    coalesce(t.entries,0), coalesce(t.late,0), coalesce(t.unclear,0), t.earlier_open, published.published_at
  FROM accounts a
  CROSS JOIN period
  JOIN allowed ON allowed.id=a.property_id
  JOIN public.properties p ON p.organization_id=p_organization_id AND p.id=a.property_id
  LEFT JOIN public.people person ON person.organization_id=p_organization_id AND person.id=a.owner_person_id
  LEFT JOIN totals t ON t.property_id=a.property_id AND t.owner_person_id=a.owner_person_id
  LEFT JOIN published ON published.property_id=a.property_id AND published.owner_person_id=a.owner_person_id
    AND published.month_start=period.first_day
  LEFT JOIN LATERAL (
    SELECT pg_catalog.string_agg(u.unit_number,', ' ORDER BY u.unit_number) AS label FROM public.units u
    WHERE u.organization_id=p_organization_id AND u.property_id=a.property_id AND u.archived_at IS NULL
  ) units ON true
  WHERE p.archived_at IS NULL OR t.entries>0
  ORDER BY units.label NULLS LAST, p.name, person.display_name, a.owner_person_id
$$;
REVOKE ALL ON FUNCTION public.get_owner_statement_months(uuid,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_owner_statement_months(uuid,date) TO authenticated;

CREATE FUNCTION public.publish_owner_month_statement(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_month date, p_expected_closing numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_month date := pg_catalog.date_trunc('month',p_month)::date;
  v_today date;
  v_generation integer;
  v_id uuid;
  v_opening numeric(14,2);
  v_closing numeric(14,2);
  v_unclear bigint;
  v_earlier date;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT app_private.can_publish_owner_statement(p_organization_id)
    OR NOT app_private.can_read_finance_property(p_organization_id,p_property_id) THEN
    RAISE EXCEPTION 'owner_month_publish_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'owner_month_statement:'||p_organization_id||':'||p_property_id||':'||p_owner_person_id,0));
  SELECT coalesce((SELECT c.generation FROM app_private.financial_write_controls c WHERE c.organization_id=p_organization_id),0)
    INTO v_generation;
  -- Pressing Publish twice publishes once.
  SELECT s.id INTO v_id FROM public.owner_month_statements s
  WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id AND s.owner_person_id=p_owner_person_id
    AND s.currency='USD' AND s.month_start=v_month AND s.financial_generation=v_generation;
  IF FOUND THEN RETURN v_id; END IF;

  SELECT (pg_catalog.now() AT TIME ZONE o.operational_timezone)::date INTO STRICT v_today
    FROM public.organizations o WHERE o.id=p_organization_id;
  IF v_month IS NULL OR v_month>=pg_catalog.date_trunc('month',v_today)::date THEN
    RAISE EXCEPTION 'owner_month_not_ended' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_month_statements s
    WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id AND s.owner_person_id=p_owner_person_id
      AND s.currency='USD' AND s.month_start>v_month AND s.financial_generation=v_generation) THEN
    RAISE EXCEPTION 'owner_month_later_published' USING ERRCODE='55000';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS pg_temp.owner_month_publish_moves (LIKE public.owner_statement_moves) ON COMMIT DROP;
  TRUNCATE pg_temp.owner_month_publish_moves;
  INSERT INTO pg_temp.owner_month_publish_moves SELECT m.* FROM public.owner_statement_moves m
  WHERE m.organization_id=p_organization_id AND m.property_id=p_property_id AND m.owner_person_id=p_owner_person_id
    AND m.currency='USD' AND m.statement_month<=v_month;
  SELECT coalesce(sum(m.owner_effect) FILTER (WHERE m.statement_month<v_month
        OR (m.kind='starting_balance' AND NOT m.carried_forward)),0),
      coalesce(sum(m.owner_effect),0),
      count(*) FILTER (WHERE m.statement_month=v_month AND m.not_clear),
      min(m.statement_month) FILTER (WHERE m.statement_month<v_month AND NOT EXISTS (
        SELECT FROM public.owner_month_statements s WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id
          AND s.owner_person_id=p_owner_person_id AND s.currency='USD' AND s.month_start=m.statement_month
          AND s.financial_generation=v_generation))
    INTO v_opening, v_closing, v_unclear, v_earlier
  FROM pg_temp.owner_month_publish_moves m;
  IF v_earlier IS NOT NULL THEN RAISE EXCEPTION 'owner_month_earlier_open:%',v_earlier USING ERRCODE='55000'; END IF;
  IF v_unclear>0 THEN RAISE EXCEPTION 'owner_month_not_clear' USING ERRCODE='55000'; END IF;
  IF p_expected_closing IS DISTINCT FROM v_closing THEN RAISE EXCEPTION 'owner_month_changed' USING ERRCODE='40001'; END IF;

  INSERT INTO public.owner_month_statements(organization_id,property_id,owner_person_id,currency,month_start,
    opening_balance,closing_balance,published_by)
  VALUES (p_organization_id,p_property_id,p_owner_person_id,'USD',v_month,v_opening,v_closing,(SELECT auth.uid()))
  RETURNING id INTO v_id;
  INSERT INTO public.owner_month_statement_lines(organization_id,statement_id,unit_id,lease_id,kind,happened_on,amount,
    owner_effect,deposit_effect,note,payee,source_type,source_id,corrects_source_id,typed_at,typed_by,carried_forward)
  SELECT p_organization_id,v_id,m.unit_id,m.lease_id,m.kind,m.happened_on,m.amount,m.owner_effect,m.deposit_effect,
    m.note,m.payee,m.source_type,m.source_id,m.corrects_source_id,m.typed_at,m.typed_by,m.carried_forward
  FROM pg_temp.owner_month_publish_moves m WHERE m.statement_month=v_month;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_owner_month_statement(uuid,uuid,uuid,date,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_owner_month_statement(uuid,uuid,uuid,date,numeric) TO authenticated;
COMMIT;
