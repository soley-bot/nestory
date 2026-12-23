# Nestory rules for people and AI tools

Read this first, then `docs/how-nestory-works.md` for the big picture.
Last checked: 23 Dec 2026. If something here no longer matches the code, fix this file in the same change.

## What Nestory is

- Software for one property-management company, IPS (Cambodia). Only IPS staff log in; owners never do.
- Staff record money in and out per property. Owners receive two things: the monthly owner statement and the property P&L.
- Staff work like they did in Excel: entries can be late, the exact day can be unknown, and corrections are normal.

## Where the code is going

- One list of money moves. Every rent received, cost, fee, payment to an owner and owner top-up is one row on its own date. The owner balance, the owner statement, the P&L and the Pay owner limit are all worked out from that list by one database calculation.
- Do not add new code that matches costs to particular cash, stores a balance, or saves a month before it is published. That design is being removed.
- Warn, do not block. Refuse a save only for real money safety: permissions, the same entry saved twice, paying more than is owed without a confirmed warning, mixing deposits with owner money, or changing a statement that was already sent. Everything else is a warning or a setting.
- No "is this Pilot?" checks. Put client-specific behaviour in an organization setting.
- Fix by editing or replacing a function. Do not rename an old function and wrap it, and do not patch function text with find-and-replace in a migration. Reuse an existing function before adding a new one, and delete what you replace.

## How changes ship

- Work on a branch and open a draft pull request. Never merge, release or deploy without Soley's yes.
- Test on the preview database (Supabase project `nestory-preview`) before live. Live is the Supabase project `nestory`.
- Migrations in `supabase/migrations` are forward-only: never edit one that has reached `main`.
- Live database changes go only through `.github/workflows/ci.yml` from the merged `main` commit. Never run `supabase db push` or a connector `apply_migration` against live, and never reset, wipe or restore live without Soley's written yes and a fresh backup.
- Do not start Docker or a local Supabase on Soley's computer. Use code reading, read-only queries, the preview, and CI.
- Never print, commit or copy database passwords, keys or tokens.

## Quality bar

- Money is exact: whole cents, never floating point.
- The money tests must pass: each entry type, and "the owner statement and the P&L add up exactly to what was recorded".
- Staff-facing words are plain English for people whose first language is not English. Lead lists and searches with the unit, since staff find things by unit.
- Thida (IPS, Super Admin) works on a laptop around 1366 x 768.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
