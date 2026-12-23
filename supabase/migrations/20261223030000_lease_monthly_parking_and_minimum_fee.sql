-- Two optional amounts on a lease, used each time a new monthly rent bill is
-- made: parking to add to the bill, and the lowest management fee. Bills that
-- already exist never change. Empty means "not used".

ALTER TABLE public.leases
  ADD COLUMN monthly_parking_amount numeric(14,2),
  ADD COLUMN minimum_management_fee numeric(14,2),
  ADD CONSTRAINT leases_monthly_parking_amount_check
    CHECK (monthly_parking_amount > 0),
  ADD CONSTRAINT leases_minimum_management_fee_check
    CHECK (minimum_management_fee > 0);

COMMENT ON COLUMN public.leases.monthly_parking_amount IS
  'Parking added to each new monthly rent bill. Prorated with the rent.';
COMMENT ON COLUMN public.leases.minimum_management_fee IS
  'Lowest management fee for each new monthly rent bill. Never prorated.';

CREATE FUNCTION app_private.lease_month_parking(
  p_parking numeric,
  p_rent numeric,
  p_full_rent numeric
)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p_parking IS NULL THEN 0::numeric
    WHEN p_rent >= p_full_rent THEN p_parking
    ELSE pg_catalog.round(p_parking * p_rent / p_full_rent, 2)
  END;
$function$;

