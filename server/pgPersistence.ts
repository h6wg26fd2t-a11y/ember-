/**
 * PostgreSQL persistence adapter for the EMBER JSON working store. Wired into server.ts when DATABASE_URL is configured.
 * pg.Pool satisfies Queryable. restoreSnapshot() must run BEFORE createEmberServer().
 */
import fs from 'node:fs';
import path from 'node:path';

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS ember_state (
    id smallint PRIMARY KEY CHECK (id = 1),
    revision bigint NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS ember_uploads (
    filename text PRIMARY KEY,
    content bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
];

export class StaleStateError extends Error {
  constructor() {
    super('Stored state changed since it was loaded; refusing to overwrite it.');
    this.name = 'StaleStateError';
  }
}

export async function migrate(db: Queryable): Promise<void> {
  for (const sql of MIGRATIONS) await db.query(sql);
}

export async function loadState(db: Queryable): Promise<{ revision: number; data: unknown } | null> {
  const { rows } = await db.query('SELECT revision, data FROM ember_state WHERE id = 1');
  const row = rows[0];
  return row ? { revision: Number(row.revision), data: row.data } : null;
}

/** Pass revision 0 for the first save. Returns the new revision. */
export async function saveState(db: Queryable, data: unknown, revision: number): Promise<number> {
  const json = JSON.stringify(data);
  const { rows } =
    revision === 0
      ? await db.query(
          'INSERT INTO ember_state (id, revision, data) VALUES (1, 1, $1::jsonb) ON CONFLICT (id) DO NOTHING RETURNING revision',
          [json]
        )
      : await db.query(
          'UPDATE ember_state SET data = $1::jsonb, revision = revision + 1, updated_at = now() WHERE id = 1 AND revision = $2 RETURNING revision',
          [json, revision]
        );
  if (!rows[0]) throw new StaleStateError();
  return Number(rows[0].revision);
}

/** Writes the stored state to the JSON file. Returns its revision, or 0 if the database is empty. */
export async function restoreSnapshot(db: Queryable, file: string): Promise<number> {
  await migrate(db);
  const state = await loadState(db);
  if (!state) return 0;
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true });
  const temporaryFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporaryFile, JSON.stringify(state.data), { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    try {
      fs.rmSync(temporaryFile, { force: true });
    } catch {
      // Preserve the original restore error if temporary-file cleanup also fails.
    }
    throw error;
  }
  return state.revision;
}

/** Returns a function that saves the JSON file when it has changed. Calls run one at a time. */
export function createSnapshotSync(db: Queryable, file: string, initialRevision: number): () => Promise<void> {
  let revision = initialRevision;
  let saved = revision && fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
  let queue: Promise<void> = Promise.resolve();
  return () => {
    const run = queue.then(async () => {
      if (!fs.existsSync(file)) return;
      const raw = fs.readFileSync(file, 'utf-8');
      if (raw === saved) return;
      revision = await saveState(db, JSON.parse(raw), revision);
      saved = raw;
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

export async function saveUpload(db: Queryable, filename: string, content: Uint8Array): Promise<void> {
  await db.query(
    'INSERT INTO ember_uploads (filename, content) VALUES ($1, $2) ON CONFLICT (filename) DO UPDATE SET content = EXCLUDED.content',
    [filename, content]
  );
}

export async function loadUpload(db: Queryable, filename: string): Promise<Uint8Array | null> {
  const { rows } = await db.query('SELECT content FROM ember_uploads WHERE filename = $1', [filename]);
  return (rows[0]?.content as Uint8Array | undefined) ?? null;
}
