-- Before staff pay an owner, Nestory asks about earlier months where IPS received
-- money for that owner and no owner payment is recorded: "Was the owner already
-- paid?" Old payments kept only in Excel or paper were the way to pay twice.
-- This saves the answer. It never changes a balance, a payment or a statement.
BEGIN;

CREATE TABLE public.owner_earlier_payment_answers (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  property_id uuid NOT NULL,
  owner_person_id uuid NOT NULL,
  month_start date NOT NULL CHECK (extract(day FROM month_start) = 1),
  answer text NOT NULL CHECK (answer IN ('already_paid', 'not_paid_yet')),
  answered_at timestamptz NOT NULL DEFAULT now(),
  answered_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  PRIMARY KEY (organization_id, property_id, owner_person_id, month_start),
  FOREIGN KEY (organization_id, property_id)
    REFERENCES public.properties(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, owner_person_id)
    REFERENCES public.people(organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX owner_earlier_payment_answers_owner_idx
  ON public.owner_earlier_payment_answers (organization_id, owner_person_id);
CREATE INDEX owner_earlier_payment_answers_answered_by_idx
  ON public.owner_earlier_payment_answers (answered_by);

ALTER TABLE public.owner_earlier_payment_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.owner_earlier_payment_answers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.owner_earlier_payment_answers TO authenticated;
CREATE POLICY owner_earlier_payment_answers_select ON public.owner_earlier_payment_answers
  FOR SELECT TO authenticated
  USING (app_private.can_access_property(
    organization_id, property_id, 'finance.view'::public.organization_permission_key));
CREATE TRIGGER privileged_email_step_up_enforcement BEFORE INSERT OR UPDATE OR DELETE
  ON public.owner_earlier_payment_answers FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_privileged_email_step_up_on_organization_mutation();
COMMENT ON TABLE public.owner_earlier_payment_answers IS
  'Staff answer to "Was the owner already paid?" for one property, owner and ended month. Never changes money.';

-- Ended months with money for this owner and no live owner payment dated in them.
-- "already_paid" is still returned: the month is only settled once the payment is recorded.
CREATE FUNCTION app_private.owner_months_without_payment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid
)
RETURNS TABLE (month_start date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT money.month_start FROM (
    SELECT movement.month_start
    FROM public.owner_component_movements AS movement
    WHERE movement.organization_id = p_organization_id
      AND movement.property_id = p_property_id
      AND movement.owner_person_id = p_owner_person_id
      AND movement.component = 'ips_held_owner_cash'
      AND movement.signed_amount > 0
      AND movement.reversal_of_movement_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.owner_component_movements AS reversal
        WHERE reversal.organization_id = movement.organization_id
          AND reversal.reversal_of_movement_id = movement.id)
    UNION
    SELECT pg_catalog.date_trunc('month', opening.effective_date)::date
    FROM public.owner_opening_balance_entries AS opening
    WHERE opening.organization_id = p_organization_id
      AND opening.property_id = p_property_id
      AND opening.owner_person_id = p_owner_person_id
      AND opening.component = 'ips_held_owner_cash'
    GROUP BY 1 HAVING sum(opening.signed_amount) > 0
  ) AS money
  WHERE money.month_start < pg_catalog.date_trunc('month',
      app_private.rent_business_date(p_organization_id, pg_catalog.statement_timestamp()))::date
    -- Months before the books start in Nestory cannot take a payment.
    AND money.month_start >= coalesce((
      SELECT pg_catalog.date_trunc('month', control.financial_start_date)::date
      FROM app_private.financial_write_controls AS control
      WHERE control.organization_id = p_organization_id), '-infinity'::date)
    AND NOT EXISTS (
      SELECT 1 FROM public.property_withdrawals AS payment
      WHERE payment.organization_id = p_organization_id
        AND payment.property_id = p_property_id
        AND payment.owner_person_id = p_owner_person_id
        AND payment.withdrawal_date >= money.month_start
        AND payment.withdrawal_date < money.month_start + interval '1 month'
        AND payment.reversal_of_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.property_withdrawals AS reversal
          WHERE reversal.organization_id = payment.organization_id
            AND reversal.reversal_of_id = payment.id));
$$;
REVOKE ALL ON FUNCTION app_private.owner_months_without_payment(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.list_owner_months_without_payment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid
)
RETURNS TABLE (month_start date, answer text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.assert_property_permission(p_organization_id, p_property_id, 'finance.record_payments');
  RETURN QUERY
  SELECT unpaid.month_start, saved.answer
  FROM app_private.owner_months_without_payment(p_organization_id, p_property_id, p_owner_person_id) AS unpaid
  LEFT JOIN public.owner_earlier_payment_answers AS saved
    ON saved.organization_id = p_organization_id AND saved.property_id = p_property_id
    AND saved.owner_person_id = p_owner_person_id AND saved.month_start = unpaid.month_start
  ORDER BY unpaid.month_start;
END;
$$;
REVOKE ALL ON FUNCTION public.list_owner_months_without_payment(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_owner_months_without_payment(uuid, uuid, uuid) TO authenticated;

-- Saving again replaces the answer, so staff can change it or press twice.
CREATE FUNCTION public.answer_owner_earlier_payment(
  p_organization_id uuid, p_property_id uuid, p_owner_person_id uuid, p_months date[], p_answer text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := app_private.assert_property_permission(p_organization_id, p_property_id, 'finance.record_payments');
  IF p_answer IS NULL OR p_answer NOT IN ('already_paid', 'not_paid_yet') THEN
    RAISE EXCEPTION 'Choose an answer' USING ERRCODE = '22023';
  END IF;
  -- A month that was paid or cancelled meanwhile no longer needs an answer.
  INSERT INTO public.owner_earlier_payment_answers AS saved
    (organization_id, property_id, owner_person_id, month_start, answer, answered_by)
  SELECT p_organization_id, p_property_id, p_owner_person_id, unpaid.month_start, p_answer, v_actor
  FROM app_private.owner_months_without_payment(p_organization_id, p_property_id, p_owner_person_id) AS unpaid
  WHERE unpaid.month_start = ANY (p_months)
  ON CONFLICT (organization_id, property_id, owner_person_id, month_start) DO UPDATE
    SET answer = excluded.answer, answered_at = now(), answered_by = excluded.answered_by;
END;
$$;
REVOKE ALL ON FUNCTION public.answer_owner_earlier_payment(uuid, uuid, uuid, date[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_owner_earlier_payment(uuid, uuid, uuid, date[], text) TO authenticated;

COMMIT;