CREATE FUNCTION app_private.add_lease_parking_to_rent_bill(
  p_invoice_id uuid,
  p_parking numeric,
  p_actor_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_category_id uuid;
  v_description text;
  v_income_item_id uuid := gen_random_uuid();
  v_invoice public.tenant_invoices%ROWTYPE;
BEGIN
  IF coalesce(p_parking, 0) <= 0 THEN
    RETURN;
  END IF;

  SELECT invoice.* INTO STRICT v_invoice
  FROM public.tenant_invoices AS invoice
  WHERE invoice.id = p_invoice_id
  FOR UPDATE;

  SELECT category.id INTO v_category_id
  FROM public.finance_categories AS category
  WHERE category.organization_id = v_invoice.organization_id
    AND category.namespace = 'tenant_billing'
    AND category.code = 'parking';

  v_description := pg_catalog.concat(
    'Monthly parking ', pg_catalog.to_char(v_invoice.billing_period_start, 'Mon YYYY')
  );

  INSERT INTO public.finance_income_items (
    id, organization_id, property_id, unit_id, lease_id, income_type,
    payer_person_id, payer_label, due_date, amount_due, amount_received,
    currency, status, description, reference, created_by, updated_by
  ) VALUES (
    v_income_item_id, v_invoice.organization_id, v_invoice.property_id,
    v_invoice.unit_id, v_invoice.lease_id, 'other',
    v_invoice.recipient_person_id, v_invoice.recipient_label,
    v_invoice.due_date, p_parking, 0, v_invoice.currency, 'open',
    v_description, v_invoice.invoice_number, p_actor_id, p_actor_id
  );

  UPDATE public.tenant_invoices
  SET total_amount = total_amount + p_parking
  WHERE id = p_invoice_id;

  INSERT INTO public.tenant_invoice_lines (
    organization_id, invoice_id, income_item_id, line_type, customer_label,
    description, amount, internal_cost_amount, internal_markup_amount,
    sort_order, recognized_on, finance_category_id, created_by
  ) VALUES (
    v_invoice.organization_id, p_invoice_id, v_income_item_id, 'other',
    'Parking', v_description, p_parking, NULL, 0, 2, v_invoice.issue_date,
    v_category_id, p_actor_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.lease_month_parking(numeric, numeric, numeric)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.add_lease_parking_to_rent_bill(uuid, numeric, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE
  v_signature text;
  v_definition text;
  v_changed text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'app_private.generate_simple_lease_rent_invoice(uuid,uuid,date,date,text,uuid)',
    'app_private.generate_simple_lease_rent_invoice(uuid,uuid,date,date,text,uuid,uuid)'
  ] LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_signature::pg_catalog.regprocedure);
    v_changed := pg_catalog.replace(
      v_definition,
      E'        2\n      )\n    END;\n  END IF;\n',
      E'        2\n      )\n    END;\n'
      || E'    IF v_lease.minimum_management_fee > v_fee_amount THEN\n'
      || E'      v_fee_amount := v_lease.minimum_management_fee;\n'
      || E'      v_billing.management_fee_mode := ''flat'';\n'
      || E'      v_billing.management_fee_value := v_fee_amount;\n'
      || E'    END IF;\n  END IF;\n'
    );
    IF v_changed = v_definition THEN
      RAISE EXCEPTION 'Rent bill fee rule changed; update this migration';
    END IF;
    v_definition := v_changed;
    v_changed := pg_catalog.replace(
      v_definition,
      E'  INSERT INTO public.activity_logs (',
      E'  PERFORM app_private.add_lease_parking_to_rent_bill(\n'
      || E'    v_invoice_id,\n'
      || E'    app_private.lease_month_parking(\n'
      || E'      v_lease.monthly_parking_amount, v_rent_amount, v_term.rent_amount\n'
      || E'    ),\n    p_actor_id\n  );\n\n'
      || E'  INSERT INTO public.activity_logs ('
    );
    IF v_changed = v_definition THEN
      RAISE EXCEPTION 'Rent bill command changed; update this migration';
    END IF;
    EXECUTE v_changed;
  END LOOP;

  -- The past-rent preview shows the same amounts as the bill it will make.
  v_definition := pg_catalog.pg_get_functiondef(
    'app_private.pilot_lease_rent_quote(uuid,date,uuid,uuid,uuid)'::pg_catalog.regprocedure
  );
  v_changed := pg_catalog.replace(
    v_definition,
    'l.primary_tenant_person_id, l.status, l.archived_at,',
    'l.primary_tenant_person_id, l.status, l.archived_at, l.monthly_parking_amount, l.minimum_management_fee,'
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Rent preview changed; update this migration';
  END IF;
  v_definition := v_changed;
  v_changed := pg_catalog.replace(
    v_definition,
    'fee_base / term.rent_amount, 2) END;',
    E'fee_base / term.rent_amount, 2) END;\n    fee := greatest(fee, lease.minimum_management_fee);'
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Rent preview fee changed; update this migration';
  END IF;
  v_definition := v_changed;
  v_changed := pg_catalog.replace(
    v_definition,
    $old$'rent',rent,'fee',fee,$old$,
    $new$'rent',rent,'fee',fee,'parking',app_private.lease_month_parking(lease.monthly_parking_amount, rent, term.rent_amount),$new$
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Rent preview result changed; update this migration';
  END IF;
  EXECUTE v_changed;

  v_definition := pg_catalog.pg_get_functiondef(
    'app_private.post_pilot_bulk_rent(uuid,date,jsonb,uuid)'::pg_catalog.regprocedure
  );
  v_changed := pg_catalog.replace(
    v_definition,
    $old$invoice.total_amount IS DISTINCT FROM (quote->>'rent')::numeric$old$,
    $new$invoice.total_amount IS DISTINCT FROM (quote->>'rent')::numeric + (quote->>'parking')::numeric$new$
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Past rent command changed; update this migration';
  END IF;
  EXECUTE v_changed;
END;
$migration$;

CREATE FUNCTION public.set_lease_monthly_extras(
  p_organization_id uuid,
  p_lease_id uuid,
  p_monthly_parking_amount numeric,
  p_minimum_management_fee numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor_id uuid;
  v_lease public.leases%ROWTYPE;
  v_minimum numeric := nullif(p_minimum_management_fee, 0);
  v_parking numeric := nullif(p_monthly_parking_amount, 0);
BEGIN
  v_actor_id := app_private.assert_lease_permission(
    p_organization_id, p_lease_id,
    'leases.change_terms'::public.organization_permission_key
  );
  PERFORM app_private.assert_financial_write_allowed(p_organization_id);

  IF coalesce(v_parking, 1) NOT BETWEEN 0.01 AND 999999.99
    OR coalesce(v_minimum, 1) NOT BETWEEN 0.01 AND 999999.99
    OR v_parking <> pg_catalog.round(v_parking, 2)
    OR v_minimum <> pg_catalog.round(v_minimum, 2) THEN
    RAISE EXCEPTION 'lease_monthly_extras_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT lease.* INTO v_lease
  FROM public.leases AS lease
  WHERE lease.organization_id = p_organization_id
    AND lease.id = p_lease_id
  FOR NO KEY UPDATE;
  IF v_lease.archived_at IS NOT NULL
    OR v_lease.status NOT IN ('active', 'notice_given') THEN
    RAISE EXCEPTION 'lease_monthly_extras_active_lease_required'
      USING ERRCODE = '55000';
  END IF;

  IF ROW(v_lease.monthly_parking_amount, v_lease.minimum_management_fee)
    IS NOT DISTINCT FROM ROW(v_parking, v_minimum) THEN
    RETURN p_lease_id;
  END IF;

  UPDATE public.leases
  SET monthly_parking_amount = v_parking,
      minimum_management_fee = v_minimum,
      updated_by = v_actor_id
  WHERE organization_id = p_organization_id
    AND id = p_lease_id;

  INSERT INTO public.activity_logs (
    organization_id, actor_id, entity_type, entity_id, action,
    previous_values, new_values
  ) VALUES (
    p_organization_id, v_actor_id, 'lease', p_lease_id,
    'lease_monthly_extras_changed',
    pg_catalog.jsonb_build_object(
      'monthlyParkingAmount', v_lease.monthly_parking_amount,
      'minimumManagementFee', v_lease.minimum_management_fee
    ),
    pg_catalog.jsonb_build_object(
      'monthlyParkingAmount', v_parking,
      'minimumManagementFee', v_minimum
    )
  );
  RETURN p_lease_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_lease_monthly_extras(uuid, uuid, numeric, numeric)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_lease_monthly_extras(uuid, uuid, numeric, numeric)
  TO authenticated;
