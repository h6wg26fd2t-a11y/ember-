// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSnapshotSync, restoreSnapshot, saveState, StaleStateError, type Queryable } from '../../server/pgPersistence.ts';

function fakeDb() {
  let row: { revision: number; data: unknown } | null = null;
  const db: Queryable = {
    async query(sql, values = []) {
      if (sql.startsWith('SELECT revision')) return { rows: row ? [row] : [] };
      if (sql.startsWith('INSERT INTO ember_state')) {
        if (row) return { rows: [] };
        row = { revision: 1, data: JSON.parse(String(values[0])) };
        return { rows: [row] };
      }
      if (sql.startsWith('UPDATE ember_state')) {
        if (!row || row.revision !== values[1]) return { rows: [] };
        row = { revision: row.revision + 1, data: JSON.parse(String(values[0])) };
        return { rows: [row] };
      }
      return { rows: [] };
    },
  };
  return db;
}

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ember-pg-')), 'store.json');

describe('pgPersistence', () => {
  it('restores saved changes on a fresh disk', async () => {
    const db = fakeDb();
    const first = tmpFile();
    const sync = createSnapshotSync(db, first, await restoreSnapshot(db, first));
    fs.writeFileSync(first, '{"users":[1]}');
    await sync();
    fs.writeFileSync(first, '{"users":[1,2]}');
    await sync();

    const second = tmpFile();
    expect(await restoreSnapshot(db, second)).toBe(2);
    expect(JSON.parse(fs.readFileSync(second, 'utf-8'))).toEqual({ users: [1, 2] });
  });

  it('refuses to overwrite newer state', async () => {
    const db = fakeDb();
    await saveState(db, {}, 0);
    await expect(saveState(db, {}, 7)).rejects.toBeInstanceOf(StaleStateError);
  });
});
