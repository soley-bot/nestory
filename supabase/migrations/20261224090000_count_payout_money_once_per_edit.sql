-- A corrected rent payment or bill keeps its old, cancelled money entries. When
-- the same payment was edited again, those cancelled entries were counted too,
-- so a payout could hold more money than was paid out. Count only money that is
-- still active.
DO $migration$
DECLARE
  definition text := replace(pg_get_functiondef('app_private.release_owner_money_uses(uuid,uuid,uuid[])'::regprocedure),chr(13),'');
  old_text constant text := $old$      AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
        AND r.reversal_of_movement_id=debit.id)
$old$;
  new_text constant text := $new$      AND NOT EXISTS (SELECT FROM public.owner_component_movements r WHERE r.organization_id=p_org
        AND r.reversal_of_movement_id IN (debit.id,used.source_movement_id))
$new$;
BEGIN
  IF length(definition)-length(replace(definition,old_text,''))<>length(old_text) THEN
    RAISE EXCEPTION 'Unexpected definition of app_private.release_owner_money_uses';
  END IF;
  EXECUTE replace(definition,old_text,new_text);
END;
$migration$;

-- A payout can take money from the same rent payment in more than one step.
-- Move those steps together when the payment's date changes. Before, the date
-- change was refused with a duplicate entry error.
DO $migration$
DECLARE
  definition text := replace(pg_get_functiondef('app_private.carry_rent_date_reservations(uuid,uuid,uuid,date)'::regprocedure),chr(13),'');
  patch record;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ($old$      SELECT p_org, dest, c.consumer_movement_id, c.consumed_amount, auth.uid()
$old$,
     $new$      SELECT p_org, dest, c.consumer_movement_id, sum(c.consumed_amount), auth.uid()
$new$),
    ($old$        AND debit.event_date>=p_corrected_date AND debit.signed_amount<=-c.consumed_amount
$old$,
     $new$        AND debit.event_date>=p_corrected_date
$new$),
    ($old$          AND rev.reversal_of_movement_id=debit.id)
      ORDER BY c.consumer_movement_id
$old$,
     $new$          AND rev.reversal_of_movement_id=debit.id)
      GROUP BY c.consumer_movement_id, debit.signed_amount
      HAVING debit.signed_amount<=-sum(c.consumed_amount)
      ORDER BY c.consumer_movement_id
$new$)
  ) AS p(old_text,new_text) LOOP
    IF length(definition)-length(replace(definition,patch.old_text,''))<>length(patch.old_text) THEN
      RAISE EXCEPTION 'Unexpected definition of app_private.carry_rent_date_reservations';
    END IF;
    definition := replace(definition,patch.old_text,patch.new_text);
  END LOOP;
  EXECUTE definition;
END;
$migration$;
