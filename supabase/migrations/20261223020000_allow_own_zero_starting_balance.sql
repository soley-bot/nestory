-- A new owner who starts with nothing needs no second person: the Pilot
-- submitter may approve their own first starting balance when it is 0.00.
-- Any other amount, and every correction, still needs a different reviewer.

ALTER TABLE public.owner_opening_balance_requests
  RENAME CONSTRAINT owner_opening_balance_requests_independent_reviewer_check
  TO owner_opening_balance_requests_reset_reviewer_check;

DO $migration$
DECLARE
  v_previous text;
BEGIN
  SELECT pg_catalog.pg_get_expr(conbin, conrelid)
  INTO STRICT v_previous
  FROM pg_catalog.pg_constraint
  WHERE conrelid = 'public.owner_opening_balance_requests'::pg_catalog.regclass
    AND conname = 'owner_opening_balance_requests_reset_reviewer_check';

  EXECUTE pg_catalog.format(
    $sql$
      ALTER TABLE public.owner_opening_balance_requests
        DROP CONSTRAINT owner_opening_balance_requests_reset_reviewer_check,
        ADD CONSTRAINT owner_opening_balance_requests_independent_reviewer_check
        CHECK (
          (%s)
          OR (
            organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
            AND request_kind = 'initial'
            AND proposed_amount = 0
            AND status = 'approved'
            AND correction_of_entry_id IS NULL
            AND source_reference IS NOT NULL
          )
        )
    $sql$,
    v_previous
  );
END;
$migration$;

DO $migration$
DECLARE
  v_definition text;
  v_changed text;
BEGIN
  -- The review command.
  v_definition := pg_catalog.pg_get_functiondef(
    'app_private.review_owner_opening_balance_baseline_branch106(uuid,uuid,text,text,text)'::pg_catalog.regprocedure
  );
  v_changed := pg_catalog.replace(
    v_definition,
    'IF v_request.submitted_by = v_actor_id THEN',
    $new$IF v_request.submitted_by = v_actor_id
    AND NOT (
      v_decision = 'approve'
      AND v_request.organization_id = '752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
      AND v_request.request_kind = 'initial'
      AND v_request.proposed_amount = 0
    ) THEN$new$
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Starting balance review command changed; update this migration';
  END IF;
  EXECUTE v_changed;

  -- The row guard that only knew the one-off financial reset exception.
  v_definition := pg_catalog.pg_get_functiondef(
    'app_private.guard_financial_reset_single_admin_opening()'::pg_catalog.regprocedure
  );
  v_changed := pg_catalog.replace(
    v_definition,
    'AND (NEW.reviewed_by IS NULL OR NEW.reviewed_by<>NEW.submitted_by) THEN RETURN NEW; END IF;',
    $new$AND (NEW.reviewed_by IS NULL OR NEW.reviewed_by<>NEW.submitted_by
   OR (TG_OP='UPDATE' AND NEW.status='approved'
    AND NEW.organization_id='752a87b8-bd04-4a45-9cb8-00687af66e73'::uuid
    AND NEW.request_kind='initial' AND NEW.proposed_amount=0)) THEN RETURN NEW; END IF;$new$
  );
  IF v_changed = v_definition THEN
    RAISE EXCEPTION 'Starting balance row guard changed; update this migration';
  END IF;
  EXECUTE v_changed;
END;
$migration$;
