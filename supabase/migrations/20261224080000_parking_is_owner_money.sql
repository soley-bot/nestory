BEGIN;

-- Soley, 24 Dec 2026: parking a tenant pays is the owner's money, like rent. It was
-- already on the owner's P&L but not in the owner's balance. Parking has no line
-- type of its own; the tenant billing category on the line, or on the line it
-- corrects, tells it apart from other charges, which stay out of the balance.
CREATE FUNCTION app_private.is_owner_parking_line(
  p_organization_id uuid, p_line_type text, p_finance_category_id uuid, p_reversal_of_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT p_line_type='other' AND EXISTS (
    SELECT 1 FROM public.finance_categories category
    WHERE category.organization_id=p_organization_id
      AND category.namespace='tenant_billing' AND category.code='parking'
      AND category.id=coalesce(p_finance_category_id,(
        SELECT original.finance_category_id FROM public.tenant_invoice_lines original
        WHERE original.organization_id=p_organization_id AND original.id=p_reversal_of_id)));
$$;
REVOKE ALL ON FUNCTION app_private.is_owner_parking_line(uuid,text,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.is_owner_parking_line(uuid,text,uuid,uuid) TO authenticated,service_role;

-- Parking received before this rule has no owner share. If it is removed first, the
-- payment and its removal cancel out and neither needs a share.
CREATE FUNCTION app_private.is_removed_unassigned_receipt(p_organization_id uuid, p_allocation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_invoice_payment_allocations removal
      WHERE removal.organization_id=p_organization_id AND removal.reversal_of_allocation_id=p_allocation_id)
    AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets assigned
      WHERE assigned.organization_id=p_organization_id AND assigned.source_type='tenant_rent_receipt'
        AND assigned.source_line_id=p_allocation_id);
$$;
REVOKE ALL ON FUNCTION app_private.is_removed_unassigned_receipt(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.is_removed_unassigned_receipt(uuid,uuid) TO authenticated,service_role;

DO $patch$
DECLARE
  target record;
  d text;
  found_count integer;
BEGIN
  -- Every function that decides which tenant money belongs to the owner.
  FOR target IN SELECT * FROM (VALUES
    ('app_private.property_held_cash_balance(uuid,uuid)','line','line.line_type = ''rent''',1),
    ('app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)','line','line.line_type = ''rent''',1),
    ('app_private.financial_reset_scoped_queue_baseline(uuid,uuid,uuid,public.currency_code,date,date)','line','line.line_type = ''rent''',1),
    ('app_private.resolve_owner_event_source_before_deposit_rent(uuid,text,uuid)','line','line.line_type = ''rent''',1),
    ('app_private.assign_waiting_owner_money(uuid,uuid,public.currency_code)','l','l.line_type=''rent''',1),
    ('app_private.run_deferred_owner_cash(timestamptz)','l','l.line_type=''rent''',1),
    ('app_private.rent_payment_lines(uuid,text,uuid)','l','l.line_type=''rent''',2)
  ) AS t(signature,alias,anchor,expected) LOOP
    d := pg_get_functiondef(target.signature::regprocedure);
    found_count := (length(d)-length(replace(d,target.anchor,'')))/length(target.anchor);
    IF found_count<>target.expected THEN
      RAISE EXCEPTION 'parking_owner_money_predecessor_changed: %',target.signature;
    END IF;
    EXECUTE replace(d,target.anchor,format(
      '(%1$s OR app_private.is_owner_parking_line(%2$s.organization_id,%2$s.line_type,%2$s.finance_category_id,%2$s.reversal_of_id))',
      target.anchor,target.alias));
  END LOOP;

  -- A removed payment that never had an owner share is not waiting for one.
  FOR target IN SELECT * FROM (VALUES
    ('app_private.get_owner_event_allocation_queue_baseline(uuid,uuid,public.currency_code,date,date)'),
    ('app_private.financial_reset_scoped_queue_baseline(uuid,uuid,uuid,public.currency_code,date,date)')
  ) AS t(signature) LOOP
    d := pg_get_functiondef(target.signature::regprocedure);
    EXECUTE replace(d,'line.reversal_of_id))','line.reversal_of_id)
      AND NOT app_private.is_removed_unassigned_receipt(allocation.organization_id,coalesce(allocation.reversal_of_allocation_id,allocation.id)))');
  END LOOP;

  -- Removing a payment: rent still needs its owner share first. Parking without one
  -- can be removed as it is, and only parking with one gets a matching removal.
  d := replace(pg_get_functiondef('app_private.reverse_tenant_invoice_payment_after_date_validation(uuid,uuid,date,text,text)'::regprocedure),chr(13),'');
  IF (length(d)-length(replace(d,$a$      AND reversal.reversal_of_allocation_id IS NOT NULL
      AND invoice_line.line_type = 'rent'$a$,'')))=0 THEN
    RAISE EXCEPTION 'parking_reversal_predecessor_changed';
  END IF;
  EXECUTE replace(d,$a$      AND reversal.reversal_of_allocation_id IS NOT NULL
      AND invoice_line.line_type = 'rent'$a$,$b$      AND reversal.reversal_of_allocation_id IS NOT NULL
      AND (invoice_line.line_type = 'rent' OR (
        app_private.is_owner_parking_line(invoice_line.organization_id,invoice_line.line_type,invoice_line.finance_category_id,invoice_line.reversal_of_id)
        AND NOT app_private.is_removed_unassigned_receipt(reversal.organization_id,reversal.reversal_of_allocation_id)))$b$);

  -- Changing the rent on a bill replays its payments, so paid parking needs its
  -- owner share first, the same as paid rent.
  d := replace(pg_get_functiondef('app_private.build_historical_rent_correction_preview(uuid,uuid,numeric,integer)'::regprocedure),chr(13),'');
  IF strpos(d,$a$        -- Parking is often not owner money. It keeps its own assignment.
        AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR allocation.invoice_line_id = v_line.id)$a$)=0 THEN
    RAISE EXCEPTION 'parking_rent_preview_predecessor_changed';
  END IF;
  EXECUTE replace(d,$a$        -- Parking is often not owner money. It keeps its own assignment.
        AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR allocation.invoice_line_id = v_line.id)$a$,
    $b$        -- Parking is owner money. Other charges keep their own assignment.
        AND (p_organization_id <> '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid OR allocation.invoice_line_id = v_line.id
          OR EXISTS (SELECT 1 FROM public.tenant_invoice_lines parking
            WHERE parking.organization_id=allocation.organization_id AND parking.id=allocation.invoice_line_id
              AND app_private.is_owner_parking_line(parking.organization_id,parking.line_type,parking.finance_category_id,parking.reversal_of_id)))$b$);

  -- The property account and the Finance page.
  FOR target IN SELECT * FROM (VALUES ('property_account_entries',2),('property_finance_positions',1)) AS t(view_name,expected) LOOP
    d := pg_get_viewdef(format('public.%I',target.view_name)::regclass);
    found_count := (length(d)-length(replace(d,'(line.line_type = ''rent''::text)','')))/length('(line.line_type = ''rent''::text)');
    IF found_count<>target.expected THEN
      RAISE EXCEPTION 'parking_owner_money_predecessor_changed: %',target.view_name;
    END IF;
    d := replace(d,'(line.line_type = ''rent''::text)',
      '((line.line_type = ''rent''::text) OR app_private.is_owner_parking_line(line.organization_id,line.line_type,line.finance_category_id,line.reversal_of_id))');
    IF target.view_name='property_account_entries' THEN
      IF (length(d)-length(replace(d,'THEN ''Rent''::text','')))/length('THEN ''Rent''::text')<>2
        OR (length(d)-length(replace(d,'ELSE ''Rent reversal''::text','')))/length('ELSE ''Rent reversal''::text')<>2 THEN
        RAISE EXCEPTION 'parking_account_label_predecessor_changed';
      END IF;
      d := replace(d,'THEN ''Rent''::text','THEN CASE WHEN line.line_type=''rent'' THEN ''Rent''::text ELSE ''Parking''::text END');
      d := replace(d,'ELSE ''Rent reversal''::text','ELSE CASE WHEN line.line_type=''rent'' THEN ''Rent reversal''::text ELSE ''Parking reversal''::text END');
    END IF;
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker=true) AS %s',target.view_name,d);
  END LOOP;
END;
$patch$;

COMMIT;
