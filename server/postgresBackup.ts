import crypto from 'node:crypto';
import fs from 'node:fs';

export interface PostgresBackupManifest {
  format: 'ember-postgres-backup';
  formatVersion: 1;
  createdAt: string;
  databaseName: string;
  archiveFile: string;
  archiveBytes: number;
  sha256: string;
  pgDumpVersion: string;
  includedTables: ['ember_state', 'ember_uploads'];
}

export interface ParsedPostgresUrl {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  sslmode: string;
}

export function parsePostgresUrl(raw: string): ParsedPostgresUrl {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('A valid PostgreSQL connection URL is required.'); }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('The connection URL must use postgres:// or postgresql://.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !database || !url.username) throw new Error('The PostgreSQL URL is missing its host, database or username.');
  const sslmode = url.searchParams.get('sslmode') || (url.searchParams.get('ssl') === 'false' ? 'disable' : 'require');
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    sslmode,
  };
}

\nexport function assertBackupArchiveContents(listing: string): void {
  for (const table of ['ember_state', 'ember_uploads']) {
    const escaped = table.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\export function samePostgresDatabase');
    const hasTableData = new RegExp('^\\\\s*\\\\d+;\\\\s*\\\\d+\\\\s+TABLE DATA\\\\s+public\\\\s+' + escaped + '\\\\s', 'm').test(listing);
    if (!hasTableData) throw new Error(`Backup archive is incomplete: TABLE DATA for public.${table} is missing.`);
  }
}
\nexport function samePostgresDatabase(left: ParsedPostgresUrl, right: ParsedPostgresUrl): boolean {
  return left.host.toLowerCase() === right.host.toLowerCase()
    && left.port === right.port
    && left.database === right.database;
}

export function assertSafeRestoreTarget(
  source: ParsedPostgresUrl,
  target: ParsedPostgresUrl,
  existingObjects: string[]
): void {
  if (samePostgresDatabase(source, target)) {
    throw new Error('Restore refused: source and target point to the same PostgreSQL database.');
  }
  if (existingObjects.length > 0) {
    throw new Error('Restore refused: target database contains existing objects. Use a newly created, empty database; existing data is never overwritten.');
  }
}

export async function createPostgresBackupManifest(
  archivePath: string,
  databaseName: string,
  pgDumpVersion: string,
  createdAt = new Date().toISOString()
): Promise<PostgresBackupManifest> {
  const stat = fs.statSync(archivePath);
  if (!stat.isFile() || stat.size === 0) throw new Error('Backup archive is empty or is not a regular file.');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(archivePath)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  return {
    format: 'ember-postgres-backup',
    formatVersion: 1,
    createdAt,
    databaseName,
    archiveFile: 'custom-format PostgreSQL archive',
    archiveBytes: stat.size,
    sha256,
    pgDumpVersion,
    includedTables: ['ember_state', 'ember_uploads'],
  };
}

export async function verifyPostgresBackupManifest(archivePath: string, manifest: PostgresBackupManifest): Promise<void> {
  if (!manifest || manifest.format !== 'ember-postgres-backup' || manifest.formatVersion !== 1) {
    throw new Error('Unsupported or invalid EMBER PostgreSQL backup manifest.');
  }
  if (!Array.isArray(manifest.includedTables)
    || !manifest.includedTables.includes('ember_state')
    || !manifest.includedTables.includes('ember_uploads')) {
    throw new Error('Backup manifest does not confirm both EMBER state and upload tables.');
  }
  const stat = fs.statSync(archivePath);
  if (!stat.isFile() || stat.size !== manifest.archiveBytes) throw new Error('Backup archive size does not match its manifest.');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(archivePath)) hash.update(chunk);
  const actual = hash.digest('hex');
  const expected = String(manifest.sha256 || '');
  if (!/^[a-f0-9]{64}$/.test(expected) || actual !== expected) {
    throw new Error('Backup archive checksum verification failed.');
  }
}
