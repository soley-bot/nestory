BEGIN;

-- A renewal that starts on the last day of the old term expires the old term
-- as soon as the renewal start date is today. On that one day the clock still
-- selects the old billing rule (it covers today), so the expired opening
-- segment of the month was left out and the month was billed only from the
-- renewal start (for example 348.39 instead of 600).
--
-- Accept the expired predecessor segment when the selected rule is either the
-- renewal's carried-forward rule or the unchanged rule it was carried from.
-- renewal_billing_covers_date still proves the chain is adjacent and that
-- route, fee, recipient and proration rules are identical.
DO $renewal_start_day$
DECLARE
  d text;
  a text := 'AND continuation.id=p_expected_billing_term_id AND continuation.renewed_from_billing_term_id IS NOT NULL';
BEGIN
  d := pg_get_functiondef('app_private.generate_simple_lease_rent_invoice(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure);
  -- The expired-predecessor branch was added to every term-segment query,
  -- so the anchor appears more than once; change each copy.
  IF strpos(d, a) = 0 THEN
    RAISE EXCEPTION 'renewal_start_day_predecessor_changed' USING DETAIL = 'anchor not found in generate_simple_lease_rent_invoice';
  END IF;
  d := replace(d, a,
    'AND p_expected_billing_term_id IN (continuation.id,continuation.renewed_from_billing_term_id) AND continuation.renewed_from_billing_term_id IS NOT NULL');
  EXECUTE d;
END;
$renewal_start_day$;

COMMIT;
