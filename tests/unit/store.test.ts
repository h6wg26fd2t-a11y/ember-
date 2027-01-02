import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EmberStore,
  StoreLoadError,
  createId,
  defaultUserSettings,
  hashPassword,
  isValidSafeUrl,
  normalizeChannelName,
  normalizeUsername,
  sha256,
  verifyPassword,
  type StoredUser,
} from '../../server/store.ts';
import { DEFAULT_MEMBER_PERMISSIONS } from '../../src/types/ember.ts';

function makeUser(store: EmberStore, username: string, email: string): StoredUser {
  const { hash, salt } = hashPassword('StrongPass123!');
  const user: StoredUser = {
    id: createId('usr'),
    email,
    username,
    displayName: username.toUpperCase(),
    avatarUrl: null,
    bio: '',
    customStatus: '',
    status: 'online',
    gameActivity: null,
    passwordHash: hash,
    passwordSalt: salt,
    settings: defaultUserSettings(),
    blockedUserIds: [],
    createdAt: new Date().toISOString(),
  };
  store.db.users.push(user);
  return user;
}

describe('EmberStore pure helpers', () => {
  it('hashes and verifies passwords with timing-safe comparison', () => {
    const { hash, salt } = hashPassword('EMBER-Secret-99');
    expect(verifyPassword('EMBER-Secret-99', hash, salt)).toBe(true);
    expect(verifyPassword('wrong-password', hash, salt)).toBe(false);
    expect(verifyPassword('EMBER-Secret-99', hash.slice(0, 10), salt)).toBe(false);
    expect(sha256('abc')).toBe(sha256('abc'));
    expect(sha256('abc')).not.toBe(sha256('abcd'));
  });

  it('normalizes usernames and channel names safely', () => {
    expect(normalizeUsername('  Kai_Valen!@# ')).toBe('kai_valen');
    expect(normalizeChannelName('  Match Lobby #1!  ')).toBe('match-lobby-1');
    expect(normalizeChannelName('a'.repeat(80)).length).toBe(48);
  });

  it('validates safe URLs and rejects javascript/data/traversal schemes', () => {
    expect(isValidSafeUrl(null)).toBe(true);
    expect(isValidSafeUrl('https://example.com/avatar.png')).toBe(true);
    expect(isValidSafeUrl('/api/uploads/abc-123.png')).toBe(true);
    expect(isValidSafeUrl('/src/assets/images/logo.png')).toBe(true);
    expect(isValidSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isValidSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isValidSafeUrl('/api/uploads/../secret.json')).toBe(false);
  });
});

