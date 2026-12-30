# How Nestory works

A plain map for Soley and for AI tools. Keep it short and true; update it when the flow changes.
Last checked: 23 Dec 2026 (code version #383).

## Who uses it

- IPS staff (Thida and two others), all Super Admins today. Owners never log in.
- Owners receive the monthly owner statement and the property P&L as PDF or Excel.

## The money flow

1. **Property, units, owners.** Each property has one or more owners with a share. The owner list decides who an entry belongs to.
2. **Lease.** Tenant, unit, rent, dates, parking, management fee rules, and the deposit.
3. **Rent received.** Staff record rent when it arrives, either paid to IPS or paid straight to the owner.
4. **Costs.** Repairs and bills IPS pays for a property, taken from the owner's money.
5. **Management fee.** IPS's fee from the rent; IPS income, not the owner's.
6. **Pay owner.** IPS transfers the owner's money out.
7. **Owner adds money.** The owner tops up when costs are larger than the money held.
8. **Deposits.** The tenant's money, kept apart until it is returned, kept, or used for rent.
9. **Month end.** Staff prepare each owner's statement, check it, and publish it.

Owner balance = starting balance + rent received for the owner + owner top-ups − costs − fees − payments to the owner.

## The screens

| Screen | Address | What it is for |
| --- | --- | --- |
| Overview | /overview | Today's picture for a Super Admin |
| Properties, units | /properties, /units | Setup, owners, and each property's money |
| Leases | /leases | Tenants, rent rules, deposits |
| Rent & collections | /rent-income | Rent due and received |
| Expenses | /bills-expenses | Costs paid for properties |
| Portfolio review | /finance | Owner positions and Pay owner |
| Owner accounts | /balances | Owner balances, statements, month end |
| Reports | /reports | P&L and other reports |
| Maintenance | /maintenance | Repairs and tasks |

## How it is built today, and what is changing

- Next.js app on Vercel, one Supabase (Postgres) database. Most rules live in database functions.
- Today owner money is stored in several tables and costs are matched to cash, and the owner balance is worked out in five places. This is the main source of bugs and refusals.
- The plan is to replace that with one list of money moves and one calculation that every screen reads. See "Nestory whole-system fix plan" (23 Dec 2026).
- Releases: a merged change runs CI, which updates the live database and then lets Vercel publish the site. A preview database (`nestory-preview`) is being added so changes are tried there first.
