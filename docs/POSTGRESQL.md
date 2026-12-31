# PostgreSQL production persistence

EMBER uses PostgreSQL as its external snapshot and upload-blob store. The existing JSON store remains the in-process working store and local atomic recovery copy. This adapter currently supports one application instance per database; it is not a multi-instance transactional data layer.

## Required production configuration

Set these environment variables on the server service:

- `NODE_ENV=production`
- `DATABASE_URL`: the PostgreSQL connection string for the configured database.
- `PORT`: supplied by the hosting platform; EMBER defaults to 3000 when absent.
- `EMBER_DATA_DIR` (optional): local directory for the atomic JSON snapshot and backup files.

The server requires `DATABASE_URL` in production and deliberately refuses to start without it. Local development may omit it and use JSON storage.

Never commit the connection string or any database credential to Git. Configure it only as a secret in the hosting provider's environment settings.

## Current Render deployment warning

The current deployment uses Render's Free PostgreSQL instance. Render Free PostgreSQL is temporary: the current instance is scheduled to expire on **27 January 2027**. The database and its contents must not be treated as permanent storage after that date. Do not assume that the service's local filesystem is a backup: the Render web service uses an ephemeral filesystem, and a sleeping/restarted instance can lose local files.

No external database provider is required by this repository's code. Do not create or connect a separate database provider without an explicit product/owner decision. Before the Render database expires, export and verify a complete database backup and restore plan, or explicitly choose a replacement persistence provider. Until then, avoid importing irreplaceable business data and keep independent exports of important workspace data.

The Free web service can spin down after inactivity. This affects availability and response latency, but it does not extend the database's expiry.

## Startup and persistence flow

1. The server opens a PostgreSQL connection and verifies it with `SELECT 1`.
2. It creates the `ember_state` and `ember_uploads` tables if needed.
3. If PostgreSQL already contains a state snapshot, that snapshot is restored to the local JSON file before the HTTP server starts.
4. If the database is empty, the current valid local JSON state is imported on the first snapshot flush.
5. Every successful local atomic store flush queues a serialized PostgreSQL snapshot write using an optimistic revision check. Upload bytes are written to PostgreSQL before the upload endpoint reports success.
6. If an upload is absent from local disk, the authenticated download route falls back to the PostgreSQL blob.
7. Graceful shutdown waits for queued PostgreSQL persistence before closing the connection pool.

The `/healthz` endpoint reports process liveness. The `/readyz` endpoint returns HTTP 503 when local or PostgreSQL persistence is degraded, so a hosting platform can avoid routing traffic to an unhealthy instance.

## Operational constraints

- Run one application instance against a given EMBER database. The snapshot uses a single revision row and rejects stale writes; multi-instance concurrent writes require a transactional database-backed store rather than this snapshot adapter.
- The snapshot is queued after the local atomic store flush, not committed in the same transaction as each HTTP mutation. A sudden process or host loss can therefore leave a small window of recent state not yet copied to PostgreSQL. Upload bytes are committed before upload success is returned.
- A CSV export of sales is not a complete workspace/database backup. Backups must include the complete state and upload blobs, and a restore must be tested before relying on them.
- Back up PostgreSQL independently. The local JSON copy is useful for recovery while the instance exists, but it is not a substitute for an independent database backup.
- The database migration is idempotent and runs at startup. No destructive migration is performed.

## Complete PostgreSQL backup

The workspace JSON export is not a database backup. A complete EMBER PostgreSQL archive must contain both tables:

- `ember_state`: the full application state snapshot.
- `ember_uploads`: uploaded images, documents and other stored binary files.

Use the repository's backup commands from a machine that has PostgreSQL client tools (`pg_dump` and `pg_restore`) installed and network access to the database. Keep the connection string in an environment variable; never paste it into a command, commit it, or include it in a support message.

```bash
export DATABASE_URL='[your PostgreSQL connection URL]'
bun run db:backup -- ./secure-backups/ember-$(date -u +%Y%m%dT%H%M%SZ).dump
bun run db:backup:verify -- ./secure-backups/[backup-file].dump
```

The backup command creates a custom-format `.dump` archive and a matching `.manifest.json` sidecar. It checks that `pg_dump` completed, that `pg_restore --list` can read the archive, and that the archive actually contains table data for both `public.ember_state` and `public.ember_uploads`, then records its byte size and SHA-256 checksum. Both files are created with owner-only permissions where supported. The archive contains sensitive account and business data, including password hashes, session records and encrypted integration credentials; protect it as a secret and store it outside the Render service's ephemeral filesystem.

The commands do not change the source database. They do not configure IP allowlists or create paid infrastructure. If external connectivity is unavailable, stop and use the hosting provider's supported backup/export workflow rather than weakening network restrictions.

## Restore verification

Restore only into a **separate, empty PostgreSQL database**. The command checks the archive checksum, validates the PostgreSQL archive, refuses to restore into the same database as `DATABASE_URL`, and refuses any target containing user-created schemas, relations, functions or extensions. It never uses `--clean`, never drops existing objects, and performs the restore in one transaction.

```bash
export EMBER_RESTORE_DATABASE_URL='[connection URL for a separate empty test database]'
bun run db:backup:restore -- ./secure-backups/[backup-file].dump
```

After restore, point a non-production EMBER instance at the test database and verify startup, readiness, login, business projects, Website Studio pages, and uploaded images. Do not change production `DATABASE_URL` until the owner has reviewed the test and explicitly approved a migration.

A backup is not considered disaster-recovery ready until a restore has been completed and the restored application data and uploads have been checked.

## Workspace data export

Workspace owners and admins can download a JSON export from the business dashboard. The authenticated `GET /api/business/backup` endpoint scopes the export to the caller's workspace and includes workspace metadata, members, projects, goals, sales, automations, website drafts, orders and integration metadata.

The export intentionally excludes passwords, sessions, reset and invitation tokens, encrypted integration credentials, and uploaded binary files. It is a portability/data-copy feature, not a complete PostgreSQL backup and not a verified restore package. Keep uploaded files separately and do not rely on this JSON export as the only disaster-recovery copy. A complete recovery plan still requires a database backup that includes the upload-blob table and a tested restore procedure.
