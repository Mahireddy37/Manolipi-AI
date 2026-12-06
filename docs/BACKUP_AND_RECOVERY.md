# Backup and recovery

## What a backup contains
`backend/scripts/backup.js` writes one **encrypted logical snapshot** (`*.mfbak`, AES-256-GCM, key derived with scrypt from `BACKUP_PASSPHRASE`):

- every table in the `public` schema (all user records, including `push_subscriptions` — they hold device endpoints, so treat backups as sensitive),
- the `auth.users` identity rows and password hashes that the app's foreign keys depend on (without them restored data has no owner),
- the schema context: RLS flags and grants (`manifest.rls`, `manifest.grants`), and a manifest with row counts and SHA-256 per table.

Not covered: Supabase Storage objects (the app stores no files), Supabase project settings (auth providers, SMTP, redirect URLs — record these by hand), and edge/hosting configuration.
The script is read-only against the database. Files are written with mode `0600`, `backups/` is git-ignored, and old files beyond `BACKUP_KEEP` (default 14) are pruned.

## Take a backup
```powershell
$env:BACKUP_PASSPHRASE = '<at least 12 characters, kept in your password manager>'
npm --prefix backend run backup            # add -- --dry-run to only count rows
```
**Scheduled:** `.github/workflows/backup.yml` runs daily and uploads the encrypted file as a private workflow artifact (14 days). It needs the repository secrets `DATABASE_URL` and `BACKUP_PASSPHRASE`. Download a recent artifact to a safe place occasionally: artifacts expire. **The passphrase is not recoverable** — lose it and the backups are useless.

## Restore (never into the live database)
`restore.js` only inserts, only into an **empty** database, and refuses when the target matches `DATABASE_URL`/`DATABASE_URL_DIRECT` or when `--confirm-isolated` is missing.

1. Create a new empty Postgres: a second free Supabase project (it already has the `auth` schema), or a local Postgres.
2. Restore and verify:
```powershell
$env:RESTORE_DATABASE_URL = 'postgresql://…new-empty-database…'
$env:BACKUP_PASSPHRASE = '…'
npm --prefix backend run restore -- --file backups/mindflow-<timestamp>.mfbak --confirm-isolated --init
```
   `--init` applies `database/schema.sql` and all migrations first. The command prints `OK` / `FAIL` per table (expected vs restored counts) and exits non-zero on any mismatch.
3. To recover production from the restored copy, either point the app at the new project (change the `VITE_SUPABASE_*` / backend `SUPABASE_*` values and redeploy), or copy specific rows across deliberately. Do not overwrite a live database in place.

## Tested
`backend/tests/backup-restore.test.js` (runs in CI) restores a synthetic snapshot and checks per-table counts and content hashes, that RLS/privileges survive, wrong-passphrase and tampered-file rejection, refusal into a non-empty target, and that the source is unchanged. The production-URL refusal in `restore.js` is implemented but has no automated test. A snapshot of the real database was also restored into an in-memory Postgres once, with all tables matching. **Not done by automation:** a periodic restore drill into a second Supabase project — do one after setting up the schedule and after every migration.
