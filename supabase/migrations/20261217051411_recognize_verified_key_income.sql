BEGIN;

-- Retaining a key deposit earns other income only after the verified owner
-- credit posts. Custody events alone remain outside profit and loss.
-- Keep the original statement and cash sources; this is a read-only projection.
DO $migration$
DECLARE
  definition text := replace(pg_get_functiondef(
    'app_private.get_owner_profit_loss_events_page(uuid,uuid,public.currency_code,date,date,date,text,uuid,integer,boolean)'::regprocedure),chr(13),'');
  anchor text := E'  )\n  SELECT\n    event.contract_version,';
BEGIN
  IF encode(extensions.digest(definition,'sha256'),'hex') <>
      'c1ca01f7e386942d0f9d4d003743a91f0db421fb800be355c8f0bd41fa24140b'
    OR cardinality(string_to_array(definition,anchor)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected key-income report predecessor';
  END IF;
  EXECUTE replace(definition,anchor,$projection$
    UNION ALL

    SELECT
      'owner_profit_loss_events.v2'::text,
      'retained_deposit_owner_credit:' || retained.id::text,
      credit.organization_id,
      credit.property_id,
      lease.unit_id,
      lease.id,
      retained.event_date,
      date_trunc('month',retained.event_date)::date,
      retained.currency,
      retained.amount,
      'owner_income'::text,
      'key_deposit_retained'::text,
      NULL::uuid,
      'Key deposit retained'::text,
      'other'::text,
      'Key deposit retained for owner'::text,
      'retained_deposit_owner_credit'::text,
      'retained_deposit_owner_credit'::text,
      retained.id,
      'lease_deposit'::text,
      deposit.id,
      NULL::text,
      NULL::uuid,
      false
    FROM public.owner_event_allocation_sets credit
    JOIN public.lease_deposit_events retained
      ON retained.organization_id=credit.organization_id
      AND retained.id=credit.source_line_id
      AND retained.id=credit.source_id
      AND retained.property_id=credit.property_id
      AND retained.currency=credit.currency
      AND retained.event_date=credit.event_date
      AND retained.amount=credit.gross_signed_amount
    JOIN public.lease_deposits deposit
      ON deposit.organization_id=retained.organization_id
      AND deposit.id=retained.lease_deposit_id
      AND deposit.currency=retained.currency
    JOIN public.leases lease
      ON lease.organization_id=deposit.organization_id
      AND lease.id=deposit.lease_id
      AND lease.property_id=credit.property_id
    WHERE p_organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND credit.organization_id=p_organization_id
      AND credit.property_id=p_property_id
      AND credit.currency=p_currency
      AND retained.event_date BETWEEN p_period_start AND p_period_end
      AND credit.source_type='retained_deposit_owner_credit'
      AND credit.allocation_basis='explicit_owner'
      AND credit.explicit_owner_person_id IS NOT NULL
      AND credit.reversal_of_allocation_set_id IS NULL
      AND retained.event_type='retained'
      AND retained.reversal_of_id IS NULL
      AND retained.amount>0 AND retained.amount<'Infinity'::numeric
      AND deposit.deposit_type='key'
      AND credit.source_fingerprint=app_private.retained_credit_source_hash(
        retained,lease.unit_id,credit.explicit_owner_person_id)
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_events reversal
        WHERE reversal.organization_id=retained.organization_id
          AND reversal.reversal_of_id=retained.id)
      AND NOT EXISTS (SELECT 1 FROM public.owner_event_allocation_sets reversal
        WHERE reversal.organization_id=credit.organization_id
          AND reversal.reversal_of_allocation_set_id=credit.id)
      -- Existence checks avoid multiplying income by the two custody/cash
      -- movements. The single posted beneficiary must match the credit.
      AND (SELECT count(*) FROM public.owner_event_owner_allocations owner_share
        WHERE owner_share.organization_id=credit.organization_id
          AND owner_share.allocation_set_id=credit.id)=1
      AND EXISTS (SELECT 1 FROM public.owner_event_owner_allocations owner_share
        WHERE owner_share.organization_id=credit.organization_id
          AND owner_share.allocation_set_id=credit.id
          AND owner_share.owner_person_id=credit.explicit_owner_person_id
          AND owner_share.allocated_gross_signed_amount=retained.amount
          AND owner_share.ownership_percent_snapshot=100
          AND (SELECT sum(movement.signed_amount)
            FROM public.owner_component_movements movement
            WHERE movement.organization_id=credit.organization_id
              AND movement.owner_event_owner_allocation_id=owner_share.id
              AND movement.property_id=credit.property_id
              AND movement.owner_person_id=credit.explicit_owner_person_id
              AND movement.currency=credit.currency
              AND movement.event_date=retained.event_date
              AND movement.component='ips_held_owner_cash')=retained.amount
          AND (SELECT sum(movement.signed_amount)
            FROM public.owner_component_movements movement
            WHERE movement.organization_id=credit.organization_id
              AND movement.owner_event_owner_allocation_id=owner_share.id
              AND movement.property_id=credit.property_id
              AND movement.owner_person_id=credit.explicit_owner_person_id
              AND movement.currency=credit.currency
              AND movement.event_date=retained.event_date
              AND movement.component='security_deposit_custody')=-retained.amount
          AND NOT EXISTS (
            SELECT 1 FROM public.owner_component_movements original
            JOIN public.owner_component_movements reversal
              ON reversal.organization_id=original.organization_id
              AND reversal.reversal_of_movement_id=original.id
            WHERE original.organization_id=credit.organization_id
              AND original.owner_event_owner_allocation_id=owner_share.id))
  )
  SELECT
    event.contract_version,$projection$);
END;
$migration$;

COMMIT;
