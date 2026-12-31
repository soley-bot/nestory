# Preview database

`nestory-preview` is a second Supabase project holding a copy of live, so a change can be tried on real numbers before staff see it. Nothing done there reaches live.

## One-time setup

Add this under GitHub > Settings > Secrets and variables > Actions > Repository secrets:

- `PREVIEW_DATABASE_URL`: in Supabase open `nestory-preview` > Connect > **Session pooler**, copy the address, and put the real database password in place of `[YOUR-PASSWORD]`. If the password has symbols such as `@` or `#`, reset it to letters and numbers first.

Live is read with the password already stored in the `production-database` environment.

Refilling keeps the logins that already work in the preview and adds none. After a wipe, or to let another person in, run this in the preview's SQL editor with their address and a new password:

```sql
UPDATE auth.users
SET encrypted_password = extensions.crypt('NEW-PASSWORD', extensions.gen_salt('bf')), banned_until = NULL
WHERE email = 'person@example.com';
```

## Running it

GitHub > Actions > **Preview database** > Run workflow:

- **Copy live data again**: adds any new database changes from `main`, then replaces the preview's data with today's live data.
- **Wipe, rebuild and copy live data**: use this after trying an unfinished database change that you no longer want.
- **Only add this branch's database changes**: choose the branch first. This is how a draft change is tried before it is merged. Changes already there from another draft stay in place.

It also runs by itself when the job's own files change on `main`.

## What it guarantees

- Live is only read, in one read-only transaction. Staff can keep working.
- It refuses any address that is not the `nestory-preview` project.
- Row counts and every copied value are compared table by table. If one table differs, the preview keeps its old data and the job fails.
- Phone numbers, email addresses, tax numbers, passport details and notes about a person are replaced with sample values while live is read. Names, units and money are copied as they are. The list is `SAMPLE_COLUMNS` in `scripts/fill-preview-core.mjs`; add to it when a new column holds personal details.
- Passwords, sign-in codes and open sessions are not copied. The live data is not uploaded or kept in GitHub.
- Uploaded files (photos, receipts, PDFs) are not copied, so opening one in the preview fails.
