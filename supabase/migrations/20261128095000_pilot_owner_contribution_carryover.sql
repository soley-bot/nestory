-- A source reference in this namespace explicitly selects a posted contribution.
-- Free-text descriptions of cash or balances never select or change a transaction.
CREATE FUNCTION app_private.check_owner_contribution_carryover(r public.owner_opening_balance_requests)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  source public.owner_cash_events%ROWTYPE;
  target public.owner_opening_balance_entries%ROWTYPE;
  prefix constant text := 'urn:nestory:owner-contribution:';
BEGIN
  IF r.organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'
    OR r.request_kind <> 'correction' OR r.component <> 'ips_held_owner_cash' OR r.currency <> 'USD'
    OR NOT EXISTS (SELECT 1 FROM app_private.financial_write_controls w WHERE w.organization_id=r.organization_id
      AND w.status='open' AND w.financial_start_date=r.effective_date)
    OR r.source_reference !~ '^urn:nestory:owner-contribution:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN
    RAISE EXCEPTION 'invalid_owner_carryover_scope' USING ERRCODE='22023';
  END IF;
  SELECT * INTO target FROM public.owner_opening_balance_entries
    WHERE organization_id=r.organization_id AND id=r.correction_of_entry_id;
  SELECT * INTO source FROM public.owner_cash_events
    WHERE organization_id=r.organization_id AND id=substr(r.source_reference,length(prefix)+1)::uuid
      AND property_id=r.property_id AND owner_person_id=r.owner_person_id AND currency=r.currency
      AND event_type='owner_contribution' AND event_date=r.effective_date AND unit_id IS NOT NULL
      AND amount>0 AND reversal_of_id IS NULL;
  IF target.id IS NULL OR source.id IS NULL OR r.proposed_amount <> target.signed_amount + source.amount
    OR EXISTS (SELECT 1 FROM public.owner_cash_events rev WHERE rev.organization_id=r.organization_id AND rev.reversal_of_id=source.id) THEN
    RAISE EXCEPTION 'owner_carryover_source_changed' USING ERRCODE='23514';
  END IF;
  RETURN source.id;
END; $$;
ALTER FUNCTION app_private.check_owner_contribution_carryover(public.owner_opening_balance_requests) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.check_owner_contribution_carryover(public.owner_opening_balance_requests) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION app_private.validate_owner_carryover_request() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM app_private.check_owner_contribution_carryover(NEW);
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION app_private.validate_owner_carryover_request() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER validate_owner_carryover_request BEFORE INSERT ON public.owner_opening_balance_requests
  FOR EACH ROW WHEN (NEW.source_reference LIKE 'urn:nestory:owner-contribution:%')
  EXECUTE FUNCTION app_private.validate_owner_carryover_request();

CREATE FUNCTION app_private.settle_approved_owner_carryover() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  request public.owner_opening_balance_requests%ROWTYPE;
  contribution_id uuid;