describe('EmberStore persistence, sessions, and permissions', () => {
  let tmpDir: string;
  let store: EmberStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-store-test-'));
    store = new EmberStore(tmpDir);
  });

  afterEach(() => {
    store.cancelScheduledSave();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates, resolves, expires, and revokes sessions', () => {
    const user = makeUser(store, 'alice', 'alice@example.com');
    const token = store.createSession(user.id);
    expect(store.resolveSession(token)?.id).toBe(user.id);
    expect(store.resolveSession('invalid-token')).toBeNull();

    store.revokeSession(token);
    expect(store.resolveSession(token)).toBeNull();

    const t1 = store.createSession(user.id);
    const t2 = store.createSession(user.id);
    const otherUser = makeUser(store, 'bob', 'bob@example.com');
    const otherToken = store.createSession(otherUser.id);
    store.revokeAllUserSessions(user.id, t2);
    expect(store.resolveSession(t1)).toBeNull();
    expect(store.resolveSession(t2)?.id).toBe(user.id);
    expect(store.resolveSession(otherToken)?.id).toBe(otherUser.id);

    store.revokeAllUserSessions(user.id);
    expect(store.resolveSession(t2)).toBeNull();
  });

  it('persists and restores upload blobs through configured external storage callbacks', async () => {
    const blobs = new Map<string, Uint8Array>();
    store = new EmberStore(tmpDir, {
      saveUploadBlob: async (filename, content) => { blobs.set(filename, new Uint8Array(content)); },
      loadUploadBlob: async (filename) => blobs.get(filename) ?? null,
    });
    const content = new Uint8Array([7, 8, 9]);
    await store.persistUploadBlob('upload.png', content);
    expect(Array.from((await store.loadUploadBlob('upload.png')) ?? [])).toEqual([7, 8, 9]);
    expect(await store.loadUploadBlob('missing.png')).toBeNull();
  });

  it('waits for the external PostgreSQL snapshot after a successful local flush', async () => {
    let calls = 0;
    store = new EmberStore(tmpDir, { onFlush: async () => { calls += 1; } });
    makeUser(store, 'postgres_snapshot', 'postgres_snapshot@example.com');
    expect(store.flushSync().ok).toBe(true);
    await store.waitForExternalPersistence();
    expect(calls).toBe(1);
    expect(store.getHealthStatus().ready).toBe(true);
  });

  it('marks persistence health degraded when the PostgreSQL snapshot fails', async () => {
    store = new EmberStore(tmpDir, { onFlush: async () => { throw new Error('database unavailable'); } });
    makeUser(store, 'postgres_failure', 'postgres_failure@example.com');
    expect(store.flushSync().ok).toBe(true);
    await expect(store.waitForExternalPersistence()).rejects.toThrow('database unavailable');
    expect(store.getHealthStatus().ready).toBe(false);
    expect(store.getHealthStatus().lastError).toContain('database unavailable');
  });

  it('persists state atomically to isolated dataDir and reloads it', () => {
    const user = makeUser(store, 'persisted', 'persisted@example.com');
    store.createServerWithDefaults(user.id, {
      name: 'Obsidian Keep',
      description: 'Test persistence',
      iconUrl: null,
      template: 'gaming',
      isPublic: true,
      category: 'Gaming',
      tags: ['fps'],
    });
    store.flushSync();

    const reloaded = new EmberStore(tmpDir);
    expect(reloaded.getUserByUsername('persisted')?.email).toBe('persisted@example.com');
    expect(reloaded.db.servers.some((s) => s.name === 'Obsidian Keep')).toBe(true);
    expect(reloaded.db.channels.some((c) => c.kind === 'voice')).toBe(true);
    reloaded.cancelScheduledSave();
  });

  it('enforces private channel view and send overrides in checkMessageSendPermission', () => {
    const owner = makeUser(store, 'owner', 'owner@example.com');
    const member = makeUser(store, 'member', 'member@example.com');
    const snap = store.createServerWithDefaults(owner.id, {
      name: 'Security Test',
      description: '',
      iconUrl: null,
      template: 'community',
      isPublic: false,
      category: 'Community',
      tags: [],
    });

    store.db.members.push({
      userId: member.id,
      serverId: snap.server.id,
      roleIds: [],
      nickname: null,
      joinedAt: new Date().toISOString(),
    });

    const staffRole = {
      id: createId('role'),
      serverId: snap.server.id,
      name: 'Staff',
      color: '#dc2626',
      position: 5,
      isDefault: false,
      permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
    };
    store.db.roles.push(staffRole);

    const privateChannel = {
      id: createId('ch'),
      serverId: snap.server.id,
      categoryId: null,
      name: 'staff-only',
      topic: '',
      kind: 'text' as const,
      smartMode: 'none' as const,
      isPrivate: true,
      allowedRoleIds: [staffRole.id],
      overrides: [],
      position: 9,
      lastMessageAt: null,
      createdAt: new Date().toISOString(),
    };
    store.db.channels.push(privateChannel);

    // Regular member must NOT be allowed to post in private channel
    const denied = store.checkMessageSendPermission(member.id, 'channel', privateChannel.id);
    expect(denied.allowed).toBe(false);
    expect(denied.status).toBe(403);

    // Owner always allowed
    expect(store.checkMessageSendPermission(owner.id, 'channel', privateChannel.id).allowed).toBe(true);

    // Granting allowSend: false override on general blocks sending
    const generalSnap = snap.channels.find((c) => c.name === 'general')!;
    const general = store.db.channels.find((c) => c.id === generalSnap.id)!;
    const memberRole = store.db.roles.find((r) => r.serverId === snap.server.id && r.isDefault)!;
    const memberRecord = store.getServerMember(snap.server.id, member.id)!;
    memberRecord.roleIds = [staffRole.id];
    general.overrides = [{ roleId: staffRole.id, allowSend: false }];
    expect(memberRole.isDefault).toBe(true);
    expect(store.checkMessageSendPermission(member.id, 'channel', general.id).allowed).toBe(false);

    // Now member has staff role so they can post in staff-only private channel
    expect(store.checkMessageSendPermission(member.id, 'channel', privateChannel.id).allowed).toBe(true);
  });

  it('respects notification mute categories and tracks voice room state', () => {
    const user = makeUser(store, 'quiet', 'quiet@example.com');
    user.settings.notifications.muteGaming = true;

    expect(
      store.addNotification({
        userId: user.id,
        kind: 'party_invite',
        title: 'Squad up',
        body: 'Party open',
      })
    ).toBeNull();

    expect(
      store.addNotification({
        userId: user.id,
        kind: 'dm',
        title: 'Direct message',
        body: 'Hey!',
      })
    ).not.toBeNull();

    user.settings.notifications.muteAll = true;
    expect(
      store.addNotification({
        userId: user.id,
        kind: 'dm',
        title: 'Muted',
        body: 'Should drop',
      })
    ).toBeNull();

    expect(store.markSocketConnected(user.id)).toBe(true);
    expect(store.markSocketConnected(user.id)).toBe(false);
    expect(store.markSocketDisconnected(user.id)).toBe(false);
    expect(store.markSocketDisconnected(user.id)).toBe(true);

    store.joinVoiceRoom(user, 'ch_voice', 'srv_1');
    expect(store.getVoiceParticipants('ch_voice')).toHaveLength(1);
    const updated = store.updateVoiceParticipant(user.id, 'ch_voice', { muted: true, sharingScreen: true });
    expect(updated?.muted).toBe(true);
    expect(updated?.sharingScreen).toBe(true);
    expect(store.leaveAllVoiceRooms(user.id)).toEqual(['ch_voice']);
    expect(store.getVoiceParticipants('ch_voice')).toHaveLength(0);
  });
});

