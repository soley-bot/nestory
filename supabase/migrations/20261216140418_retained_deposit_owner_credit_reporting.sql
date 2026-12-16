BEGIN;
-- Reclassifies existing custody to owner funds, without adding bank cash or rent income.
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
            app_private.owner_management_fee_event_date(fee),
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
        UNION ALL
         SELECT s.organization_id, s.property_id, l.unit_id, l.id,
            s.event_date, 'retained_deposit_owner_credit'::text, 'Retained deposit credit'::text,
            'Previously held deposit applied to owner balance; no new receipt'::text,
            s.gross_signed_amount, s.gross_signed_amount, s.source_type, s.source_line_id, s.created_at
           FROM public.owner_event_allocation_sets s
           JOIN public.lease_deposit_events e ON e.organization_id=s.organization_id AND e.id=s.source_line_id AND e.event_type='retained'
           JOIN public.lease_deposits d ON d.organization_id=e.organization_id AND d.id=e.lease_deposit_id
           JOIN public.leases l ON l.organization_id=d.organization_id AND l.id=d.lease_id AND l.property_id=s.property_id
          WHERE s.source_type='retained_deposit_owner_credit' AND s.source_id=e.id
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
             UNION ALL
             SELECT organization_id,property_id,gross_signed_amount FROM public.owner_event_allocation_sets
              WHERE source_type='retained_deposit_owner_credit'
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


-- Finance gets only checked display lineage, with ordinary session authorization.
CREATE FUNCTION app_private.retained_deposit_owner_credit_statement_source(
 p_organization_id uuid,p_property_id uuid,p_owner_person_id uuid,
 p_deposit_event_id uuid,p_source_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE source record; lineage record;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE='28000'; END IF;
 IF p_organization_id IS NULL OR p_property_id IS NULL OR p_owner_person_id IS NULL
  OR p_deposit_event_id IS NULL OR p_source_fingerprint IS NULL OR p_source_fingerprint !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid retained deposit statement scope' USING ERRCODE='22023'; END IF;
 IF app_private.has_org_permission(p_organization_id,'finance.view') IS NOT TRUE
  OR app_private.can_access_property(p_organization_id,p_property_id,'finance.view') IS NOT TRUE
 THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM app_private.resolve_owner_event_source(p_organization_id,'retained_deposit_owner_credit',p_deposit_event_id);
 IF NOT FOUND OR source.source_id IS DISTINCT FROM p_deposit_event_id
  OR source.property_id IS DISTINCT FROM p_property_id
  OR source.explicit_owner_person_id IS DISTINCT FROM p_owner_person_id
  OR source.source_fingerprint IS DISTINCT FROM p_source_fingerprint
 THEN RAISE EXCEPTION 'Retained deposit statement source mismatch' USING ERRCODE='23514'; END IF;
 SELECT s.organization_id,s.property_id,s.explicit_owner_person_id AS owner_person_id,
  s.source_line_id AS deposit_event_id,s.source_fingerprint,l.unit_id INTO lineage
 FROM public.owner_event_allocation_sets s
 JOIN public.lease_deposit_events e ON e.organization_id=s.organization_id AND e.id=s.source_line_id
 JOIN public.lease_deposits d ON d.organization_id=e.organization_id AND d.id=e.lease_deposit_id
 JOIN public.leases l ON l.organization_id=d.organization_id AND l.id=d.lease_id AND l.property_id=s.property_id
 WHERE s.organization_id=p_organization_id AND s.property_id=p_property_id
  AND s.source_type='retained_deposit_owner_credit' AND s.source_line_id=p_deposit_event_id AND s.source_id=p_deposit_event_id
  AND s.explicit_owner_person_id=p_owner_person_id AND s.source_fingerprint=p_source_fingerprint
  AND e.event_type='retained' AND e.amount=s.gross_signed_amount
  AND (l.unit_id IS NULL OR EXISTS(SELECT 1 FROM public.units u WHERE u.organization_id=l.organization_id AND u.property_id=l.property_id AND u.id=l.unit_id))
  AND EXISTS(SELECT 1 FROM public.owner_event_owner_allocations a WHERE a.organization_id=s.organization_id
   AND a.allocation_set_id=s.id AND a.owner_person_id=p_owner_person_id AND a.allocated_gross_signed_amount=s.gross_signed_amount);
 IF NOT FOUND THEN RAISE EXCEPTION 'Retained deposit statement lineage mismatch' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('organizationId',lineage.organization_id,'propertyId',lineage.property_id,
  'ownerPersonId',lineage.owner_person_id,'depositEventId',lineage.deposit_event_id,
  'sourceFingerprint',lineage.source_fingerprint,'unitId',lineage.unit_id);
END; $$;
CREATE FUNCTION public.get_retained_deposit_owner_credit_statement_source(
 p_organization_id uuid,p_property_id uuid,p_owner_person_id uuid,p_deposit_event_id uuid,p_source_fingerprint text
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT app_private.retained_deposit_owner_credit_statement_source(p_organization_id,p_property_id,p_owner_person_id,p_deposit_event_id,p_source_fingerprint);
$$;
ALTER FUNCTION app_private.retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) OWNER TO postgres;
ALTER FUNCTION public.get_retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.get_retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app_private.retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_retained_deposit_owner_credit_statement_source(uuid,uuid,uuid,uuid,text) TO authenticated;
COMMIT;