BEGIN
  SELECT * INTO request FROM public.owner_opening_balance_requests r
    WHERE r.id=NEW.request_id AND r.organization_id=NEW.organization_id
      AND r.source_reference LIKE 'urn:nestory:owner-contribution:%';
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF request.status <> 'approved' OR request.reviewed_by IS DISTINCT FROM (SELECT auth.uid())
    OR request.submitted_by=request.reviewed_by THEN
    RAISE EXCEPTION 'owner_carryover_independent_review_required' USING ERRCODE='42501';
  END IF;
  contribution_id := app_private.check_owner_contribution_carryover(request);
  -- The reviewed opening and the contribution reversal commit together.
  PERFORM public.void_owner_contribution(request.organization_id,contribution_id,
    'Moved to the approved opening balance', 'opening-carryover:' || request.id::text);
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION app_private.settle_approved_owner_carryover() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER settle_approved_owner_carryover AFTER INSERT ON public.owner_opening_balance_entries
  FOR EACH ROW WHEN (NEW.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73' AND NEW.entry_kind='correction_replacement')
  EXECUTE FUNCTION app_private.settle_approved_owner_carryover();

CREATE UNIQUE INDEX owner_opening_approved_contribution_once
  ON public.owner_opening_balance_requests(organization_id,source_reference)
  WHERE status='approved' AND source_reference LIKE 'urn:nestory:owner-contribution:%';

-- A settlement can already be using some of the carried cash. Its immutable
-- reservation keeps the same consumer and amount. After approval, fund that
-- reservation from the replacement opening in every availability check.
CREATE VIEW app_private.owner_contribution_opening_transfers WITH (security_invoker=true) AS
  SELECT s.organization_id, m.id AS movement_id, e.id AS opening_id
  FROM public.owner_opening_balance_requests r
  JOIN public.owner_opening_balance_entries e ON e.organization_id=r.organization_id AND e.request_id=r.id
    AND e.entry_kind='correction_replacement' AND e.component='ips_held_owner_cash'
  JOIN public.owner_event_allocation_sets s ON s.organization_id=r.organization_id AND s.property_id=r.property_id
    AND s.source_type='owner_contribution' AND s.event_date=r.effective_date AND s.currency=r.currency
    AND r.source_reference='urn:nestory:owner-contribution:' || s.source_line_id::text
  JOIN public.owner_event_owner_allocations a ON a.organization_id=s.organization_id AND a.allocation_set_id=s.id
    AND a.owner_person_id=r.owner_person_id
  JOIN public.owner_component_movements m ON m.organization_id=a.organization_id AND m.owner_event_owner_allocation_id=a.id
    AND m.component='ips_held_owner_cash' AND m.signed_amount>0
  WHERE r.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73' AND r.status='approved' AND r.request_kind='correction'
    AND r.source_reference LIKE 'urn:nestory:owner-contribution:%';
ALTER VIEW app_private.owner_contribution_opening_transfers OWNER TO postgres;
REVOKE ALL ON app_private.owner_contribution_opening_transfers FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW app_private.owner_carryover_cash_reservations WITH (security_invoker=true) AS
SELECT c.id,c.organization_id,CASE WHEN t.opening_id IS NULL THEN c.source_movement_id END AS source_movement_id,
  c.consumer_movement_id,c.consumed_amount,c.created_at,c.created_by,coalesce(t.opening_id,c.source_opening_entry_id) AS source_opening_entry_id
FROM public.owner_cash_source_consumptions c
LEFT JOIN app_private.owner_contribution_opening_transfers t ON t.organization_id=c.organization_id AND t.movement_id=c.source_movement_id;
ALTER VIEW app_private.owner_carryover_cash_reservations OWNER TO postgres;
REVOKE ALL ON app_private.owner_carryover_cash_reservations FROM PUBLIC,anon,authenticated,service_role;

-- Keep canonical reservation inserts and all dependency checks. Only their
-- source lookup follows a reviewed cash-to-opening transfer.
DO $migration$
DECLARE target record; definition text; updated text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.allocate_owner_event_branch106(uuid,text,uuid,text)'::regprocedure,'0e1d5e4a99ba9b5bb746f86cad0c3f9fbb233ceb64eef67640bdefe03d6c7aff'),
    ('app_private.financial_reset_scoped_allocate_impl(uuid,uuid,text,uuid,text)'::regprocedure,'9a6806708fe246d56437e5be0eb5f1acde22dfcae89b06a8a6f57fc0992d58a2'),
    ('app_private.consume_owner_held_cash(uuid,uuid,uuid,public.currency_code,date,uuid,numeric,uuid)'::regprocedure,'5c2687b295b0ea973aea58e41743f5794186d629e1f67501a4a958e665801712'),
    ('app_private.guard_owner_opening_cash_dependency()'::regprocedure,'40492c9669c3ba5e671d8a97d80a42cf700f0397c700d8a54ff2bca90035c43e')
  ) AS f(id,hash) LOOP
    definition := replace(pg_get_functiondef(target.id),chr(13),'');
    IF encode(extensions.digest(definition,'sha256'),'hex') <> target.hash THEN
      RAISE EXCEPTION 'Unexpected owner cash reservation reader: %',target.id;
    END IF;
    updated := replace(replace(definition,'FROM public.owner_cash_source_consumptions AS consumption',
      'FROM app_private.owner_carryover_cash_reservations AS consumption'),'JOIN public.owner_cash_source_consumptions AS consumption',
      'JOIN app_private.owner_carryover_cash_reservations AS consumption');
    IF updated=definition THEN RAISE EXCEPTION 'Missing reservation lookup: %',target.id; END IF;
    -- Approval can reconcile an old payout before the contribution reversal is
    -- inserted. During that interval, only the replacement opening can fund it.
    updated := replace(updated,'AND positive_movement.signed_amount > 0',
      'AND positive_movement.signed_amount > 0 AND NOT EXISTS (SELECT 1 FROM app_private.owner_contribution_opening_transfers t
        WHERE t.organization_id=positive_movement.organization_id AND t.movement_id=positive_movement.id)');
    updated := replace(updated,'AND movement.signed_amount > 0',
      'AND movement.signed_amount > 0 AND NOT EXISTS (SELECT 1 FROM app_private.owner_contribution_opening_transfers t
        WHERE t.organization_id=movement.organization_id AND t.movement_id=movement.id)');
    EXECUTE updated;
  END LOOP;
