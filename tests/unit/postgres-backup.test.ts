// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSafeRestoreTarget,
  assertBackupArchiveContents,
  createPostgresBackupManifest,
  parsePostgresUrl,
  samePostgresDatabase,
  verifyPostgresBackupManifest,
} from '../../server/postgresBackup.ts';

const dirs: string[] = [];
function tempFile(content = 'postgres archive fixture'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-backup-'));
  dirs.push(dir);
  const file = path.join(dir, 'database.dump');
  fs.writeFileSync(file, content, { mode: 0o600 });
  return file;
}
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe('PostgreSQL backup safety', () => {
  it('creates a manifest with a checksum but no connection secrets', async () => {
    const file = tempFile();
    const manifest = await createPostgresBackupManifest(file, 'ember_business_db', 'pg_dump 18.1', '2026-12-31T12:00:00.000Z');
    expect(manifest.sha256).toBe(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    expect(manifest.includedTables).toEqual(['ember_state', 'ember_uploads']);
    expect(JSON.stringify(manifest)).not.toContain('password');
    expect(JSON.stringify(manifest)).not.toContain('host');
    await expect(verifyPostgresBackupManifest(file, manifest)).resolves.toBeUndefined();
  });

  it('rejects a changed or truncated archive', async () => {
    const file = tempFile();
    const manifest = await createPostgresBackupManifest(file, 'ember_business_db', 'pg_dump 18.1');
    fs.appendFileSync(file, 'tampered');
    await expect(verifyPostgresBackupManifest(file, manifest)).rejects.toThrow(/checksum|size/i);
  });

  it('parses encoded credentials and database names without exposing them', () => {
    const parsed = parsePostgresUrl('postgresql://ember%40user:p%40ss%3Aword@db.example.com:5433/ember%2Dbusiness?sslmode=require');
    expect(parsed).toMatchObject({ host: 'db.example.com', port: 5433, username: 'ember@user', password: 'p@ss:word', database: 'ember-business', sslmode: 'require' });
  });

  it('requires both state and upload table data in the PostgreSQL archive listing', () => {
    const valid = '; 1; 0 0 TABLE DATA public ember_state postgres\n; 2; 0 0 TABLE DATA public ember_uploads postgres';
    expect(() => assertBackupArchiveContents(valid)).not.toThrow();
    expect(() => assertBackupArchiveContents('; 1; 0 0 TABLE DATA public ember_state postgres')).toThrow(/ember_uploads/);
    expect(() => assertBackupArchiveContents('')).toThrow(/ember_state/);
  });

  it('refuses restores to the source database or a target containing objects', () => {
    const source = parsePostgresUrl('postgres://user:secret@db.example.com:5432/ember');
    const same = parsePostgresUrl('postgres://other:password@DB.EXAMPLE.COM:5432/ember');
    expect(samePostgresDatabase(source, same)).toBe(true);
    expect(() => assertSafeRestoreTarget(source, same, [])).toThrow(/same PostgreSQL database/i);
    const target = parsePostgresUrl('postgres://user:secret@restore.example.com:5432/ember_restore');
    expect(() => assertSafeRestoreTarget(source, target, ['relation:public.ember_state'])).toThrow(/contains existing objects/i);
    expect(() => assertSafeRestoreTarget(source, target, [])).not.toThrow();
  });
});
