# Receipt dates and owner adjustments

Reviewed on 21 December 2026 against main `389a13c8` and the balance-adjustment draft #376 at `f6010fa6`. The combined starting point was GitHub's merge preview `86d117ab`. This branch includes both the draft and the follow-up migration. Keep the two migrations in timestamp order.

## What changed

- A receipt of $120 with two payouts of $30 and $10 used to reject even a date before both payouts. The date correction now keeps the original payment and its reversal, creates the replacement, and copies the two active source reservations onto matching replacement movements. The payouts stay unchanged. The available amount remains $80.
- A receipt can move to the day of the earliest payment it funds or to an earlier valid date. A later date still fails. Staff see why. The command never substitutes different funding or moves the dependent payment.
- A negative balance adjustment now reserves the cash it takes. Before this change, moving a $120 receipt past a $60 adjustment could leave an intermediate balance of minus $60. The portion owed to IPS does not consume cash.
- Adjustment edits preserve the reason, reject ambiguous signed or malformed amounts, and replay the correct replacement ID. Statements and PDF and Excel exports include the reason. A split deduction appears once as an adjustment.

## Accounting and access checks

The correction keeps the existing Pilot scope, permissions, month and owner locks, original-date check, account and ownership checks, financial generation, and settlement comparison. The deployed SQL definitions on the local migration chain placed the two additional dependency checks in `app_private.reverse_tenant_invoice_payment_after_date_validation` and `public.allocate_owner_event_branch106`. A private pending claim must match the actor, invoice, payment, dates and reverse command. Neither the child key nor a completed request can authorize an ordinary reversal.

The existing append-only reservation table records the source history. Both old and new bindings are visible in history. For active exposure, exclude reversed sources and reversed consumers. Summing raw historical rows across replacement sources would count prior bindings again. The source reader already excludes reversed sources. The change uses the original consumer IDs so reversing a payout releases exactly its own reservation. The command requires matching owner, property, currency, invoice line and amount, verifies the copied total and records the source IDs in the completion result. Any mismatch rolls back the transaction.

## Verification

All records were synthetic. The database was a dedicated local Supabase project on PostgreSQL 17.6. The second build applied all 311 migrations to an empty database.

| Check | Result |
| --- | --- |
| Database lint before pgTAP installation | Passed with zero errors |
| 19 pgTAP files with the full baseline, paid-cost and publication fixtures | 828 assertions passed |
| Owner contribution carryover in the repository's separate session test harness | 27 assertions passed |
| Focused application, UI, PDF and Excel tests | 300 passed across 20 files |
| Focused contract, backup, migration and security tests | 56 passed |
| TypeScript, changed-source ESLint, UI copy and route coverage | Passed, 61 of 61 routes |
| Migration discipline against main | 309 immutable migrations and two forward migrations |

The receipt suite covers a settled fee across months, two independent payouts, a funded adjustment, repeated changes, retries, rejected late dates, ordinary reversals, and an injected failure during reservation insertion. The adjustment suite covers record, edit, remove, replay, incorrect roles, stale sessions and locked months.

Two concurrent connections verified actual lock waits. Equal requests returned one replacement, a conflicting change was rejected as stale, and simultaneous requests for the same adjustment recorded one debit. A competing payout rejected the changed funding snapshot. On retry $55.01 was refused and $55 succeeded. Three receipt corrections and one $25 debit left exactly $120 reserved and zero free.

Local Supabase Auth and PostgREST rejected a finance manager. A Super Admin added, retried, edited, retried and removed an adjustment. The four stored rows netted to zero.

An initial partial database fixture omitted paid costs. The affected owner correction and close suites passed after loading the full fixture. The carryover suite needs the separate session harness. Running database lint after installing pgTAP reported extension-only temporary table errors. The fresh run followed the CI order and passed lint before tests.

## Release status

Local verification only. No hosted data was inspected or changed. The exact live rejection and requested dates for J Tower 2 #1805 and Embassy Central #806 remain unverified. No PR was updated and no release was performed. The full hosted workflow and staff verification remain outstanding. A release must use the protected main workflow in the production database runbook.