END; $migration$;

-- Only cutover accounts with a reviewed transfer enter this projection. For
-- those accounts, every later replacement contributes its delta. An ordinary
-- property-wide correction has no unit attribution.
CREATE VIEW public.pilot_owner_opening_activity WITH (security_invoker=true) AS
WITH RECURSIVE transferred(organization_id,id) AS (
  SELECT r.organization_id,e.id
  FROM public.owner_opening_balance_requests r
  JOIN public.owner_opening_balance_entries e ON e.organization_id=r.organization_id AND e.request_id=r.id
    AND e.entry_kind='correction_replacement'
  WHERE r.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73' AND r.status='approved'
    AND r.component='ips_held_owner_cash' AND r.source_reference LIKE 'urn:nestory:owner-contribution:%'
  UNION
  SELECT r.organization_id,e.id FROM transferred t
  JOIN public.owner_opening_balance_requests r ON r.organization_id=t.organization_id AND r.correction_of_entry_id=t.id AND r.status='approved'
  JOIN public.owner_opening_balance_entries e ON e.organization_id=r.organization_id AND e.request_id=r.id
    AND e.entry_kind='correction_replacement'
)
SELECT e.organization_id,e.property_id,source.unit_id,e.effective_date,e.id AS entry_id,e.created_at,
  (e.signed_amount-coalesce(previous.signed_amount,0))::numeric(14,2) AS amount
FROM transferred t
JOIN public.owner_opening_balance_entries e ON e.organization_id=t.organization_id AND e.id=t.id
JOIN public.owner_opening_balance_requests r ON r.organization_id=e.organization_id AND r.id=e.request_id
LEFT JOIN public.owner_opening_balance_entries previous ON previous.organization_id=r.organization_id AND previous.id=r.correction_of_entry_id
LEFT JOIN public.owner_cash_events source ON source.organization_id=r.organization_id AND source.property_id=r.property_id
  AND r.source_reference='urn:nestory:owner-contribution:' || source.id::text
WHERE e.component='ips_held_owner_cash' AND r.status='approved'
  AND e.signed_amount<>coalesce(previous.signed_amount,0);
REVOKE ALL ON public.pilot_owner_opening_activity FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pilot_owner_opening_activity TO authenticated,service_role;

