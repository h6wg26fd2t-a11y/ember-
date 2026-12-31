# PostgreSQL production persistence

EMBER uses PostgreSQL as its durable production snapshot and upload-blob store. The existing JSON store remains the in-process working store and local atomic recovery copy.

## Required production configuration

Set these environment variables on the server service:

- `NODE_ENV=production`
- `DATABASE_URL`: the PostgreSQL connection string for the service's database.
- `PORT`: supplied by the hosting platform; EMBER defaults to 3000 when absent.
- `EMBER_DATA_DIR` (optional): local directory for the atomic JSON snapshot and backup files.

The server requires `DATABASE_URL` in production and deliberately refuses to start in production without it. Local development may omit it and use JSON storage.

For the current Render Blueprint, `DATABASE_URL` is a manual secret (`sync: false`) so Render does not create an expiring Free PostgreSQL database or incur a database charge. Create a Neon project on its Free plan, copy its pooled PostgreSQL connection string, and enter it as `DATABASE_URL` in the Render service Environment page. Neon Free currently includes 1 GB storage, 100 compute-hours and 5 GB public network transfer per project per month; compute scales to zero after 5 minutes. If a monthly quota is exhausted, database compute or network access can be suspended until the next billing period. These limits make it suitable for a small demo, not a production availability guarantee. Keep independent exports of important data. Never commit the connection string to Git.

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

- Run one application instance against a given EMBER database for now. The snapshot uses a single revision row and rejects stale writes; multi-instance concurrent writes need a transactional database-backed store rather than this snapshot adapter.
- The snapshot is queued after the local atomic JSON flush, not committed in the same transaction as each HTTP mutation. A sudden process or host loss can therefore leave a very small window of recent state not yet copied to PostgreSQL. Upload bytes are committed before upload success is returned.
- Back up PostgreSQL independently. The local JSON backup is useful for recovery but is not a substitute for a database backup.
- The database migration is idempotent and runs at startup. No destructive migration is performed.