describe('EmberStore data safety, backup, and recovery', () => {
  let tmpDir: string;
  let dbFile: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-safety-test-'));
    dbFile = path.join(tmpDir, 'ember-store.json');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('starts cleanly with an empty DB when the database file does not exist', () => {
    const store = new EmberStore(tmpDir);
    expect(store.db.users).toEqual([]);
    expect(store.db.version).toBe(8);
    expect(store.db.businessAiConversations).toEqual([]);
    expect(store.db.businessMarketingDrafts).toEqual([]);
    expect(store.getHealthStatus().ready).toBe(true);
    expect(store.getHealthStatus().backupAvailable).toBe(false);
    store.cancelScheduledSave();
  });

  it('refuses to start and preserves the original file on corrupted JSON', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const corruptPayload = '{ "users": [ { "id": "usr_1", "email": "secret@example.com"';
    fs.writeFileSync(dbFile, corruptPayload, 'utf-8');

    expect(() => new EmberStore(tmpDir)).toThrowError(StoreLoadError);
    expect(fs.readFileSync(dbFile, 'utf-8')).toBe(corruptPayload);
    expect(errSpy).toHaveBeenCalled();
    // Safe logs must never leak raw database content or user emails
    const logged = errSpy.mock.calls.flat().join(' ');
    expect(logged).not.toContain('secret@example.com');
  });

  it('refuses to start and preserves the original file on invalid schema shapes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const bad of ['[]', '{}', '{"version":2,"users":"not-an-array"}', '{"version":"bad","users":[]}']) {
      fs.writeFileSync(dbFile, bad, 'utf-8');
      expect(() => new EmberStore(tmpDir)).toThrowError(StoreLoadError);
      expect(fs.readFileSync(dbFile, 'utf-8')).toBe(bad);
    }
  });

  it('refuses to start when the database path is unreadable (e.g. a directory)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fs.mkdirSync(dbFile);
    expect(() => new EmberStore(tmpDir)).toThrowError(StoreLoadError);
    expect(fs.statSync(dbFile).isDirectory()).toBe(true);
  });

  it('preserves existing valid data, cleans up temp files, and marks store degraded on failed write', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = new EmberStore(tmpDir);
    makeUser(store, 'original', 'original@example.com');
    expect(store.flushSync().ok).toBe(true);
    const originalDiskContent = fs.readFileSync(dbFile, 'utf-8');

    // Mutate in memory, then simulate a failed rename on the primary DB file (e.g. ENOSPC / disk failure)
    makeUser(store, 'unsaved', 'unsaved@example.com');
    const origRename = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) === dbFile) {
        const err = new Error('Simulated disk full') as NodeJS.ErrnoException;
        err.code = 'ENOSPC';
        throw err;
      }
      return origRename(from, to);
    });

    const result = store.flushSync();
    expect(result.ok).toBe(false);
    expect(renameSpy).toHaveBeenCalled();
    renameSpy.mockRestore();
    expect(fs.readFileSync(dbFile, 'utf-8')).toBe(originalDiskContent);
    expect(store.hasPendingChanges()).toBe(true);
    expect(store.getHealthStatus().ready).toBe(false);
    expect(store.getHealthStatus().consecutiveFailures).toBe(1);
    expect(store.getHealthStatus().lastError).toContain('ENOSPC');

    // Temp files must be cleaned up after failure
    const leftoverTemps = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
    expect(leftoverTemps).toEqual([]);

    // Logs must not leak user data
    const logged = errSpy.mock.calls.flat().join(' ');
    expect(logged).not.toContain('unsaved@example.com');

    // Subsequent successful flush restores readiness and saves pending data
    const retry = store.flushSync();
    expect(retry.ok).toBe(true);
    expect(store.getHealthStatus().ready).toBe(true);
    expect(store.hasPendingChanges()).toBe(false);
    const reloaded = new EmberStore(tmpDir);
    expect(reloaded.getUserByUsername('unsaved')?.email).toBe('unsaved@example.com');
    reloaded.cancelScheduledSave();
  });

  it('rotates safe backups, refuses to back up corrupt data, and recovers while preserving corrupt file', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = new EmberStore(tmpDir, { backupIntervalMs: 0 });
    makeUser(store, 'first', 'first@example.com');
    expect(store.flushSync().ok).toBe(true);

    // Second write rotates backup of the previously committed valid file
    makeUser(store, 'second', 'second@example.com');
    expect(store.flushSync({ forceBackup: true }).ok).toBe(true);
    expect(store.getHealthStatus().backupAvailable).toBe(true);
    expect(fs.existsSync(store.backupFile)).toBe(true);

    // Corrupt primary file on disk: createBackup must refuse to overwrite the good backup
    const backupBefore = fs.readFileSync(store.backupFile, 'utf-8');
    fs.writeFileSync(dbFile, '{broken-json', 'utf-8');
    expect(() => store.createBackup()).toThrow();
    expect(fs.readFileSync(store.backupFile, 'utf-8')).toBe(backupBefore);

    // Recovery preserves the corrupt file and restores valid backup
    const recovered = EmberStore.restoreFromBackup(tmpDir);
    expect(recovered.preservedCorruptPath).toBeTruthy();
    expect(fs.readFileSync(recovered.preservedCorruptPath!, 'utf-8')).toBe('{broken-json');

    const reloaded = new EmberStore(tmpDir);
    expect(reloaded.getUserByUsername('first')?.email).toBe('first@example.com');
    reloaded.cancelScheduledSave();
  });

  it('throws BACKUP_MISSING when restoring without a backup and keeps original file untouched', () => {
    fs.writeFileSync(dbFile, '{corrupt', 'utf-8');
    expect(() => EmberStore.restoreFromBackup(tmpDir)).toThrowError(StoreLoadError);
    expect(fs.readFileSync(dbFile, 'utf-8')).toBe('{corrupt');
  });
});