-- Carry forward the reviewed opening in the same account history and current cash totals.
CREATE OR REPLACE VIEW public.property_account_entries WITH (security_invoker=true) AS
 WITH events AS (
         SELECT allocation.organization_id,
            invoice.property_id,
            invoice.unit_id,
            invoice.lease_id,
            payment.received_date AS event_date,
            'rent_income'::text AS category,
                CASE
                    WHEN allocation.reversal_of_allocation_id IS NULL THEN 'Rent'::text
                    ELSE 'Rent reversal'::text
                END AS label,
                CASE
                    WHEN allocation.reversal_of_allocation_id IS NULL THEN 'Collected by IPS'::text
                    ELSE 'IPS collection reversed'::text
                END AS note,
            allocation.signed_amount AS amount,
            allocation.signed_amount AS balance_effect,
            'tenant_invoice_payment'::text AS source_type,
            allocation.id AS source_id,
            allocation.created_at
           FROM tenant_invoice_payment_allocations allocation
             JOIN tenant_invoice_payments payment ON payment.organization_id = allocation.organization_id AND payment.id = allocation.payment_id
             JOIN tenant_invoice_lines line ON line.organization_id = allocation.organization_id AND line.id = allocation.invoice_line_id
             JOIN tenant_invoices invoice ON invoice.organization_id = allocation.organization_id AND invoice.id = allocation.invoice_id
          WHERE line.line_type = 'rent'::text
        UNION ALL
         SELECT allocation.organization_id,
            invoice.property_id,
            invoice.unit_id,
            invoice.lease_id,
            confirmation.confirmed_date,
            'rent_income'::text AS text,
                CASE
                    WHEN allocation.reversal_of_allocation_id IS NULL THEN 'Rent'::text
                    ELSE 'Rent reversal'::text
                END AS text,
                CASE
                    WHEN allocation.reversal_of_allocation_id IS NULL THEN 'Collected by owner'::text
                    ELSE 'Owner collection reversed'::text
                END AS text,
            allocation.signed_amount,
            allocation.signed_amount,
            'owner_collection_confirmation'::text AS text,
            allocation.id,
            allocation.created_at
           FROM owner_collection_confirmation_allocations allocation
             JOIN owner_collection_confirmations confirmation ON confirmation.organization_id = allocation.organization_id AND confirmation.id = allocation.confirmation_id
             JOIN tenant_invoice_lines line ON line.organization_id = allocation.organization_id AND line.id = allocation.invoice_line_id
             JOIN tenant_invoices invoice ON invoice.organization_id = allocation.organization_id AND invoice.id = allocation.invoice_id
          WHERE line.line_type = 'rent'::text AND allocation.settlement_contract_version = 'owner_collection.v1'::text
        UNION ALL
         SELECT fee.organization_id,
            fee.property_id,
            invoice.unit_id,
            fee.lease_id,
            fee.fee_date,
            'management_fee_expense'::text AS text,
            'Management fee'::text AS text,
            NULL::text AS text,
            fee.amount,
            - fee.amount,
            'management_fee_occurrence'::text AS text,
            fee.id,
            fee.created_at
           FROM management_fee_occurrences fee
             JOIN tenant_invoices invoice ON invoice.organization_id = fee.organization_id AND invoice.id = fee.tenant_invoice_id
        UNION ALL
         SELECT responsibility.organization_id,
            responsibility.property_id,
            expense.unit_id,
            NULL::uuid AS uuid,
            expense.invoice_date,
            'owner_expense'::text AS text,
            responsibility.customer_label,
            expense.vendor_label,
            responsibility.customer_total_amount,
            - responsibility.customer_total_amount,
            'ips_expense_responsibility'::text AS text,
            responsibility.id,
            responsibility.created_at
           FROM ips_expense_responsibilities responsibility
             JOIN finance_expense_items expense ON expense.organization_id = responsibility.organization_id AND expense.id = responsibility.finance_expense_item_id
          WHERE responsibility.responsibility = 'owner'::text
        UNION ALL
         SELECT adjustment.organization_id,
            adjustment.property_id,
            expense.unit_id,
            NULL::uuid AS uuid,
            adjustment.adjustment_date,
            'owner_expense_reversal'::text AS text,
            'Expense reversal'::text AS text,
            adjustment.reason,
            adjustment.amount,
            - adjustment.amount,
            'expense_customer_adjustment'::text AS text,
            adjustment.id,
            adjustment.created_at
           FROM expense_customer_adjustments adjustment
             JOIN expense_submissions submission ON submission.organization_id = adjustment.organization_id AND submission.id = adjustment.submission_id
             JOIN finance_expense_items expense ON expense.organization_id = submission.organization_id AND expense.id = submission.approved_finance_expense_item_id
          WHERE adjustment.responsibility = 'owner'::text
        UNION ALL
         SELECT withdrawal.organization_id,
            withdrawal.property_id,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            withdrawal.withdrawal_date,
            'withdrawal'::text AS text,
                CASE
                    WHEN withdrawal.reversal_of_id IS NULL THEN 'Owner distribution'::text
                    ELSE 'Distribution reversal'::text
                END AS text,
            withdrawal.reference,
                CASE
                    WHEN withdrawal.reversal_of_id IS NULL THEN withdrawal.amount
                    ELSE - withdrawal.amount
                END::numeric(14,2) AS "numeric",
                CASE
                    WHEN withdrawal.reversal_of_id IS NULL THEN - withdrawal.amount
                    ELSE withdrawal.amount
                END AS amount,
                CASE
                    WHEN withdrawal.reversal_of_id IS NULL THEN 'property_withdrawal'::text
                    ELSE 'property_withdrawal_reversal'::text
                END AS text,
            withdrawal.id,
            withdrawal.created_at
           FROM property_withdrawals withdrawal
        UNION ALL
         SELECT cash.organization_id,
            cash.property_id,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            cash.event_date,
            'owner_contribution'::text AS text,
            CASE WHEN cash.reversal_of_id IS NOT NULL THEN 'Owner contribution reversal' ELSE 'Owner contribution' END AS text,
            CASE WHEN cash.corrects_event_id IS NOT NULL THEN cash.reference ELSE coalesce(cash.reference,cash.reason) END,
            cash.amount,
            cash.amount,
            'owner_contribution'::text AS text,
            cash.id,
            cash.created_at
           FROM owner_cash_events cash
          WHERE cash.event_type = 'owner_contribution'::text
        UNION ALL
         SELECT opening.organization_id, opening.property_id, opening.unit_id, NULL::uuid,
            opening.effective_date, 'owner_opening_balance'::text, 'Opening balance'::text, NULL::text,
            opening.amount, opening.amount, 'owner_opening_balance'::text, opening.entry_id, opening.created_at
           FROM public.pilot_owner_opening_activity AS opening
        )
 SELECT organization_id,
    property_id,
    unit_id,
    lease_id,
    event_date,
    category,
    label,
    note,
    amount,
    balance_effect,
    sum(balance_effect) OVER (PARTITION BY organization_id, property_id ORDER BY event_date, created_at, source_type, source_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::numeric(14,2) AS running_balance,
    source_type,
    source_id,
    created_at
   FROM events;

CREATE OR REPLACE VIEW "public"."property_finance_positions" WITH ("security_invoker"='true') AS
 WITH owner_funding AS (
         SELECT funding.organization_id,funding.property_id,sum(funding.amount) AS amount
           FROM (
             SELECT organization_id,property_id,amount FROM public.owner_cash_events WHERE event_type='owner_contribution'
             UNION ALL
             SELECT organization_id,property_id,amount FROM public.pilot_owner_opening_activity
           ) funding
          GROUP BY funding.organization_id,funding.property_id
        ), "current_owner" AS (
         SELECT "owner_link"."organization_id",
            "owner_link"."property_id",
            "owner_link"."person_id" AS "owner_person_id"
           FROM "public"."property_owners" "owner_link"
          WHERE ("owner_link"."is_primary" AND ("owner_link"."archived_at" IS NULL) AND (("owner_link"."started_on" IS NULL) OR ("owner_link"."started_on" <= CURRENT_DATE)) AND (("owner_link"."ended_on" IS NULL) OR ("owner_link"."ended_on" >= CURRENT_DATE)))
        ), "rent_income" AS (
         SELECT "entry"."organization_id",
            "entry"."property_id",
            ("sum"("entry"."amount"))::numeric(14,2) AS "amount"
           FROM "public"."property_account_entries" "entry"
          WHERE ("entry"."category" = 'rent_income'::"text")
          GROUP BY "entry"."organization_id", "entry"."property_id"
        ), "fee_expense" AS (
         SELECT "fee"."organization_id",
            "fee"."property_id",
            ("sum"("fee"."amount"))::numeric(14,2) AS "amount"
           FROM "public"."management_fee_occurrences" "fee"
          GROUP BY "fee"."organization_id", "fee"."property_id"
        ), "owner_expense" AS (
         SELECT "effect"."organization_id",
            "effect"."property_id",
            ("sum"("effect"."amount"))::numeric(14,2) AS "amount"
           FROM ( SELECT "responsibility"."organization_id",
                    "responsibility"."property_id",
                    "responsibility"."customer_total_amount" AS "amount"
                   FROM "public"."ips_expense_responsibilities" "responsibility"
                  WHERE ("responsibility"."responsibility" = 'owner'::"text")
                UNION ALL
                 SELECT "adjustment"."organization_id",
                    "adjustment"."property_id",
                    "adjustment"."amount"
                   FROM "public"."expense_customer_adjustments" "adjustment"
                  WHERE ("adjustment"."responsibility" = 'owner'::"text")) "effect"
          GROUP BY "effect"."organization_id", "effect"."property_id"
        ), "withdrawal_total" AS (
         SELECT "withdrawal"."organization_id",
            "withdrawal"."property_id",
            (sum(CASE WHEN withdrawal.reversal_of_id IS NULL THEN withdrawal.amount ELSE -withdrawal.amount END))::numeric(14,2) AS "amount"
           FROM "public"."property_withdrawals" "withdrawal"
          GROUP BY "withdrawal"."organization_id", "withdrawal"."property_id"
        ), "ips_rent_cash" AS (
         SELECT invoice.organization_id,
            invoice.property_id,
            sum(allocation.amount)::numeric(14,2) AS amount
           FROM public.tenant_invoice_payment_allocations allocation
           JOIN public.tenant_invoice_lines line
             ON line.organization_id = allocation.organization_id
            AND line.id = allocation.invoice_line_id
           JOIN public.tenant_invoices invoice
             ON invoice.organization_id = allocation.organization_id
            AND invoice.id = allocation.invoice_id
          WHERE line.line_type = 'rent'
            AND EXISTS (
              SELECT 1
              FROM public.finance_receipts receipt
              WHERE receipt.organization_id = allocation.organization_id
                AND receipt.id = allocation.finance_receipt_id
                AND receipt.reversal_of_id IS NULL
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.finance_receipts reversal
                  WHERE reversal.organization_id = receipt.organization_id
                    AND reversal.reversal_of_id = receipt.id
                )
            )
          GROUP BY invoice.organization_id, invoice.property_id
        ), "charge_cash" AS (
         SELECT "allocation"."organization_id",
            "allocation"."property_id",
            ("sum"("allocation"."amount"))::numeric(14,2) AS "amount"
           FROM "public"."owner_charge_cash_allocations" "allocation"
          GROUP BY "allocation"."organization_id", "allocation"."property_id"
        ), "owner_charge_total" AS (
         SELECT "charge"."organization_id",
            "charge"."property_id",
            ("sum"("charge"."amount"))::numeric(14,2) AS "amount"
           FROM ( SELECT "line"."organization_id",
                    "line"."property_id",
                    "line"."amount"
                   FROM "public"."owner_invoice_lines" "line"
                UNION ALL
                 SELECT "adjustment"."organization_id",
                    "adjustment"."property_id",
                    "adjustment"."amount"
                   FROM "public"."expense_customer_adjustments" "adjustment"
                  WHERE ("adjustment"."responsibility" = 'owner'::"text")) "charge"
          GROUP BY "charge"."organization_id", "charge"."property_id"
        ), "owner_paid" AS (
         SELECT "invoice"."organization_id",
            "invoice"."property_id",
            ("sum"("allocation"."amount"))::numeric(14,2) AS "amount"
           FROM ("public"."owner_payment_allocations" "allocation"
             JOIN "public"."owner_invoices" "invoice" ON ((("invoice"."organization_id" = "allocation"."organization_id") AND ("invoice"."id" = "allocation"."owner_invoice_id"))))
          GROUP BY "invoice"."organization_id", "invoice"."property_id"
        )
 SELECT "property"."organization_id",
    "property"."id" AS "property_id",
    "property"."code" AS "property_code",
    "property"."name" AS "property_name",
    "current_owner"."owner_person_id",
    'USD'::"public"."currency_code" AS "currency",
    (COALESCE("rent_income"."amount", (0)::numeric))::numeric(14,2) AS "rent_income",
    (COALESCE("fee_expense"."amount", (0)::numeric))::numeric(14,2) AS "management_fee_expense",
    (COALESCE("owner_expense"."amount", (0)::numeric))::numeric(14,2) AS "owner_expense",
    (COALESCE("withdrawal_total"."amount", (0)::numeric))::numeric(14,2) AS "withdrawals",
    ((((COALESCE("rent_income"."amount", (0)::numeric) - COALESCE("fee_expense"."amount", (0)::numeric)) - COALESCE("owner_expense"."amount", (0)::numeric)) + COALESCE(owner_funding.amount,0) - COALESCE("withdrawal_total"."amount", (0)::numeric)))::numeric(14,2) AS "running_balance",
    (GREATEST(((COALESCE("ips_rent_cash"."amount", (0)::numeric) - COALESCE("charge_cash"."amount", (0)::numeric)) + COALESCE(owner_funding.amount,0) - COALESCE("withdrawal_total"."amount", (0)::numeric)), (0)::numeric))::numeric(14,2) AS "cash_held_by_ips",
    (GREATEST(((COALESCE("owner_charge_total"."amount", (0)::numeric) - COALESCE("charge_cash"."amount", (0)::numeric)) - COALESCE("owner_paid"."amount", (0)::numeric)), (0)::numeric))::numeric(14,2) AS "owner_owes_ips",
    (GREATEST(((COALESCE("ips_rent_cash"."amount", (0)::numeric) - COALESCE("charge_cash"."amount", (0)::numeric)) + COALESCE(owner_funding.amount,0) - COALESCE("withdrawal_total"."amount", (0)::numeric)), (0)::numeric))::numeric(14,2) AS "available_withdrawal"
   FROM ((((((((("public"."properties" "property"
     LEFT JOIN "current_owner" ON ((("current_owner"."organization_id" = "property"."organization_id") AND ("current_owner"."property_id" = "property"."id"))))
     LEFT JOIN "rent_income" ON ((("rent_income"."organization_id" = "property"."organization_id") AND ("rent_income"."property_id" = "property"."id"))))
     LEFT JOIN "fee_expense" ON ((("fee_expense"."organization_id" = "property"."organization_id") AND ("fee_expense"."property_id" = "property"."id"))))
     LEFT JOIN "owner_expense" ON ((("owner_expense"."organization_id" = "property"."organization_id") AND ("owner_expense"."property_id" = "property"."id"))))
     LEFT JOIN "withdrawal_total" ON ((("withdrawal_total"."organization_id" = "property"."organization_id") AND ("withdrawal_total"."property_id" = "property"."id"))))
     LEFT JOIN "ips_rent_cash" ON ((("ips_rent_cash"."organization_id" = "property"."organization_id") AND ("ips_rent_cash"."property_id" = "property"."id"))))
     LEFT JOIN "charge_cash" ON ((("charge_cash"."organization_id" = "property"."organization_id") AND ("charge_cash"."property_id" = "property"."id"))))
     LEFT JOIN "owner_charge_total" ON ((("owner_charge_total"."organization_id" = "property"."organization_id") AND ("owner_charge_total"."property_id" = "property"."id"))))
     LEFT JOIN "owner_paid" ON ((("owner_paid"."organization_id" = "property"."organization_id") AND ("owner_paid"."property_id" = "property"."id"))))
   LEFT JOIN owner_funding ON owner_funding.organization_id=property.organization_id AND owner_funding.property_id=property.id
  WHERE ("property"."archived_at" IS NULL);
