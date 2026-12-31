#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import {
  assertSafeRestoreTarget,\n  assertBackupArchiveContents,
  createPostgresBackupManifest,
  parsePostgresUrl,
  verifyPostgresBackupManifest,
  type PostgresBackupManifest,
} from '../server/postgresBackup.ts';

function fail(message: string): never { throw new Error(message); }

function run(binary: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(binary, args, { env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) fail(`Could not run ${binary}. Install PostgreSQL client tools and ensure ${binary} is on PATH.`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().slice(-3000);
    fail(`${binary} failed with exit code ${result.status ?? 'unknown'}.${detail ? `\\n${detail}` : ''}`);
  }
  return (result.stdout || '').trim();
}

function connectionArgs(raw: string): { args: string[]; env: NodeJS.ProcessEnv; database: string } {
  const parsed = parsePostgresUrl(raw);
  const env = {
    ...process.env,
    PGPASSWORD: parsed.password,
    PGSSLMODE: parsed.sslmode,
  };
  return {
    args: ['--host', parsed.host, '--port', String(parsed.port), '--username', parsed.username, '--dbname', parsed.database, '--no-password'],
    env,
    database: parsed.database,
  };
}

function manifestPath(archivePath: string): string { return `${archivePath}.manifest.json`; }

function writeJsonExclusive(file: string, value: unknown): void {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(file, 0o600);
  } finally { fs.rmSync(temp, { force: true }); }
}

function assertArchiveHasRequiredTables(listing: string): void {
  const required = ["ember_state", "ember_uploads"];
  for (const table of required) {
    const escaped = table.replace(/[.*+?^${}()|[\]\\]/g, "\\async function readAndVerify(archive: string): Promise<PostgresBackupManifest> {");
    const hasTableData = new RegExp("^\\s*\\d+;\\s*\\d+\\s+TABLE DATA\\s+public\\s+" + escaped + "\\s", "m").test(listing);
    if (!hasTableData) fail(`Backup archive is incomplete: TABLE DATA for public.${table} is missing.`);
  }
}

async function readAndVerify(archive: string): Promise<PostgresBackupManifest> {
  const sidecar = manifestPath(archive);
  const manifest = JSON.parse(fs.readFileSync(sidecar, 'utf8')) as PostgresBackupManifest;
  await verifyPostgresBackupManifest(archive, manifest);
  const listing = run('pg_restore', ['--list', archive], process.env);\n  assertBackupArchiveContents(listing);
  return manifest;
}

async function backup(archivePath: string): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set.');
  const archive = path.resolve(archivePath);
  const sidecar = manifestPath(archive);
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  if (fs.existsSync(archive) || fs.existsSync(sidecar)) fail('Refusing to overwrite an existing backup or manifest.');
  const connection = connectionArgs(url);
  const temp = `${archive}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    const version = run('pg_dump', ['--version'], process.env);
    run('pg_dump', [...connection.args, '--format=custom', '--no-owner', '--no-acl', '--file', temp], connection.env);
    const listing = run('pg_restore', ['--list', temp], process.env);\n    assertArchiveHasRequiredTables(listing);
    const manifest = await createPostgresBackupManifest(temp, connection.database, version);
    fs.copyFileSync(temp, archive, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(archive, 0o600);
    writeJsonExclusive(sidecar, manifest);
    console.log(`Backup created and archive structure checked: ${archive}`);
    console.log(`SHA-256: ${manifest.sha256}`);
    console.log('The archive includes the full database state and uploaded-file blobs. Store both files somewhere durable and private.');
  } finally { fs.rmSync(temp, { force: true }); }
}

async function verify(archivePath: string): Promise<void> {
  const archive = path.resolve(archivePath);
  const manifest = await readAndVerify(archive);
  console.log('Backup checksum and PostgreSQL archive structure are valid.');
  console.log(`Database: ${manifest.databaseName}; bytes: ${manifest.archiveBytes}; created: ${manifest.createdAt}`);
}

async function restore(archivePath: string): Promise<void> {
  const archive = path.resolve(archivePath);
  const manifest = await readAndVerify(archive);
  const sourceUrl = process.env.DATABASE_URL;
  const targetUrl = process.env.EMBER_RESTORE_DATABASE_URL;
  if (!sourceUrl || !targetUrl) fail('Set DATABASE_URL (source) and EMBER_RESTORE_DATABASE_URL (a separate empty target database).');
  const source = parsePostgresUrl(sourceUrl);
  const target = parsePostgresUrl(targetUrl);
  const pool = new Pool({ connectionString: targetUrl, max: 1, connectionTimeoutMillis: 5000 });
  let existingObjects: string[] = [];
  try {
    const result = await pool.query(
      `SELECT object_name FROM (
         SELECT 'schema:' || nspname AS object_name
         FROM pg_namespace
         WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'public')
         UNION ALL
         SELECT 'relation:' || n.nspname || '.' || c.relname
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
           AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
         UNION ALL
         SELECT 'function:' || n.nspname || '.' || p.proname
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
         UNION ALL
         SELECT 'extension:' || extname FROM pg_extension WHERE extname <> 'plpgsql'
       ) objects ORDER BY object_name`
    );
    existingObjects = result.rows.map((row) => String(row.object_name));
  } finally { await pool.end(); }
  assertSafeRestoreTarget(source, target, existingObjects);
  const connection = connectionArgs(targetUrl);
  run('pg_restore', [...connection.args, '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl', archive], connection.env);
  console.log(`Restore completed into the previously empty database "${target.database}".`);
  console.log(`Restored archive from ${manifest.createdAt}. Verify application startup and uploaded assets before any production cutover.`);
}

async function main(): Promise<void> {
  const [command, archive] = process.argv.slice(2);
  if (!command || !archive || !['backup', 'verify', 'restore'].includes(command)) {
    fail('Usage: bun run db:backup -- <backup.dump> | bun run db:backup:verify -- <backup.dump> | bun run db:backup:restore -- <backup.dump>');
  }
  if (command === 'backup') await backup(archive);
  else if (command === 'verify') await verify(archive);
  else await restore(archive);
}

main().catch((error: unknown) => {
  console.error(`EMBER PostgreSQL backup: ${error instanceof Error ? error.message : 'operation failed'}`);
  process.exitCode = 1;
});
