# Preview database

`nestory-preview` is a second Supabase project holding a copy of live, so a change can be tried on real numbers before staff see it. Nothing done there reaches live.

## One-time setup

Add these under GitHub > Settings > Secrets and variables > Actions > Repository secrets:

- `PREVIEW_DATABASE_URL`: in Supabase open `nestory-preview` > Connect > **Session pooler**, copy the address, and put the real database password in place of `[YOUR-PASSWORD]`. If the password has symbols such as `@` or `#`, reset it to letters and numbers first.
- `PREVIEW_LOGIN_PASSWORD` (optional): one password for every staff account in the preview. Live passwords are never copied, so without it nobody can sign in to the preview.

Live is read with the password already stored in the `production-database` environment.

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
- Passwords, sign-in codes and open sessions are not copied. The live data is not uploaded or kept in GitHub.
- Uploaded files (photos, receipts, PDFs) are not copied, so opening one in the preview fails.
