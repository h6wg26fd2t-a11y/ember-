// server.ts
import http from "node:http";
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";

// server/store.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// src/types/ember.ts
var DEFAULT_MEMBER_PERMISSIONS = {
  administrator: false,
  manageServer: false,
  manageChannels: false,
  manageRoles: false,
  manageMessages: false,
  kickMembers: false,
  createInvites: true,
  sendMessages: true,
  uploadFiles: true,
  connectVoice: true,
  shareScreen: true,
  pinMessages: false,
  manageModeration: false
};
var ADMIN_PERMISSIONS = {
  administrator: true,
  manageServer: true,
  manageChannels: true,
  manageRoles: true,
  manageMessages: true,
  kickMembers: true,
  createInvites: true,
  sendMessages: true,
  uploadFiles: true,
  connectVoice: true,
  shareScreen: true,
  pinMessages: true,
  manageModeration: true
};

// src/lib/permissions.ts
var EMPTY_PERMS = {
  administrator: false,
  manageServer: false,
  manageChannels: false,
  manageRoles: false,
  manageMessages: false,
  kickMembers: false,
  createInvites: false,
  sendMessages: false,
  uploadFiles: false,
  connectVoice: false,
  shareScreen: false,
  pinMessages: false,
  manageModeration: false
};
var FULL_PERMS = {
  administrator: true,
  manageServer: true,
  manageChannels: true,
  manageRoles: true,
  manageMessages: true,
  kickMembers: true,
  createInvites: true,
  sendMessages: true,
  uploadFiles: true,
  connectVoice: true,
  shareScreen: true,
  pinMessages: true,
  manageModeration: true
};
function computeMemberPermissions(userId, server, roles, member) {
  if (server.ownerId === userId) {
    return { ...FULL_PERMS };
  }
  const base = { ...EMPTY_PERMS };
  if (!member) return base;
  const assigned = roles.filter((r) => r.isDefault || member.roleIds.includes(r.id));
  for (const role of assigned) {
    Object.keys(base).forEach((k) => {
      if (role.permissions[k]) base[k] = true;
    });
  }
  if (base.administrator) {
    return { ...FULL_PERMS };
  }
  return base;
}
function canViewChannel(userId, server, channel, roles, member) {
  if (!member) return false;
  if (server.ownerId === userId) return true;
  const perms = computeMemberPermissions(userId, server, roles, member);
  if (perms.administrator || perms.manageChannels) return true;
  if (!channel.isPrivate) {
    const blockedOverride = channel.overrides.find(
      (o) => member.roleIds.includes(o.roleId) && o.allowView === false
    );
    const allowedOverride = channel.overrides.find(
      (o) => member.roleIds.includes(o.roleId) && o.allowView === true
    );
    if (blockedOverride && !allowedOverride) return false;
    return true;
  }
  return channel.allowedRoleIds.some((rid) => member.roleIds.includes(rid)) || channel.overrides.some((o) => member.roleIds.includes(o.roleId) && o.allowView === true);
}
function canSendInChannel(userId, server, channel, roles, member) {
  if (!canViewChannel(userId, server, channel, roles, member)) return false;
  if (channel.kind === "voice") return false;
  if (server.ownerId === userId) return true;
  const perms = computeMemberPermissions(userId, server, roles, member);
  if (perms.administrator) return true;
  if (channel.kind === "announcement") {
    const explicit = channel.overrides.some(
      (o) => member?.roleIds.includes(o.roleId) && o.allowSend === true
    );
    if (!explicit && !perms.manageMessages && !perms.manageChannels && !perms.manageServer) {
      return false;
    }
  }
  const memberOverrides = channel.overrides.filter((o) => member?.roleIds.includes(o.roleId));
  if (memberOverrides.some((o) => o.allowSend === true)) return true;
  if (memberOverrides.some((o) => o.allowSend === false)) return false;
  return perms.sendMessages;
}
function getMemberHighestRole(roles, member) {
  if (!member) return null;
  const assigned = roles.filter((r) => member.roleIds.includes(r.id) && !r.isDefault).sort((a, b) => b.position - a.position);
  return assigned[0] || null;
}
function getMemberHighestPosition(userId, server, roles, member) {
  if (server.ownerId === userId) return Infinity;
  return getMemberHighestRole(roles, member)?.position ?? 0;
}
function hasAllPermissions(actorPerms, requiredPerms) {
  if (actorPerms.administrator) return true;
  if (requiredPerms.administrator) return false;
  return Object.keys(requiredPerms).every(
    (k) => !requiredPerms[k] || Boolean(actorPerms[k])
  );
}
function getForbiddenPermissionGrants(actorPerms, nextPerms, existingPerms) {
  if (actorPerms.administrator) return [];
  const forbidden = [];
  for (const key of Object.keys(nextPerms)) {
    if (actorPerms[key]) continue;
    const nextVal = Boolean(nextPerms[key]);
    if (!existingPerms) {
      if (nextVal) forbidden.push(key);
    } else if (nextVal !== Boolean(existingPerms[key])) {
      forbidden.push(key);
    }
  }
  return forbidden;
}
function canManageRole(actorId, server, roles, actorMember, targetRole) {
  if (server.ownerId === actorId) return true;
  if (!actorMember) return false;
  const actorPerms = computeMemberPermissions(actorId, server, roles, actorMember);
  if (!actorPerms.manageRoles) return false;
  const actorPos = getMemberHighestPosition(actorId, server, roles, actorMember);
  return targetRole.position < actorPos;
}
function canManageMember(actorId, server, roles, actorMember, targetMember) {
  if (server.ownerId === actorId) return true;
  if (targetMember.userId === server.ownerId) return false;
  if (!actorMember) return false;
  const actorPos = getMemberHighestPosition(actorId, server, roles, actorMember);
  const targetPos = getMemberHighestPosition(targetMember.userId, server, roles, targetMember);
  return actorPos > targetPos;
}

// server/store.ts
var DATA_DIR = path.resolve(process.cwd(), "data");
var UPLOADS_DIR = path.resolve(DATA_DIR, "uploads");
var DB_FILE = path.resolve(DATA_DIR, "ember-store.json");
function ensureDirectories(dataDir = DATA_DIR) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.resolve(dataDir, "uploads"), { recursive: true });
}
function defaultUserSettings() {
  return {
    privacy: {
      allowFriendRequests: true,
      allowDMsFromServerMembers: true,
      showOnlineStatus: true,
      showGameActivity: true
    },
    notifications: {
      desktopEnabled: true,
      soundEnabled: true,
      mentionsOnly: false,
      muteAll: false,
      muteDirect: false,
      muteGaming: false,
      muteCommunity: false
    },
    appearance: {
      theme: "dark",
      density: "comfortable",
      fontScale: "md",
      accentPreset: "crimson",
      reducedMotion: false
    },
    favoriteServerIds: [],
    shortcuts: []
  };
}
function emptyDb() {
  return {
    version: 2,
    users: [],
    sessions: [],
    resetTokens: [],
    uploads: [],
    servers: [],
    categories: [],
    channels: [],
    roles: [],
    members: [],
    invites: [],
    messages: [],
    friendships: [],
    conversations: [],
    notifications: [],
    readStates: {},
    parties: [],
    pulse: [],
    reports: []
  };
}
function createId(prefix = "") {
  const raw = crypto.randomBytes(9).toString("base64url");
  return prefix ? `${prefix}_${raw}` : raw;
}
function createInviteCode() {
  return crypto.randomBytes(5).toString("base64url").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
}
function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return { hash: derived, salt };
}
function verifyPassword(password, storedHash, storedSalt) {
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const expected = Buffer.from(storedHash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}
function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function hashResetCode(code, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  return { codeHash: sha256(`${salt}:${code}`), salt };
}
function verifyResetCode(code, record) {
  const candidateHex = record.salt ? sha256(`${record.salt}:${code}`) : sha256(code);
  const candidate = Buffer.from(candidateHex, "hex");
  const expected = Buffer.from(record.codeHash, "hex");
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}
var UPLOAD_FILENAME_RE = /^[a-f0-9-]{36}\.[a-z0-9]+$/i;
function extractUploadFilename(url) {
  if (!url || typeof url !== "string" || !url.startsWith("/api/uploads/")) return null;
  const raw = url.slice("/api/uploads/".length).split("?")[0].split("#")[0];
  return UPLOAD_FILENAME_RE.test(raw) ? raw : null;
}
function isValidSafeUrl(url) {
  if (!url) return true;
  if (url.startsWith("/api/uploads/")) return /^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(url);
  if (url.startsWith("/src/assets/images/")) return /^\/src\/assets\/images\/[a-zA-Z0-9._-]+$/.test(url);
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function normalizeUsername(input) {
  return input.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "");
}
function normalizeChannelName(input) {
  return input.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-_]/g, "").slice(0, 48);
}
var StoreLoadError = class extends Error {
  constructor(message, code, filePath) {
    super(message);
    this.name = "StoreLoadError";
    this.code = code;
    this.filePath = filePath;
  }
};
var REQUIRED_CORE_ARRAYS = [
  "users",
  "sessions",
  "resetTokens",
  "servers",
  "categories",
  "channels",
  "roles",
  "members",
  "invites",
  "messages",
  "friendships",
  "conversations",
  "notifications"
];
var OPTIONAL_ARRAYS = ["uploads", "parties", "pulse", "reports"];
function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function validateDatabaseSchema(parsed) {
  if (!isPlainObject(parsed)) {
    return { valid: false, reason: "Database root must be a JSON object." };
  }
  if (parsed.version !== void 0 && (typeof parsed.version !== "number" || !Number.isFinite(parsed.version))) {
    return { valid: false, reason: 'Field "version" must be a finite number.' };
  }
  if (!("users" in parsed) || !Array.isArray(parsed.users)) {
    return { valid: false, reason: 'Required array field "users" is missing or invalid.' };
  }
  for (const key of REQUIRED_CORE_ARRAYS) {
    if (key in parsed && !Array.isArray(parsed[key])) {
      return { valid: false, reason: `Field "${key}" must be an array.` };
    }
  }
  for (const key of OPTIONAL_ARRAYS) {
    if (key in parsed && parsed[key] !== void 0 && !Array.isArray(parsed[key])) {
      return { valid: false, reason: `Field "${key}" must be an array when present.` };
    }
  }
  if ("readStates" in parsed && parsed.readStates !== void 0 && !isPlainObject(parsed.readStates)) {
    return { valid: false, reason: 'Field "readStates" must be an object when present.' };
  }
  return { valid: true };
}
function normalizeParsedDb(parsed) {
  return {
    ...emptyDb(),
    ...parsed,
    readStates: isPlainObject(parsed.readStates) ? parsed.readStates : {},
    uploads: Array.isArray(parsed.uploads) ? parsed.uploads : [],
    parties: Array.isArray(parsed.parties) ? parsed.parties : [],
    pulse: Array.isArray(parsed.pulse) ? parsed.pulse : [],
    reports: Array.isArray(parsed.reports) ? parsed.reports : []
  };
}
function fsyncDirectoryBestEffort(dirPath) {
  let fd = null;
  try {
    fd = fs.openSync(dirPath, "r");
    fs.fsyncSync(fd);
  } catch {
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
      }
    }
  }
}
function writeFileAtomically(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const uniqueTmp = `${targetPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const expectedBytes = Buffer.byteLength(content, "utf-8");
  let fd = null;
  try {
    fd = fs.openSync(uniqueTmp, "w", 384);
    fs.writeFileSync(fd, content, "utf-8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    const writtenSize = fs.statSync(uniqueTmp).size;
    if (writtenSize !== expectedBytes) {
      throw new Error(`Short write detected (expected ${expectedBytes} bytes, wrote ${writtenSize} bytes).`);
    }
    fs.renameSync(uniqueTmp, targetPath);
    fsyncDirectoryBestEffort(dir);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
      }
    }
    try {
      if (fs.existsSync(uniqueTmp)) fs.unlinkSync(uniqueTmp);
    } catch {
    }
    throw err;
  }
}
function readAndValidateStoreFile(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf-8");
  } catch (err) {
    const code = err?.code || "READ_ERROR";
    throw new StoreLoadError(
      `Failed to read EMBER database file (${code}). Refusing to start with empty data.`,
      code,
      filePath
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new StoreLoadError(
      "EMBER database file contains invalid JSON. Original file has been preserved.",
      "INVALID_JSON",
      filePath
    );
  }
  const check = validateDatabaseSchema(parsed);
  if (!check.valid) {
    throw new StoreLoadError(
      `EMBER database schema validation failed: ${check.reason} Original file has been preserved.`,
      "INVALID_SCHEMA",
      filePath
    );
  }
  return normalizeParsedDb(parsed);
}
function safeErrorCode(err) {
  const code = err?.code;
  if (typeof code === "string" && code) return code;
  if (err instanceof Error && err.name) return err.name;
  return "UNKNOWN_ERROR";
}
var EmberStore = class {
  constructor(dataDir, options = {}) {
    this.saveTimer = null;
    this.pendingChanges = false;
    this.lastSavedAt = null;
    this.lastBackupAtMs = 0;
    this.lastPersistError = null;
    this.consecutivePersistFailures = 0;
    this.onlineUserCounts = /* @__PURE__ */ new Map();
    // Live voice room state (channelId -> Map<userId, VoiceParticipant>)
    this.voiceRooms = /* @__PURE__ */ new Map();
    this.dataDir = path.resolve(dataDir || process.env.EMBER_DATA_DIR || DATA_DIR);
    this.uploadsDir = path.resolve(this.dataDir, "uploads");
    this.backupsDir = path.resolve(this.dataDir, "backups");
    this.dbFile = path.resolve(this.dataDir, "ember-store.json");
    this.backupFile = path.resolve(this.backupsDir, "ember-store.bak.json");
    this.backupIntervalMs = Math.max(0, options.backupIntervalMs ?? 6e4);
    ensureDirectories(this.dataDir);
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.db = this.load();
    this.migrate();
    this.pruneExpired();
  }
  static restoreFromBackup(dataDir) {
    const resolvedDir = path.resolve(dataDir || process.env.EMBER_DATA_DIR || DATA_DIR);
    const dbFile = path.resolve(resolvedDir, "ember-store.json");
    const backupsDir = path.resolve(resolvedDir, "backups");
    const backupFile = path.resolve(backupsDir, "ember-store.bak.json");
    if (!fs.existsSync(backupFile)) {
      throw new StoreLoadError(
        "No backup database file found for recovery.",
        "BACKUP_MISSING",
        backupFile
      );
    }
    const validatedBackup = readAndValidateStoreFile(backupFile);
    let preservedCorruptPath = null;
    if (fs.existsSync(dbFile)) {
      fs.mkdirSync(backupsDir, { recursive: true });
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      preservedCorruptPath = path.resolve(backupsDir, `ember-store.corrupt-${stamp}.json`);
      fs.copyFileSync(dbFile, preservedCorruptPath);
    }
    writeFileAtomically(dbFile, JSON.stringify(validatedBackup));
    return { restoredFrom: backupFile, preservedCorruptPath };
  }
  load() {
    if (!fs.existsSync(this.dbFile)) {
      return emptyDb();
    }
    try {
      const db = readAndValidateStoreFile(this.dbFile);
      this.lastSavedAt = fs.statSync(this.dbFile).mtime.toISOString();
      return db;
    } catch (err) {
      const code = err instanceof StoreLoadError ? err.code : safeErrorCode(err);
      console.error(
        `[EMBER store] Fatal load error (${code}) for "${this.dbFile}". Original file preserved; startup aborted.`
      );
      if (err instanceof StoreLoadError) throw err;
      throw new StoreLoadError(
        `Failed to load EMBER database (${code}). Original file has been preserved.`,
        code,
        this.dbFile
      );
    }
  }
  migrate() {
    const defaults = defaultUserSettings();
    if (!Array.isArray(this.db.uploads)) this.db.uploads = [];
    for (const u of this.db.users) {
      if (u.gameActivity === void 0) u.gameActivity = null;
      u.settings = {
        privacy: { ...defaults.privacy, ...u.settings?.privacy || {} },
        notifications: { ...defaults.notifications, ...u.settings?.notifications || {} },
        appearance: { ...defaults.appearance, ...u.settings?.appearance || {} },
        favoriteServerIds: Array.isArray(u.settings?.favoriteServerIds) ? u.settings.favoriteServerIds : [],
        shortcuts: Array.isArray(u.settings?.shortcuts) ? u.settings.shortcuts : []
      };
    }
    for (const s of this.db.servers) {
      if (typeof s.isPublic !== "boolean") s.isPublic = Boolean(s.isDiscoverable);
      if (!s.category) s.category = "Gaming";
      if (!Array.isArray(s.tags)) s.tags = [];
    }
    for (const c of this.db.channels) {
      if (!c.smartMode) c.smartMode = "none";
      if (!c.kind) c.kind = "text";
    }
    for (const m of this.db.messages) {
      if (typeof m.pinned !== "boolean") m.pinned = false;
      if (m.pinnedAt === void 0) m.pinnedAt = null;
      if (m.pinnedBy === void 0) m.pinnedBy = null;
    }
    for (const r of this.db.roles) {
      const base = r.permissions?.administrator ? ADMIN_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
      r.permissions = { ...base, ...r.permissions };
    }
    for (const n of this.db.notifications) {
      if (!n.category) {
        n.category = n.kind === "dm" || n.kind === "mention" || n.kind === "reply" || n.kind === "friend_request" || n.kind === "friend_accepted" ? "direct" : n.kind === "party_invite" || n.kind === "voice_join" ? "gaming" : "community";
      }
    }
    this.db.version = 2;
  }
  createBackup(label) {
    if (!fs.existsSync(this.dbFile)) return null;
    const existingRaw = fs.readFileSync(this.dbFile, "utf-8");
    const parsed = JSON.parse(existingRaw);
    const check = validateDatabaseSchema(parsed);
    if (!check.valid) {
      throw new StoreLoadError(
        `Refusing to back up invalid database file: ${check.reason}`,
        "INVALID_SCHEMA",
        this.dbFile
      );
    }
    fs.mkdirSync(this.backupsDir, { recursive: true });
    const target = label ? path.resolve(this.backupsDir, `ember-store.${label.replace(/[^a-zA-Z0-9._-]/g, "_")}.bak.json`) : this.backupFile;
    writeFileAtomically(target, existingRaw);
    if (!label) this.lastBackupAtMs = Date.now();
    return target;
  }
  scheduleSave() {
    this.pendingChanges = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 150);
    this.saveTimer.unref?.();
  }
  cancelScheduledSave() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }
  hasPendingChanges() {
    return this.pendingChanges;
  }
  getHealthStatus() {
    return {
      ready: this.consecutivePersistFailures === 0,
      hasPendingChanges: this.pendingChanges,
      lastSavedAt: this.lastSavedAt,
      lastError: this.lastPersistError,
      consecutiveFailures: this.consecutivePersistFailures,
      backupAvailable: fs.existsSync(this.backupFile)
    };
  }
  flushSync(options) {
    this.cancelScheduledSave();
    try {
      const serialized = JSON.stringify(this.db);
      if (typeof serialized !== "string" || serialized.length === 0) {
        throw new Error("Serialized database payload is empty.");
      }
      fs.mkdirSync(this.dataDir, { recursive: true });
      if (fs.existsSync(this.dbFile) && (options?.forceBackup || Date.now() - this.lastBackupAtMs >= this.backupIntervalMs)) {
        try {
          this.createBackup();
        } catch (backupErr) {
          console.error(
            `[EMBER store] Backup rotation failed (${safeErrorCode(backupErr)}); continuing atomic primary write.`
          );
        }
      }
      writeFileAtomically(this.dbFile, serialized);
      this.pendingChanges = false;
      this.lastSavedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.lastPersistError = null;
      this.consecutivePersistFailures = 0;
      return { ok: true };
    } catch (err) {
      const code = safeErrorCode(err);
      this.pendingChanges = true;
      this.consecutivePersistFailures += 1;
      this.lastPersistError = `Persistence failed (${code}).`;
      console.error(
        `[EMBER store] Persistence failed (${code}) while saving "${this.dbFile}" (failure #${this.consecutivePersistFailures}). Existing database file left unchanged.`
      );
      return { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }
  pruneExpired() {
    const now = Date.now();
    this.db.sessions = this.db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
    this.db.resetTokens = this.db.resetTokens.filter(
      (t) => !t.used && new Date(t.expiresAt).getTime() > now
    );
  }
  // Presence
  markSocketConnected(userId) {
    const prev = this.onlineUserCounts.get(userId) || 0;
    this.onlineUserCounts.set(userId, prev + 1);
    return prev === 0;
  }
  markSocketDisconnected(userId) {
    const prev = this.onlineUserCounts.get(userId) || 0;
    if (prev <= 1) {
      this.onlineUserCounts.delete(userId);
      return true;
    }
    this.onlineUserCounts.set(userId, prev - 1);
    return false;
  }
  isUserConnected(userId) {
    return (this.onlineUserCounts.get(userId) || 0) > 0;
  }
  getEffectiveStatus(user) {
    if (!user.settings.privacy.showOnlineStatus) return "offline";
    if (user.status === "offline") return "offline";
    if (!this.isUserConnected(user.id)) return "offline";
    return user.status;
  }
  toPublicUser(user, viewerId) {
    const isSelf = viewerId === user.id;
    const effectiveStatus = isSelf ? user.status : this.getEffectiveStatus(user);
    const showGame = isSelf || user.settings.privacy.showGameActivity;
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      bio: user.bio,
      customStatus: user.customStatus,
      status: user.status,
      effectiveStatus,
      gameActivity: showGame ? user.gameActivity : null,
      createdAt: user.createdAt
    };
  }
  toAuthUser(user) {
    return {
      ...this.toPublicUser(user, user.id),
      email: user.email,
      settings: user.settings,
      blockedUserIds: [...user.blockedUserIds]
    };
  }
  getUserById(id) {
    return this.db.users.find((u) => u.id === id);
  }
  getUserByEmail(email) {
    const normalized = email.trim().toLowerCase();
    return this.db.users.find((u) => u.email === normalized);
  }
  getUserByUsername(username) {
    const normalized = normalizeUsername(username);
    return this.db.users.find((u) => u.username === normalized);
  }
  // Sessions
  createSession(userId) {
    const rawToken = crypto.randomBytes(32).toString("hex");
    const now = /* @__PURE__ */ new Date();
    const expires = new Date(now.getTime() + 1e3 * 60 * 60 * 24 * 30);
    this.db.sessions.push({
      tokenHash: sha256(rawToken),
      userId,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString()
    });
    this.scheduleSave();
    return rawToken;
  }
  resolveSession(rawToken) {
    if (!rawToken || typeof rawToken !== "string") return null;
    const hash = sha256(rawToken);
    const session = this.db.sessions.find((s) => s.tokenHash === hash);
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== hash);
      this.scheduleSave();
      return null;
    }
    return this.getUserById(session.userId) || null;
  }
  isSessionHashValid(tokenHash) {
    if (!tokenHash || typeof tokenHash !== "string") return false;
    const session = this.db.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return false;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== tokenHash);
      this.scheduleSave();
      return false;
    }
    return Boolean(this.getUserById(session.userId));
  }
  revokeSession(rawToken) {
    const hash = sha256(rawToken);
    this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== hash);
    this.scheduleSave();
  }
  revokeAllUserSessions(userId, exceptToken) {
    const keepHash = exceptToken ? sha256(exceptToken) : null;
    this.db.sessions = this.db.sessions.filter(
      (s) => s.userId !== userId || keepHash !== null && s.tokenHash === keepHash
    );
    this.scheduleSave();
  }
  // Voice rooms (live ephemeral state)
  joinVoiceRoom(user, channelId, serverId) {
    this.leaveAllVoiceRooms(user.id);
    let room = this.voiceRooms.get(channelId);
    if (!room) {
      room = /* @__PURE__ */ new Map();
      this.voiceRooms.set(channelId, room);
    }
    const participant = {
      userId: user.id,
      channelId,
      serverId,
      muted: false,
      deafened: false,
      sharingScreen: false,
      speaking: false,
      joinedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    room.set(user.id, participant);
    return { ...participant, user: this.toPublicUser(user) };
  }
  leaveVoiceRoom(userId, channelId) {
    const room = this.voiceRooms.get(channelId);
    if (!room) return false;
    const removed = room.delete(userId);
    if (room.size === 0) this.voiceRooms.delete(channelId);
    return removed;
  }
  leaveAllVoiceRooms(userId) {
    const left = [];
    for (const [channelId, room] of this.voiceRooms.entries()) {
      if (room.delete(userId)) {
        left.push(channelId);
        if (room.size === 0) this.voiceRooms.delete(channelId);
      }
    }
    return left;
  }
  updateVoiceParticipant(userId, channelId, patch) {
    const room = this.voiceRooms.get(channelId);
    if (!room) return null;
    const p = room.get(userId);
    if (!p) return null;
    if (typeof patch.muted === "boolean") p.muted = patch.muted;
    if (typeof patch.deafened === "boolean") p.deafened = patch.deafened;
    if (typeof patch.sharingScreen === "boolean") p.sharingScreen = patch.sharingScreen;
    if (typeof patch.speaking === "boolean") p.speaking = patch.speaking;
    const u = this.getUserById(userId);
    return { ...p, user: u ? this.toPublicUser(u) : void 0 };
  }
  getVoiceParticipants(channelId, viewerId) {
    const room = this.voiceRooms.get(channelId);
    if (!room) return [];
    const list = [];
    for (const p of room.values()) {
      const u = this.getUserById(p.userId);
      list.push({ ...p, user: u ? this.toPublicUser(u, viewerId) : void 0 });
    }
    return list;
  }
  getVoiceStatesForUser(userId) {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === userId).map((m) => m.serverId)
    );
    const out = {};
    for (const [channelId, room] of this.voiceRooms.entries()) {
      const ch = this.db.channels.find((c) => c.id === channelId);
      if (!ch || !myServerIds.has(ch.serverId)) continue;
      if (room.size > 0) {
        out[channelId] = this.getVoiceParticipants(channelId, userId);
      }
    }
    return out;
  }
  // Servers & RBAC helpers
  getServerMember(serverId, userId) {
    return this.db.members.find((m) => m.serverId === serverId && m.userId === userId);
  }
  getServerRoles(serverId) {
    return this.db.roles.filter((r) => r.serverId === serverId).sort((a, b) => a.position - b.position);
  }
  getServerPermissions(serverId, userId) {
    const server = this.db.servers.find((s) => s.id === serverId);
    if (!server) return null;
    const roles = this.getServerRoles(serverId);
    const member = this.getServerMember(serverId, userId);
    return {
      server,
      roles,
      member,
      perms: computeMemberPermissions(userId, server, roles, member)
    };
  }
  createServerWithDefaults(ownerId, options) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const serverId = createId("srv");
    const server = {
      id: serverId,
      name: options.name.trim().slice(0, 64),
      description: options.description.trim().slice(0, 280),
      iconUrl: isValidSafeUrl(options.iconUrl) ? options.iconUrl || null : null,
      bannerUrl: null,
      ownerId,
      isPublic: Boolean(options.isPublic),
      isDiscoverable: Boolean(options.isPublic),
      category: options.category.trim().slice(0, 32) || "Gaming",
      tags: options.tags.slice(0, 5).map((t) => t.trim().toLowerCase().slice(0, 20)).filter(Boolean),
      createdAt: now
    };
    const everyoneRole = {
      id: createId("role"),
      serverId,
      name: "Member",
      color: "#a1a1aa",
      position: 0,
      isDefault: true,
      permissions: { ...DEFAULT_MEMBER_PERMISSIONS }
    };
    const modRole = {
      id: createId("role"),
      serverId,
      name: "Moderator",
      color: "#f87171",
      position: 10,
      isDefault: false,
      permissions: {
        ...DEFAULT_MEMBER_PERMISSIONS,
        manageChannels: true,
        manageMessages: true,
        kickMembers: true,
        pinMessages: true,
        manageModeration: true
      }
    };
    const adminRole = {
      id: createId("role"),
      serverId,
      name: "Admin",
      color: "#dc2626",
      position: 20,
      isDefault: false,
      permissions: { ...ADMIN_PERMISSIONS }
    };
    this.db.servers.push(server);
    this.db.roles.push(everyoneRole, modRole, adminRole);
    const ownerMember = {
      userId: ownerId,
      serverId,
      roleIds: [adminRole.id],
      nickname: null,
      joinedAt: now
    };
    this.db.members.push(ownerMember);
    const categories = [];
    const channels = [];
    if (options.template === "gaming") {
      const catInfo = { id: createId("cat"), serverId, name: "Headquarters", position: 0 };
      const catText = { id: createId("cat"), serverId, name: "Squad Chat", position: 1 };
      const catVoice = { id: createId("cat"), serverId, name: "Voice Rooms", position: 2 };
      categories.push(catInfo, catText, catVoice);
      channels.push(
        {
          id: createId("ch"),
          serverId,
          categoryId: catInfo.id,
          name: "announcements",
          topic: "Match schedules, patch notes, and server updates.",
          kind: "announcement",
          smartMode: "event",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catText.id,
          name: "general",
          topic: "Hang out, drop clips, and talk games.",
          kind: "text",
          smartMode: "discussion",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catText.id,
          name: "looking-for-group",
          topic: "Find teammates and spin up Smart Rooms for your sessions.",
          kind: "text",
          smartMode: "lfg",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catVoice.id,
          name: "Main Lobby",
          topic: "Open low-latency voice room for everyone.",
          kind: "voice",
          smartMode: "none",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catVoice.id,
          name: "Squad Alpha",
          topic: "Competitive comms & screen share.",
          kind: "voice",
          smartMode: "gaming",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now
        }
      );
    } else if (options.template === "community") {
      const catInfo = { id: createId("cat"), serverId, name: "Information", position: 0 };
      const catChat = { id: createId("cat"), serverId, name: "Discussions", position: 1 };
      const catVoice = { id: createId("cat"), serverId, name: "Voice", position: 2 };
      categories.push(catInfo, catChat, catVoice);
      channels.push(
        {
          id: createId("ch"),
          serverId,
          categoryId: catInfo.id,
          name: "announcements",
          topic: "Important updates and community notes.",
          kind: "announcement",
          smartMode: "event",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catChat.id,
          name: "general",
          topic: "Open conversation for everyone in the community.",
          kind: "text",
          smartMode: "none",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catChat.id,
          name: "staff",
          topic: "Private coordination room for moderators and admins.",
          kind: "text",
          smartMode: "none",
          isPrivate: true,
          allowedRoleIds: [adminRole.id, modRole.id],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now
        },
        {
          id: createId("ch"),
          serverId,
          categoryId: catVoice.id,
          name: "Lounge",
          topic: "Drop in for voice chat or screen sharing.",
          kind: "voice",
          smartMode: "none",
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now
        }
      );
    } else {
      const catGeneral = { id: createId("cat"), serverId, name: "Channels", position: 0 };
      categories.push(catGeneral);
      channels.push({
        id: createId("ch"),
        serverId,
        categoryId: catGeneral.id,
        name: "general",
        topic: "Welcome to your new space.",
        kind: "text",
        smartMode: "none",
        isPrivate: false,
        allowedRoleIds: [],
        overrides: [],
        position: 0,
        lastMessageAt: null,
        createdAt: now
      });
    }
    this.db.categories.push(...categories);
    this.db.channels.push(...channels);
    const invite = {
      code: createInviteCode(),
      serverId,
      createdBy: ownerId,
      expiresAt: null,
      maxUses: null,
      uses: 0,
      createdAt: now
    };
    this.db.invites.push(invite);
    this.scheduleSave();
    return this.buildServerSnapshot(serverId, ownerId);
  }
  getUnreadCount(userId, scopeType, scopeId) {
    const readAt = this.db.readStates[userId]?.[scopeId];
    const readMs = readAt ? new Date(readAt).getTime() : 0;
    let count = 0;
    for (const msg of this.db.messages) {
      if (msg.scopeType !== scopeType || msg.scopeId !== scopeId) continue;
      if (msg.deleted || msg.authorId === userId) continue;
      if (new Date(msg.createdAt).getTime() > readMs) count++;
    }
    return count;
  }
  markScopeRead(userId, scopeId) {
    const iso = (/* @__PURE__ */ new Date()).toISOString();
    if (!this.db.readStates[userId]) this.db.readStates[userId] = {};
    this.db.readStates[userId][scopeId] = iso;
    this.scheduleSave();
    return iso;
  }
  buildServerSnapshot(serverId, viewerId) {
    const server = this.db.servers.find((s) => s.id === serverId);
    if (!server) return null;
    const member = this.getServerMember(serverId, viewerId);
    if (!member) return null;
    const roles = this.getServerRoles(serverId);
    const perms = computeMemberPermissions(viewerId, server, roles, member);
    const categories = this.db.categories.filter((c) => c.serverId === serverId).sort((a, b) => a.position - b.position);
    const channels = this.db.channels.filter((c) => c.serverId === serverId && canViewChannel(viewerId, server, c, roles, member)).sort((a, b) => a.position - b.position).map((c) => ({
      ...c,
      unreadCount: c.kind === "voice" ? 0 : this.getUnreadCount(viewerId, "channel", c.id)
    }));
    const members = this.db.members.filter((m) => m.serverId === serverId).map((m) => {
      const u = this.getUserById(m.userId);
      return {
        ...m,
        user: u ? this.toPublicUser(u, viewerId) : void 0
      };
    }).filter((m) => Boolean(m.user));
    const onlineCount = members.filter((m) => m.user?.effectiveStatus !== "offline").length;
    const voiceCount = channels.filter((c) => c.kind === "voice").reduce((acc, c) => acc + (this.voiceRooms.get(c.id)?.size || 0), 0);
    const invites = perms.manageServer || perms.createInvites || perms.administrator ? this.db.invites.filter((i) => i.serverId === serverId) : [];
    const reports = perms.manageModeration || perms.administrator ? this.db.reports.filter((r) => r.serverId === serverId).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((r) => ({
      ...r,
      reporter: this.getUserById(r.reporterId) ? this.toPublicUser(this.getUserById(r.reporterId), viewerId) : void 0,
      targetUser: this.getUserById(r.targetUserId) ? this.toPublicUser(this.getUserById(r.targetUserId), viewerId) : void 0
    })) : void 0;
    const totalUnread = channels.reduce((sum, ch) => sum + (ch.unreadCount || 0), 0);
    return {
      server: {
        ...server,
        memberCount: members.length,
        onlineCount,
        voiceCount,
        unreadCount: totalUnread
      },
      categories,
      channels,
      roles,
      members,
      invites,
      reports
    };
  }
  getPublicServers(search, category) {
    const q = (search || "").trim().toLowerCase();
    const cat = (category || "").trim().toLowerCase();
    return this.db.servers.filter((s) => s.isPublic).filter((s) => !cat || cat === "all" || s.category.toLowerCase() === cat).filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.tags.some((t) => t.includes(q))
    ).map((s) => {
      const mems = this.db.members.filter((m) => m.serverId === s.id);
      const onlineCount = mems.filter((m) => {
        const u = this.getUserById(m.userId);
        return u && this.getEffectiveStatus(u) !== "offline";
      }).length;
      const chIds = this.db.channels.filter((c) => c.serverId === s.id && c.kind === "voice").map((c) => c.id);
      const voiceCount = chIds.reduce((sum, id) => sum + (this.voiceRooms.get(id)?.size || 0), 0);
      return { ...s, memberCount: mems.length, onlineCount, voiceCount };
    }).sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));
  }
  enrichMessage(msg, viewerId) {
    const author = this.getUserById(msg.authorId);
    return {
      ...msg,
      author: author ? this.toPublicUser(author, viewerId) : void 0
    };
  }
  enrichParty(party, viewerId) {
    const host = this.getUserById(party.hostId);
    const members = party.memberIds.map((id) => this.getUserById(id)).filter((u) => Boolean(u)).map((u) => this.toPublicUser(u, viewerId));
    return {
      ...party,
      host: host ? this.toPublicUser(host, viewerId) : void 0,
      members
    };
  }
  getVisibleParties(viewerId) {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === viewerId).map((m) => m.serverId)
    );
    const friendIds = new Set(
      this.db.friendships.filter((f) => f.status === "accepted" && (f.requesterId === viewerId || f.recipientId === viewerId)).map((f) => f.requesterId === viewerId ? f.recipientId : f.requesterId)
    );
    return this.db.parties.filter((p) => p.status !== "closed").filter(
      (p) => p.hostId === viewerId || p.memberIds.includes(viewerId) || friendIds.has(p.hostId) || p.serverId !== null && myServerIds.has(p.serverId) || p.serverId !== null && Boolean(this.db.servers.find((s) => s.id === p.serverId)?.isPublic)
    ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 40).map((p) => this.enrichParty(p, viewerId));
  }
  addPulse(item) {
    const entry = {
      ...item,
      id: createId("pls"),
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.db.pulse.push(entry);
    if (this.db.pulse.length > 300) {
      this.db.pulse = this.db.pulse.slice(-200);
    }
    this.scheduleSave();
    const u = entry.userId ? this.getUserById(entry.userId) : void 0;
    return { ...entry, user: u ? this.toPublicUser(u) : void 0 };
  }
  getVisiblePulse(viewerId) {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === viewerId).map((m) => m.serverId)
    );
    const audience = this.getAudienceForUser(viewerId);
    return this.db.pulse.filter(
      (p) => p.userId && audience.has(p.userId) || p.serverId && myServerIds.has(p.serverId) || p.serverId && Boolean(this.db.servers.find((s) => s.id === p.serverId)?.isPublic)
    ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 50).map((p) => {
      const u = p.userId ? this.getUserById(p.userId) : void 0;
      return { ...p, user: u ? this.toPublicUser(u, viewerId) : void 0 };
    });
  }
  buildConversation(conv, viewerId) {
    const participants = conv.participantIds.map((id) => this.getUserById(id)).filter((u) => Boolean(u)).map((u) => this.toPublicUser(u, viewerId));
    return {
      ...conv,
      participants,
      unreadCount: this.getUnreadCount(viewerId, "dm", conv.id)
    };
  }
  buildFriendship(f, viewerId) {
    const otherId = f.requesterId === viewerId ? f.recipientId : f.requesterId;
    const other = this.getUserById(otherId);
    return {
      ...f,
      otherUser: other ? this.toPublicUser(other, viewerId) : void 0
    };
  }
  getBootstrapPayload(user) {
    const myServerIds = this.db.members.filter((m) => m.userId === user.id).map((m) => m.serverId);
    const serverDetails = {};
    const servers = [];
    const unreadMap = {};
    for (const sid of myServerIds) {
      const snap = this.buildServerSnapshot(sid, user.id);
      if (!snap) continue;
      serverDetails[sid] = snap;
      servers.push(snap.server);
      for (const ch of snap.channels) {
        unreadMap[ch.id] = ch.unreadCount || 0;
      }
    }
    const conversations = this.db.conversations.filter((c) => c.participantIds.includes(user.id)).sort((a, b) => {
      const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
      const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
      return tb - ta;
    }).map((c) => {
      const enriched = this.buildConversation(c, user.id);
      unreadMap[c.id] = enriched.unreadCount || 0;
      return enriched;
    });
    const friendships = this.db.friendships.filter((f) => f.requesterId === user.id || f.recipientId === user.id).map((f) => this.buildFriendship(f, user.id));
    const notifications = this.db.notifications.filter((n) => n.userId === user.id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 80);
    return {
      user: this.toAuthUser(user),
      servers,
      serverDetails,
      conversations,
      friendships,
      notifications,
      unreadMap,
      readStates: { ...this.db.readStates[user.id] || {} },
      voiceStates: this.getVoiceStatesForUser(user.id),
      parties: this.getVisibleParties(user.id),
      pulse: this.getVisiblePulse(user.id)
    };
  }
  getAudienceForUser(userId) {
    const audience = /* @__PURE__ */ new Set([userId]);
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === userId).map((m) => m.serverId)
    );
    for (const m of this.db.members) {
      if (myServerIds.has(m.serverId)) audience.add(m.userId);
    }
    for (const f of this.db.friendships) {
      if (f.requesterId === userId) audience.add(f.recipientId);
      if (f.recipientId === userId) audience.add(f.requesterId);
    }
    for (const c of this.db.conversations) {
      if (c.participantIds.includes(userId)) {
        for (const pid of c.participantIds) audience.add(pid);
      }
    }
    return audience;
  }
  getServerMemberIds(serverId) {
    return this.db.members.filter((m) => m.serverId === serverId).map((m) => m.userId);
  }
  getChannelViewerIds(channelId) {
    const channel = this.db.channels.find((c) => c.id === channelId);
    if (!channel) return [];
    const server = this.db.servers.find((s) => s.id === channel.serverId);
    if (!server) return [];
    const roles = this.getServerRoles(server.id);
    return this.db.members.filter((m) => m.serverId === server.id && canViewChannel(m.userId, server, channel, roles, m)).map((m) => m.userId);
  }
  checkMessageSendPermission(userId, scopeType, scopeId) {
    if (scopeType === "channel") {
      const channel = this.db.channels.find((c) => c.id === scopeId);
      if (!channel) return { allowed: false, status: 404, error: "Channel not found.", recipients: [] };
      const ctx = this.getServerPermissions(channel.serverId, userId);
      if (!ctx || !ctx.member) return { allowed: false, status: 403, error: "Not a member of this server.", recipients: [] };
      if (!canViewChannel(userId, ctx.server, channel, ctx.roles, ctx.member)) {
        return { allowed: false, status: 403, error: "You do not have access to this channel.", recipients: [] };
      }
      if (channel.kind === "voice") return { allowed: false, status: 400, error: "Voice channels do not accept text posts.", recipients: [] };
      if (!canSendInChannel(userId, ctx.server, channel, ctx.roles, ctx.member)) {
        if (channel.kind === "announcement") {
          return { allowed: false, status: 403, error: "Only moderators and admins can post in announcement channels.", recipients: [] };
        }
        return { allowed: false, status: 403, error: "You do not have permission to send messages here.", recipients: [] };
      }
      return { allowed: true, status: 200, recipients: this.getChannelViewerIds(channel.id) };
    }
    const conv = this.db.conversations.find((c) => c.id === scopeId);
    if (!conv) return { allowed: false, status: 404, error: "Conversation not found.", recipients: [] };
    if (!conv.participantIds.includes(userId)) {
      return { allowed: false, status: 403, error: "Not a participant in this conversation.", recipients: [] };
    }
    if (!conv.isGroup) {
      const otherId = conv.participantIds.find((id) => id !== userId);
      if (otherId) {
        const sender = this.getUserById(userId);
        const other = this.getUserById(otherId);
        if (sender?.blockedUserIds.includes(otherId)) {
          return { allowed: false, status: 403, error: "You have blocked this user.", recipients: [] };
        }
        if (other?.blockedUserIds.includes(userId)) {
          return { allowed: false, status: 403, error: "You cannot send messages to this user.", recipients: [] };
        }
      }
    }
    return { allowed: true, status: 200, recipients: conv.participantIds };
  }
  addNotification(item) {
    const recipient = this.getUserById(item.userId);
    const category = item.category || (item.kind === "dm" || item.kind === "mention" || item.kind === "reply" || item.kind === "friend_request" || item.kind === "friend_accepted" ? "direct" : item.kind === "party_invite" || item.kind === "voice_join" ? "gaming" : "community");
    if (recipient) {
      const ns = recipient.settings.notifications;
      if (ns.muteAll) return null;
      if (category === "direct" && ns.muteDirect) return null;
      if (category === "gaming" && ns.muteGaming) return null;
      if (category === "community" && ns.muteCommunity) return null;
    }
    const notification = {
      ...item,
      category,
      id: createId("ntf"),
      read: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.db.notifications.push(notification);
    if (this.db.notifications.length > 2e3) {
      this.db.notifications = this.db.notifications.slice(-1500);
    }
    this.scheduleSave();
    return notification;
  }
  isBlockedEitherWay(a, b) {
    const ua = this.getUserById(a);
    const ub = this.getUserById(b);
    return Boolean(ua?.blockedUserIds.includes(b) || ub?.blockedUserIds.includes(a));
  }
  recordUpload(entry) {
    this.db.uploads.push(entry);
    this.scheduleSave();
  }
  canUserAccessScope(userId, scopeType, scopeId) {
    if (scopeType === "channel") {
      const ch = this.db.channels.find((c) => c.id === scopeId);
      if (!ch) return false;
      const ctx = this.getServerPermissions(ch.serverId, userId);
      if (!ctx || !ctx.member) return false;
      return canViewChannel(userId, ctx.server, ch, ctx.roles, ctx.member);
    }
    const conv = this.db.conversations.find((c) => c.id === scopeId);
    return Boolean(conv && conv.participantIds.includes(userId));
  }
  canUserAccessUpload(userId, filename) {
    if (!UPLOAD_FILENAME_RE.test(filename)) return false;
    const meta = this.db.uploads.find((u) => u.filename === filename);
    if (meta && meta.uploaderId === userId) return true;
    for (const msg of this.db.messages) {
      if (msg.deleted) continue;
      if (msg.attachments.some((a) => extractUploadFilename(a.url) === filename)) {
        if (this.canUserAccessScope(userId, msg.scopeType, msg.scopeId)) return true;
      }
    }
    if (this.db.users.some(
      (u) => extractUploadFilename(u.avatarUrl) === filename
    )) {
      return true;
    }
    for (const srv of this.db.servers) {
      if (extractUploadFilename(srv.iconUrl) === filename || extractUploadFilename(srv.bannerUrl) === filename) {
        if (srv.isPublic || this.getServerMember(srv.id, userId)) return true;
      }
    }
    for (const conv of this.db.conversations) {
      if (extractUploadFilename(conv.iconUrl) === filename && conv.participantIds.includes(userId)) {
        return true;
      }
    }
    return false;
  }
  sharesServer(a, b) {
    const aServers = new Set(this.db.members.filter((m) => m.userId === a).map((m) => m.serverId));
    return this.db.members.some((m) => m.userId === b && aServers.has(m.serverId));
  }
};

// server/rateLimit.ts
var FixedWindowRateLimiter = class {
  constructor(options) {
    this.buckets = /* @__PURE__ */ new Map();
    this.max = Math.max(1, Math.floor(options.max));
    this.windowMs = Math.max(100, Math.floor(options.windowMs));
    this.maxKeys = Math.max(100, Math.floor(options.maxKeys ?? 1e4));
    const sweepIntervalMs = Math.min(Math.max(this.windowMs, 1e4), 6e4);
    this.sweepTimer = setInterval(() => this.sweepExpired(), sweepIntervalMs);
    this.sweepTimer.unref?.();
  }
  check(key, now = Date.now()) {
    const existing = this.buckets.get(key);
    let bucket;
    if (!existing || existing.resetAt <= now) {
      if (!existing && this.buckets.size >= this.maxKeys) {
        this.sweepExpired(now);
        if (this.buckets.size >= this.maxKeys) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== void 0) this.buckets.delete(oldestKey);
        }
      }
      bucket = { count: 1, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }
    const allowed = bucket.count <= this.max;
    const remaining = Math.max(0, this.max - bucket.count);
    const retryAfterSec = allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1e3));
    return {
      allowed,
      limit: this.max,
      remaining,
      resetAt: bucket.resetAt,
      retryAfterSec
    };
  }
  delete(key) {
    this.buckets.delete(key);
  }
  sweepExpired(now = Date.now()) {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
  dispose() {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
};
function setRateLimitHeaders(res, result) {
  res.setHeader("RateLimit-Limit", String(result.limit));
  res.setHeader("RateLimit-Remaining", String(result.remaining));
  res.setHeader("RateLimit-Reset", String(Math.ceil(result.resetAt / 1e3)));
  if (!result.allowed) {
    res.setHeader("Retry-After", String(result.retryAfterSec));
  }
}
var RateLimiterRegistry = class {
  constructor() {
    this.limiters = [];
  }
  create(options) {
    const limiter = new FixedWindowRateLimiter(options);
    this.limiters.push(limiter);
    return limiter;
  }
  disposeAll() {
    for (const limiter of this.limiters) {
      limiter.dispose();
    }
    this.limiters.length = 0;
  }
};

// server/mailer.ts
var SEND_TIMEOUT_MS = 5e3;
function createEnvPasswordResetSender() {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || "";
  const emailFrom = process.env.EMAIL_FROM?.trim() || "";
  if (!resendApiKey || !emailFrom) {
    return null;
  }
  return async ({ to, code, expiresInMinutes }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: emailFrom,
          to: [to],
          subject: "Your EMBER password recovery code",
          text: [
            "You requested a password reset for your EMBER account.",
            "",
            `Recovery code: ${code}`,
            `This code expires in ${expiresInMinutes} minutes and can only be used once.`,
            "",
            "If you did not request this, you can safely ignore this email."
          ].join("\n")
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`Email provider rejected delivery (${response.status}).`);
      }
    } finally {
      clearTimeout(timer);
    }
  };
}

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var COOKIE_NAME = "ember_session";
var MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
var ALLOWED_UPLOAD_TYPES = /* @__PURE__ */ new Map([
  ["image/png", { ext: ".png", isImage: true, isAudio: false }],
  ["image/jpeg", { ext: ".jpg", isImage: true, isAudio: false }],
  ["image/webp", { ext: ".webp", isImage: true, isAudio: false }],
  ["image/gif", { ext: ".gif", isImage: true, isAudio: false }],
  ["audio/webm", { ext: ".webm", isImage: false, isAudio: true }],
  ["audio/ogg", { ext: ".ogg", isImage: false, isAudio: true }],
  ["audio/mp4", { ext: ".m4a", isImage: false, isAudio: true }],
  ["audio/mpeg", { ext: ".mp3", isImage: false, isAudio: true }],
  ["audio/wav", { ext: ".wav", isImage: false, isAudio: true }],
  ["application/pdf", { ext: ".pdf", isImage: false, isAudio: false }],
  ["text/plain", { ext: ".txt", isImage: false, isAudio: false }],
  ["text/markdown", { ext: ".md", isImage: false, isAudio: false }],
  ["text/csv", { ext: ".csv", isImage: false, isAudio: false }],
  ["application/json", { ext: ".json", isImage: false, isAudio: false }]
]);
var EXT_TO_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};
var MAX_RESET_ATTEMPTS = 5;
var RESET_EXPIRY_MINUTES = 15;
var WS_MAX_PAYLOAD_BYTES = 64 * 1024;
var WS_MAX_SIGNAL_BYTES = 32 * 1024;
var WS_MAX_AUTH_ATTEMPTS = 3;
var WS_DEFAULT_HEARTBEAT_MS = 3e4;
var WS_DEFAULT_REVOKE_GRACE_MS = 500;
var WS_DEFAULT_SHUTDOWN_GRACE_MS = 500;
function normalizeHttpOrigin(raw) {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
function createEmberServer(options = {}) {
  const store = options.store ?? new EmberStore();
  const passwordResetSender = options.sendPasswordResetEmail === void 0 ? createEnvPasswordResetSender() : options.sendPasswordResetEmail;
  const heartbeatIntervalMs = options.wsHeartbeatIntervalMs ?? WS_DEFAULT_HEARTBEAT_MS;
  const revokeTerminateGraceMs = options.wsRevokeTerminateGraceMs ?? WS_DEFAULT_REVOKE_GRACE_MS;
  const shutdownGraceMs = options.wsShutdownGraceMs ?? WS_DEFAULT_SHUTDOWN_GRACE_MS;
  let shuttingDown = false;
  let closePromise = null;
  let lastFlushOk = true;
  const explicitAllowedWsOrigins = /* @__PURE__ */ new Set();
  const addAllowedOrigin = (raw) => {
    if (!raw) return;
    const normalized = normalizeHttpOrigin(raw);
    if (normalized) explicitAllowedWsOrigins.add(normalized);
  };
  addAllowedOrigin(process.env.APP_URL);
  if (process.env.ALLOWED_WS_ORIGINS) {
    for (const part of process.env.ALLOWED_WS_ORIGINS.split(",")) {
      addAllowedOrigin(part);
    }
  }
  if (options.allowedWsOrigins) {
    for (const origin of options.allowedWsOrigins) {
      addAllowedOrigin(origin);
    }
  }
  const socketsByUser = /* @__PURE__ */ new Map();
  const socketsBySessionHash = /* @__PURE__ */ new Map();
  const socketMeta = /* @__PURE__ */ new WeakMap();
  const aliveSockets = /* @__PURE__ */ new WeakMap();
  const revokedSockets = /* @__PURE__ */ new WeakSet();
  const revokeTimers = /* @__PURE__ */ new Set();
  const limiters = new RateLimiterRegistry();
  const clientIp = (req) => req.ip || req.socket.remoteAddress || "unknown";
  const emailHashKey = (raw) => {
    const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return normalized ? sha256(normalized).slice(0, 16) : "empty";
  };
  const makeRateLimitMiddleware = (limiter, keyFn, message = "Too many requests. Please try again later.") => (req, res, next) => {
    const result = limiter.check(keyFn(req));
    setRateLimitHeaders(res, result);
    if (!result.allowed) {
      res.status(429).json({ error: message });
      return;
    }
    next();
  };
  const apiGlobalLimiter = limiters.create({ max: 300, windowMs: 6e4 });
  const uploadReadLimiter = limiters.create({ max: 240, windowMs: 6e4 });
  const registerIpLimiter = limiters.create({ max: 15, windowMs: 15 * 6e4 });
  const loginIpLimiter = limiters.create({ max: 20, windowMs: 15 * 6e4 });
  const loginAccountLimiter = limiters.create({ max: 10, windowMs: 15 * 6e4 });
  const forgotIpLimiter = limiters.create({ max: 10, windowMs: 15 * 6e4 });
  const forgotAccountLimiter = limiters.create({ max: 3, windowMs: 15 * 6e4 });
  const resetIpLimiter = limiters.create({ max: 15, windowMs: 15 * 6e4 });
  const resetAccountLimiter = limiters.create({ max: 5, windowMs: 15 * 6e4 });
  const changePasswordLimiter = limiters.create({ max: 10, windowMs: 15 * 6e4 });
  const uploadWriteUserLimiter = limiters.create({ max: 20, windowMs: 6e4 });
  const uploadWriteIpLimiter = limiters.create({ max: 40, windowMs: 6e4 });
  const messageSendLimiter = limiters.create({ max: 45, windowMs: 6e4 });
  const friendRequestLimiter = limiters.create({ max: 15, windowMs: 6e4 });
  const reportCreateLimiter = limiters.create({ max: 10, windowMs: 15 * 6e4 });
  const serverCreateLimiter = limiters.create({ max: 10, windowMs: 15 * 6e4 });
  const inviteCreateLimiter = limiters.create({ max: 15, windowMs: 6e4 });
  const inviteJoinLimiter = limiters.create({ max: 15, windowMs: 6e4 });
  const serverJoinLimiter = limiters.create({ max: 20, windowMs: 6e4 });
  const conversationCreateLimiter = limiters.create({ max: 20, windowMs: 6e4 });
  const userSearchLimiter = limiters.create({ max: 30, windowMs: 6e4 });
  const wsSocketFrameLimiter = limiters.create({ max: 150, windowMs: 1e4 });
  const wsSocketHardCapLimiter = limiters.create({ max: 500, windowMs: 1e4 });
  const wsTypingLimiter = limiters.create({ max: 30, windowMs: 1e4 });
  const wsVoiceJoinLimiter = limiters.create({ max: 5, windowMs: 1e4 });
  const wsVoiceLeaveLimiter = limiters.create({ max: 10, windowMs: 1e4 });
  const wsVoiceStateLimiter = limiters.create({ max: 30, windowMs: 1e4 });
  const wsVoiceSignalLimiter = limiters.create({ max: 120, windowMs: 1e4 });
  const wsPingLimiter = limiters.create({ max: 15, windowMs: 1e4 });
  const wsErrorNoticeLimiter = limiters.create({ max: 1, windowMs: 5e3 });
  const wsTypingActiveCooldown = /* @__PURE__ */ new Map();
  const registerLimit = makeRateLimitMiddleware(registerIpLimiter, (req) => `reg:${clientIp(req)}`);
  const loginIpLimit = makeRateLimitMiddleware(loginIpLimiter, (req) => `login_ip:${clientIp(req)}`);
  const loginAccountLimit = makeRateLimitMiddleware(
    loginAccountLimiter,
    (req) => `login_acct:${emailHashKey(req.body?.email)}`
  );
  const forgotIpLimit = makeRateLimitMiddleware(forgotIpLimiter, (req) => `forgot_ip:${clientIp(req)}`);
  const forgotAccountLimit = makeRateLimitMiddleware(
    forgotAccountLimiter,
    (req) => `forgot_acct:${emailHashKey(req.body?.email)}`
  );
  const resetIpLimit = makeRateLimitMiddleware(resetIpLimiter, (req) => `reset_ip:${clientIp(req)}`);
  const resetAccountLimit = makeRateLimitMiddleware(
    resetAccountLimiter,
    (req) => `reset_acct:${emailHashKey(req.body?.email)}`
  );
  const changePasswordLimit = makeRateLimitMiddleware(
    changePasswordLimiter,
    (req) => `chpwd:${req.user?.id || clientIp(req)}`
  );
  const uploadReadLimit = makeRateLimitMiddleware(
    uploadReadLimiter,
    (req) => `upget:${req.user?.id || clientIp(req)}`
  );
  const uploadWriteUserLimit = makeRateLimitMiddleware(
    uploadWriteUserLimiter,
    (req) => `uppost_u:${req.user?.id || clientIp(req)}`
  );
  const uploadWriteIpLimit = makeRateLimitMiddleware(
    uploadWriteIpLimiter,
    (req) => `uppost_ip:${clientIp(req)}`
  );
  const messageSendLimit = makeRateLimitMiddleware(
    messageSendLimiter,
    (req) => `msg:${req.user?.id || clientIp(req)}`
  );
  const friendRequestLimit = makeRateLimitMiddleware(
    friendRequestLimiter,
    (req) => `fr:${req.user?.id || clientIp(req)}`
  );
  const reportCreateLimit = makeRateLimitMiddleware(
    reportCreateLimiter,
    (req) => `rpt:${req.user?.id || clientIp(req)}`
  );
  const serverCreateLimit = makeRateLimitMiddleware(
    serverCreateLimiter,
    (req) => `srv_c:${req.user?.id || clientIp(req)}`
  );
  const inviteCreateLimit = makeRateLimitMiddleware(
    inviteCreateLimiter,
    (req) => `inv_c:${req.user?.id || clientIp(req)}`
  );
  const inviteJoinLimit = makeRateLimitMiddleware(
    inviteJoinLimiter,
    (req) => `inv_j:${req.user?.id || clientIp(req)}`
  );
  const serverJoinLimit = makeRateLimitMiddleware(
    serverJoinLimiter,
    (req) => `srv_j:${req.user?.id || clientIp(req)}`
  );
  const conversationCreateLimit = makeRateLimitMiddleware(
    conversationCreateLimiter,
    (req) => `conv:${req.user?.id || clientIp(req)}`
  );
  const userSearchLimit = makeRateLimitMiddleware(
    userSearchLimiter,
    (req) => `usr_q:${req.user?.id || clientIp(req)}`
  );
  function sendWs(ws, event, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ event, payload }));
    }
  }
  function broadcastToUsers(userIds, event, payload) {
    const seen = /* @__PURE__ */ new Set();
    for (const uid of userIds) {
      if (seen.has(uid)) continue;
      seen.add(uid);
      const set = socketsByUser.get(uid);
      if (!set) continue;
      for (const sock of set) {
        sendWs(sock, event, payload);
      }
    }
  }
  function broadcastPresence(user) {
    const audience = store.getAudienceForUser(user.id);
    const publicUser = store.toPublicUser(user);
    for (const targetId of audience) {
      const payload = targetId === user.id ? {
        userId: user.id,
        status: user.status,
        effectiveStatus: user.status,
        customStatus: user.customStatus,
        gameActivity: user.gameActivity
      } : {
        userId: user.id,
        status: user.status,
        effectiveStatus: publicUser.effectiveStatus,
        customStatus: user.customStatus,
        gameActivity: publicUser.gameActivity
      };
      broadcastToUsers([targetId], "presence:update", payload);
    }
  }
  function broadcastServerSnapshot(serverId) {
    const memberIds = store.getServerMemberIds(serverId);
    for (const uid of memberIds) {
      const snap = store.buildServerSnapshot(serverId, uid);
      if (snap) broadcastToUsers([uid], "server:sync", snap);
    }
  }
  function broadcastVoiceChannel(channelId) {
    const viewers = store.getChannelViewerIds(channelId);
    const participants = store.getVoiceParticipants(channelId);
    broadcastToUsers(viewers, "voice:sync", { channelId, participants });
  }
  function isAllowedWsOrigin(req) {
    const rawOrigin = req.headers.origin;
    if (rawOrigin === void 0 || rawOrigin === "") {
      return true;
    }
    if (typeof rawOrigin !== "string") return false;
    const normalized = normalizeHttpOrigin(rawOrigin);
    if (!normalized) return false;
    if (explicitAllowedWsOrigins.has(normalized)) return true;
    try {
      const originHost = new URL(normalized).host;
      const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
      return Boolean(expectedHost && originHost === expectedHost);
    } catch {
      return false;
    }
  }
  function detachSocket(ws) {
    const meta = socketMeta.get(ws);
    if (!meta) return;
    socketMeta.delete(ws);
    const userSet = socketsByUser.get(meta.userId);
    if (userSet) {
      userSet.delete(ws);
      if (userSet.size === 0) socketsByUser.delete(meta.userId);
    }
    const sessionSet = socketsBySessionHash.get(meta.tokenHash);
    if (sessionSet) {
      sessionSet.delete(ws);
      if (sessionSet.size === 0) socketsBySessionHash.delete(meta.tokenHash);
    }
    const wentOffline = store.markSocketDisconnected(meta.userId);
    if (wentOffline) {
      for (const k of wsTypingActiveCooldown.keys()) {
        if (k.startsWith(`${meta.userId}:`)) wsTypingActiveCooldown.delete(k);
      }
      const left = store.leaveAllVoiceRooms(meta.userId);
      for (const cid of left) broadcastVoiceChannel(cid);
      const user = store.getUserById(meta.userId);
      if (user) broadcastPresence(user);
    }
  }
  function revokeSocket(ws, reason = "Session revoked") {
    if (revokedSockets.has(ws)) return;
    revokedSockets.add(ws);
    detachSocket(ws);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      try {
        ws.close(4001, reason);
      } catch {
      }
      const timer = setTimeout(() => {
        if (ws.readyState !== WebSocket.CLOSED) {
          try {
            ws.terminate();
          } catch {
          }
        }
      }, revokeTerminateGraceMs);
      timer.unref?.();
      revokeTimers.add(timer);
      ws.once("close", () => {
        clearTimeout(timer);
        revokeTimers.delete(timer);
      });
    }
  }
  function terminateSocketsForSession(tokenHash, reason = "Session revoked") {
    const set = socketsBySessionHash.get(tokenHash);
    if (!set) return;
    for (const sock of Array.from(set)) {
      revokeSocket(sock, reason);
    }
  }
  function terminateSocketsForUser(userId, exceptTokenHash = null, reason = "Session invalidated") {
    const set = socketsByUser.get(userId);
    if (!set) return;
    for (const sock of Array.from(set)) {
      const meta = socketMeta.get(sock);
      if (exceptTokenHash && meta?.tokenHash === exceptTokenHash) continue;
      revokeSocket(sock, reason);
    }
  }
  function broadcastPulse(item) {
    const targets = /* @__PURE__ */ new Set();
    if (item.userId) {
      for (const id of store.getAudienceForUser(item.userId)) targets.add(id);
    }
    if (item.serverId) {
      for (const id of store.getServerMemberIds(item.serverId)) targets.add(id);
    }
    if (targets.size === 0) return;
    broadcastToUsers(targets, "pulse:created", item);
  }
  function broadcastPartyUpdate(party) {
    const targets = /* @__PURE__ */ new Set([party.hostId, ...party.memberIds]);
    for (const id of store.getAudienceForUser(party.hostId)) targets.add(id);
    if (party.serverId) {
      for (const id of store.getServerMemberIds(party.serverId)) targets.add(id);
    }
    broadcastToUsers(targets, "party:sync", store.enrichParty(party));
  }
  function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const pair of header.split(";")) {
      const idx = pair.indexOf("=");
      if (idx === -1) continue;
      out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
    }
    return out;
  }
  function setSessionCookie(res, token) {
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${60 * 60 * 24 * 30}`
    );
  }
  function clearSessionCookie(res) {
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    );
  }
  function extractToken(req) {
    const auth = req.headers.authorization;
    if (typeof auth === "string" && auth.startsWith("Bearer ")) {
      const t = auth.slice(7).trim();
      if (t) return { token: t, fromCookie: false };
    }
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[COOKIE_NAME]) {
      return { token: cookies[COOKIE_NAME], fromCookie: true };
    }
    return { token: null, fromCookie: false };
  }
  function isTrustedOrigin(req) {
    if (req.headers["x-requested-with"] === "ember") return true;
    const origin = req.headers.origin;
    if (!origin) return false;
    try {
      const originHost = new URL(origin).host;
      const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
      return Boolean(expectedHost && originHost === expectedHost);
    } catch {
      return false;
    }
  }
  function requireAuth(req, res, next) {
    const { token, fromCookie } = extractToken(req);
    if (!token) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (fromCookie && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !isTrustedOrigin(req)) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const user = store.resolveSession(token);
    if (!user) {
      res.status(401).json({ error: "Session expired or invalid." });
      return;
    }
    req.user = user;
    req.sessionToken = token;
    next();
  }
  function validateEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
  }
  function sanitizeRolePermissions(input) {
    const out = { ...DEFAULT_MEMBER_PERMISSIONS };
    Object.keys(out).forEach((k) => {
      out[k] = Boolean(input[k]);
    });
    return out;
  }
  function canReadScope(userId, scopeType, scopeId) {
    return store.canUserAccessScope(userId, scopeType, scopeId);
  }
  function canReferenceUrl(userId, url) {
    if (!url) return true;
    if (!isValidSafeUrl(url)) return false;
    const filename = extractUploadFilename(url);
    if (!filename) return true;
    return store.canUserAccessUpload(userId, filename);
  }
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "16mb" }));
  app.use((err, _req, res, next) => {
    if (err && typeof err === "object") {
      const e = err;
      if (e.type === "entity.too.large" || e.status === 413) {
        res.status(413).json({ error: "Request payload is too large." });
        return;
      }
      if (e.type === "entity.parse.failed" || err instanceof SyntaxError) {
        res.status(400).json({ error: "Invalid JSON request body." });
        return;
      }
    }
    next(err);
  });
  app.get("/healthz", (_req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      ok: true,
      status: shuttingDown ? "shutting_down" : "ok",
      uptimeSec: Math.floor(process.uptime())
    });
  });
  app.get("/readyz", (_req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (shuttingDown) {
      res.status(503).json({ ok: false, status: "shutting_down" });
      return;
    }
    const health = store.getHealthStatus();
    if (!health.ready) {
      res.status(503).json({ ok: false, status: "degraded" });
      return;
    }
    res.status(200).json({
      ok: true,
      status: "ready",
      backupAvailable: health.backupAvailable
    });
  });
  app.use("/api", (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (req.path.startsWith("/uploads/")) {
      next();
      return;
    }
    const result = apiGlobalLimiter.check(`api:${clientIp(req)}`);
    setRateLimitHeaders(res, result);
    if (!result.allowed) {
      res.status(429).json({ error: "Too many requests. Please try again later." });
      return;
    }
    next();
  });
  app.post("/api/auth/register", registerLimit, (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const usernameRaw = typeof req.body?.username === "string" ? req.body.username : "";
    const displayNameRaw = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!validateEmail(email)) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    const username = normalizeUsername(usernameRaw);
    if (username.length < 3 || username.length > 24) {
      res.status(400).json({ error: "Username must be 3\u201324 characters (letters, numbers, _, ., -)." });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: "Password must be at least 8 characters long." });
      return;
    }
    if (store.getUserByEmail(email)) {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }
    if (store.getUserByUsername(username)) {
      res.status(409).json({ error: "That username is already taken." });
      return;
    }
    const { hash, salt } = hashPassword(password);
    const user = {
      id: createId("usr"),
      email,
      username,
      displayName: (displayNameRaw || username).slice(0, 40),
      avatarUrl: null,
      bio: "",
      customStatus: "",
      status: "online",
      gameActivity: null,
      passwordHash: hash,
      passwordSalt: salt,
      settings: defaultUserSettings(),
      blockedUserIds: [],
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.users.push(user);
    const token = store.createSession(user.id);
    store.scheduleSave();
    setSessionCookie(res, token);
    res.status(201).json({ token, user: store.toAuthUser(user) });
  });
  app.post("/api/auth/login", loginIpLimit, loginAccountLimit, (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!email || !password) {
      res.status(400).json({ error: "Email and password are required." });
      return;
    }
    const user = store.getUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }
    const token = store.createSession(user.id);
    setSessionCookie(res, token);
    res.json({ token, user: store.toAuthUser(user) });
  });
  app.post("/api/auth/logout", requireAuth, (req, res) => {
    if (req.sessionToken) {
      const tokenHash = sha256(req.sessionToken);
      store.revokeSession(req.sessionToken);
      terminateSocketsForSession(tokenHash, "Session logged out");
    }
    if (req.user && !socketsByUser.has(req.user.id)) {
      const left = store.leaveAllVoiceRooms(req.user.id);
      for (const cid of left) broadcastVoiceChannel(cid);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });
  app.post("/api/auth/forgot-password", forgotIpLimit, forgotAccountLimit, async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!validateEmail(email)) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    if (!passwordResetSender) {
      res.status(503).json({
        error: "Password recovery email delivery is not configured on this server. Please contact an administrator for assistance.",
        deliveryConfigured: false
      });
      return;
    }
    const genericMessage = "If an account matches that email, a 6-digit recovery code has been sent to your inbox.";
    const user = store.getUserByEmail(email);
    if (!user) {
      res.json({ ok: true, deliveryConfigured: true, message: genericMessage });
      return;
    }
    const code = String(crypto2.randomInt(1e5, 1e6));
    const { codeHash, salt } = hashResetCode(code);
    const record = {
      email,
      codeHash,
      salt,
      attempts: 0,
      expiresAt: new Date(Date.now() + RESET_EXPIRY_MINUTES * 60 * 1e3).toISOString(),
      used: false
    };
    store.db.resetTokens = store.db.resetTokens.filter((t) => t.email !== email);
    store.db.resetTokens.push(record);
    store.scheduleSave();
    try {
      await passwordResetSender({
        to: email,
        code,
        expiresInMinutes: RESET_EXPIRY_MINUTES
      });
    } catch {
      store.db.resetTokens = store.db.resetTokens.filter((t) => t !== record);
      store.scheduleSave();
      console.error("Password reset email delivery failed.");
    }
    res.json({ ok: true, deliveryConfigured: true, message: genericMessage });
  });
  app.post("/api/auth/reset-password", resetIpLimit, resetAccountLimit, (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    if (!validateEmail(email) || !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: "Enter your email and 6-digit recovery code." });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: "New password must be at least 8 characters long." });
      return;
    }
    const now = Date.now();
    const activeRecord = store.db.resetTokens.find(
      (t) => t.email === email && !t.used && new Date(t.expiresAt).getTime() > now
    );
    if (!activeRecord) {
      res.status(400).json({ error: "Invalid or expired recovery code." });
      return;
    }
    if (!verifyResetCode(code, activeRecord)) {
      activeRecord.attempts = (activeRecord.attempts ?? 0) + 1;
      if (activeRecord.attempts >= MAX_RESET_ATTEMPTS) {
        activeRecord.used = true;
      }
      store.scheduleSave();
      res.status(400).json({ error: "Invalid or expired recovery code." });
      return;
    }
    const user = store.getUserByEmail(email);
    if (!user) {
      activeRecord.used = true;
      store.scheduleSave();
      res.status(400).json({ error: "Invalid or expired recovery code." });
      return;
    }
    const { hash, salt } = hashPassword(newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    activeRecord.used = true;
    store.revokeAllUserSessions(user.id);
    terminateSocketsForUser(user.id, null, "Password reset");
    const token = store.createSession(user.id);
    store.scheduleSave();
    setSessionCookie(res, token);
    res.json({ ok: true, token, user: store.toAuthUser(user) });
  });
  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ user: store.toAuthUser(req.user) });
  });
  app.get("/api/bootstrap", requireAuth, (req, res) => {
    res.json(store.getBootstrapPayload(req.user));
  });
  app.get("/api/discover", requireAuth, (req, res) => {
    const q = String(req.query.q || "");
    const category = String(req.query.category || "");
    const servers = store.getPublicServers(q, category);
    const parties = store.getVisibleParties(req.user.id);
    res.json({ servers, parties });
  });
  app.get("/api/pulse", requireAuth, (req, res) => {
    res.json({ pulse: store.getVisiblePulse(req.user.id) });
  });
  app.get("/api/parties", requireAuth, (req, res) => {
    res.json({ parties: store.getVisibleParties(req.user.id) });
  });
  app.post("/api/parties", requireAuth, (req, res) => {
    const me = req.user;
    const game = typeof req.body?.game === "string" ? req.body.game.trim().slice(0, 60) : "";
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 60) : "";
    const mode = typeof req.body?.mode === "string" ? req.body.mode.trim().slice(0, 40) : "Squad";
    const parsedMax = Number(req.body?.maxSize);
    const maxSize = Number.isFinite(parsedMax) ? Math.min(Math.max(Math.floor(parsedMax), 2), 20) : 5;
    const serverId = typeof req.body?.serverId === "string" && req.body.serverId ? req.body.serverId : null;
    let voiceChannelId = typeof req.body?.voiceChannelId === "string" && req.body.voiceChannelId ? req.body.voiceChannelId : null;
    if (!game) {
      res.status(400).json({ error: "Enter a game name." });
      return;
    }
    if (serverId) {
      const member = store.getServerMember(serverId, me.id);
      if (!member) {
        res.status(403).json({ error: "You are not a member of that server." });
        return;
      }
      if (voiceChannelId) {
        const ch = store.db.channels.find((c) => c.id === voiceChannelId && c.serverId === serverId && c.kind === "voice");
        if (!ch) voiceChannelId = null;
      }
    } else {
      voiceChannelId = null;
    }
    const party = {
      id: createId("pty"),
      title: title || `${game} \u2014 ${mode}`,
      game,
      mode,
      hostId: me.id,
      serverId,
      voiceChannelId,
      maxSize,
      memberIds: [me.id],
      status: "open",
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.parties.push(party);
    me.gameActivity = {
      title: game,
      mode,
      partyNote: party.title,
      startedAt: party.createdAt
    };
    const pulse = store.addPulse({
      kind: "party",
      title: `${me.displayName} opened a party for ${game}`,
      body: `${party.title} \xB7 1/${party.maxSize} players`,
      userId: me.id,
      serverId: serverId || void 0,
      channelId: voiceChannelId || void 0,
      partyId: party.id
    });
    store.scheduleSave();
    broadcastPresence(me);
    broadcastPartyUpdate(party);
    broadcastPulse(pulse);
    res.status(201).json({ party: store.enrichParty(party, me.id) });
  });
  app.post("/api/parties/:partyId/join", requireAuth, (req, res) => {
    const me = req.user;
    const party = store.db.parties.find((p) => p.id === String(req.params.partyId));
    if (!party || party.status === "closed") {
      res.status(404).json({ error: "Party not found or closed." });
      return;
    }
    if (!party.memberIds.includes(me.id)) {
      if (party.memberIds.length >= party.maxSize) {
        res.status(409).json({ error: "This party is full." });
        return;
      }
      party.memberIds.push(me.id);
      if (party.memberIds.length >= party.maxSize) party.status = "full";
      const notif = store.addNotification({
        userId: party.hostId,
        category: "gaming",
        kind: "party_invite",
        title: `${me.displayName} joined your party`,
        body: `${party.game} \xB7 ${party.memberIds.length}/${party.maxSize} players`,
        scopeType: "party",
        scopeId: party.id,
        serverId: party.serverId || void 0
      });
      if (notif) broadcastToUsers([party.hostId], "notification:created", notif);
      store.scheduleSave();
    }
    broadcastPartyUpdate(party);
    res.json({ party: store.enrichParty(party, me.id) });
  });
  app.post("/api/parties/:partyId/leave", requireAuth, (req, res) => {
    const me = req.user;
    const party = store.db.parties.find((p) => p.id === String(req.params.partyId));
    if (!party) {
      res.status(404).json({ error: "Party not found." });
      return;
    }
    party.memberIds = party.memberIds.filter((id) => id !== me.id);
    if (party.memberIds.length === 0 || party.hostId === me.id) {
      party.status = "closed";
    } else if (party.status === "full") {
      party.status = "open";
    }
    store.scheduleSave();
    broadcastPartyUpdate(party);
    res.json({ ok: true, party: store.enrichParty(party, me.id) });
  });
  app.post("/api/upload", requireAuth, uploadWriteIpLimit, uploadWriteUserLimit, (req, res) => {
    const nameRaw = typeof req.body?.name === "string" ? req.body.name : "file";
    const rawMime = typeof req.body?.mimeType === "string" ? req.body.mimeType.toLowerCase().split(";")[0].trim() : "";
    const dataBase64 = typeof req.body?.dataBase64 === "string" ? req.body.dataBase64 : "";
    const durationSec = typeof req.body?.durationSec === "number" ? Math.min(Math.max(req.body.durationSec, 0), 600) : void 0;
    const allowed = ALLOWED_UPLOAD_TYPES.get(rawMime);
    if (!allowed) {
      res.status(400).json({ error: "Unsupported file type. Upload images, voice clips (WebM/OGG/MP3/WAV/M4A), PDF, or text files." });
      return;
    }
    const stripped = dataBase64.includes(",") ? dataBase64.slice(dataBase64.indexOf(",") + 1) : dataBase64;
    let buffer;
    try {
      buffer = Buffer.from(stripped, "base64");
    } catch {
      res.status(400).json({ error: "Invalid file encoding." });
      return;
    }
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: "File must be between 1 byte and 10 MB." });
      return;
    }
    const filename = `${crypto2.randomUUID()}${allowed.ext}`;
    const resolved = path2.resolve(store.uploadsDir, filename);
    if (!resolved.startsWith(store.uploadsDir + path2.sep)) {
      res.status(400).json({ error: "Invalid file path." });
      return;
    }
    fs2.writeFileSync(resolved, buffer);
    const safeName = path2.basename(nameRaw).replace(/[^\w.\- ()]/g, "_").slice(0, 80) || `attachment${allowed.ext}`;
    store.recordUpload({
      filename,
      uploaderId: req.user.id,
      originalName: safeName,
      mimeType: rawMime,
      size: buffer.length,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    const attachment = {
      id: createId("att"),
      url: `/api/uploads/${filename}`,
      name: safeName,
      mimeType: rawMime,
      size: buffer.length,
      isImage: allowed.isImage,
      isAudio: allowed.isAudio,
      durationSec
    };
    res.status(201).json({ attachment });
  });
  app.get("/api/uploads/:filename", requireAuth, uploadReadLimit, (req, res) => {
    const filename = String(req.params.filename || "");
    if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(filename)) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const resolved = path2.resolve(store.uploadsDir, filename);
    if (!resolved.startsWith(store.uploadsDir + path2.sep) || !fs2.existsSync(resolved)) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    if (!store.canUserAccessUpload(req.user.id, filename)) {
      res.status(403).json({ error: "You do not have permission to access this file." });
      return;
    }
    const ext = path2.extname(filename).toLowerCase();
    const mime = EXT_TO_MIME[ext] || "application/octet-stream";
    res.setHeader("Content-Type", mime);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600, must-revalidate");
    res.setHeader("Vary", "Cookie, Authorization");
    if (!mime.startsWith("image/") && !mime.startsWith("audio/")) {
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    }
    fs2.createReadStream(resolved).pipe(res);
  });
  app.patch("/api/users/me", requireAuth, (req, res) => {
    const user = req.user;
    const body = req.body || {};
    if (typeof body.username === "string") {
      const nextUsername = normalizeUsername(body.username);
      if (nextUsername.length < 3 || nextUsername.length > 24) {
        res.status(400).json({ error: "Username must be 3\u201324 characters." });
        return;
      }
      const existing = store.getUserByUsername(nextUsername);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: "Username is already taken." });
        return;
      }
      user.username = nextUsername;
    }
    if (typeof body.displayName === "string") {
      const val = body.displayName.trim();
      if (val.length < 1 || val.length > 40) {
        res.status(400).json({ error: "Display name must be 1\u201340 characters." });
        return;
      }
      user.displayName = val;
    }
    if (typeof body.bio === "string") user.bio = body.bio.trim().slice(0, 280);
    if (typeof body.customStatus === "string") user.customStatus = body.customStatus.trim().slice(0, 80);
    if (body.avatarUrl === null || typeof body.avatarUrl === "string") {
      if (!isValidSafeUrl(body.avatarUrl)) {
        res.status(400).json({ error: "Invalid avatar URL." });
        return;
      }
      if (!canReferenceUrl(user.id, body.avatarUrl)) {
        res.status(403).json({ error: "You do not have access to that uploaded file." });
        return;
      }
      user.avatarUrl = body.avatarUrl || null;
    }
    if (typeof body.status === "string" && ["online", "idle", "dnd", "offline"].includes(body.status)) {
      user.status = body.status;
    }
    if (body.gameActivity === null) {
      user.gameActivity = null;
    } else if (body.gameActivity && typeof body.gameActivity === "object") {
      const ga = body.gameActivity;
      const title = typeof ga.title === "string" ? ga.title.trim().slice(0, 60) : "";
      if (title) {
        const nextActivity = {
          title,
          mode: typeof ga.mode === "string" ? ga.mode.trim().slice(0, 40) : "",
          partyNote: typeof ga.partyNote === "string" ? ga.partyNote.trim().slice(0, 80) : "",
          startedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        const changed = user.gameActivity?.title !== nextActivity.title;
        user.gameActivity = nextActivity;
        if (changed && user.settings.privacy.showGameActivity) {
          const pulse = store.addPulse({
            kind: "game",
            title: `${user.displayName} started playing ${nextActivity.title}`,
            body: nextActivity.mode || nextActivity.partyNote || "Live activity",
            userId: user.id
          });
          broadcastPulse(pulse);
        }
      } else {
        user.gameActivity = null;
      }
    }
    if (body.settings && typeof body.settings === "object") {
      const s = body.settings;
      if (s.privacy && typeof s.privacy === "object") {
        user.settings.privacy = {
          allowFriendRequests: Boolean(s.privacy.allowFriendRequests ?? user.settings.privacy.allowFriendRequests),
          allowDMsFromServerMembers: Boolean(s.privacy.allowDMsFromServerMembers ?? user.settings.privacy.allowDMsFromServerMembers),
          showOnlineStatus: Boolean(s.privacy.showOnlineStatus ?? user.settings.privacy.showOnlineStatus),
          showGameActivity: Boolean(s.privacy.showGameActivity ?? user.settings.privacy.showGameActivity)
        };
      }
      if (s.notifications && typeof s.notifications === "object") {
        user.settings.notifications = {
          desktopEnabled: Boolean(s.notifications.desktopEnabled ?? user.settings.notifications.desktopEnabled),
          soundEnabled: Boolean(s.notifications.soundEnabled ?? user.settings.notifications.soundEnabled),
          mentionsOnly: Boolean(s.notifications.mentionsOnly ?? user.settings.notifications.mentionsOnly),
          muteAll: Boolean(s.notifications.muteAll ?? user.settings.notifications.muteAll),
          muteDirect: Boolean(s.notifications.muteDirect ?? user.settings.notifications.muteDirect),
          muteGaming: Boolean(s.notifications.muteGaming ?? user.settings.notifications.muteGaming),
          muteCommunity: Boolean(s.notifications.muteCommunity ?? user.settings.notifications.muteCommunity)
        };
      }
      if (s.appearance && typeof s.appearance === "object") {
        const theme = s.appearance.theme === "light" ? "light" : s.appearance.theme === "dark" ? "dark" : user.settings.appearance.theme;
        const density = s.appearance.density === "compact" ? "compact" : s.appearance.density === "comfortable" ? "comfortable" : user.settings.appearance.density;
        const fontScale = ["sm", "md", "lg"].includes(s.appearance.fontScale) ? s.appearance.fontScale : user.settings.appearance.fontScale;
        const reducedMotion = Boolean(s.appearance.reducedMotion ?? user.settings.appearance.reducedMotion);
        user.settings.appearance = { theme, density, fontScale, accentPreset: "crimson", reducedMotion };
      }
      if (Array.isArray(s.favoriteServerIds)) {
        user.settings.favoriteServerIds = s.favoriteServerIds.filter((id) => typeof id === "string").slice(0, 20);
      }
      if (Array.isArray(s.shortcuts)) {
        user.settings.shortcuts = s.shortcuts.filter((sc) => sc && typeof sc === "object" && typeof sc.label === "string").slice(0, 12);
      }
    }
    store.scheduleSave();
    broadcastPresence(user);
    const audience = store.getAudienceForUser(user.id);
    broadcastToUsers(audience, "user:updated", store.toPublicUser(user));
    res.json({ user: store.toAuthUser(user) });
  });
  app.post("/api/users/me/change-password", requireAuth, changePasswordLimit, (req, res) => {
    const user = req.user;
    const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
      res.status(400).json({ error: "Current password is incorrect." });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: "New password must be at least 8 characters long." });
      return;
    }
    const { hash, salt } = hashPassword(newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    store.revokeAllUserSessions(user.id, req.sessionToken);
    terminateSocketsForUser(
      user.id,
      req.sessionToken ? sha256(req.sessionToken) : null,
      "Password changed"
    );
    store.scheduleSave();
    res.json({ ok: true });
  });
  app.get("/api/users/search", requireAuth, userSearchLimit, (req, res) => {
    const me = req.user;
    const q = String(req.query.q || "").trim().toLowerCase();
    if (!q) {
      res.json({ users: [] });
      return;
    }
    const matches = store.db.users.filter((u) => u.id !== me.id && (u.username.includes(q) || u.displayName.toLowerCase().includes(q))).slice(0, 15).map((u) => store.toPublicUser(u, me.id));
    res.json({ users: matches });
  });
  app.post("/api/users/:userId/block", requireAuth, (req, res) => {
    const me = req.user;
    const targetId = String(req.params.userId);
    if (targetId === me.id) {
      res.status(400).json({ error: "You cannot block yourself." });
      return;
    }
    if (!store.getUserById(targetId)) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    if (!me.blockedUserIds.includes(targetId)) me.blockedUserIds.push(targetId);
    store.db.friendships = store.db.friendships.filter(
      (f) => !(f.requesterId === me.id && f.recipientId === targetId || f.requesterId === targetId && f.recipientId === me.id)
    );
    store.scheduleSave();
    broadcastToUsers([me.id, targetId], "friendship:sync", {});
    res.json({ blockedUserIds: me.blockedUserIds });
  });
  app.delete("/api/users/:userId/block", requireAuth, (req, res) => {
    const me = req.user;
    me.blockedUserIds = me.blockedUserIds.filter((id) => id !== String(req.params.userId));
    store.scheduleSave();
    res.json({ blockedUserIds: me.blockedUserIds });
  });
  app.post("/api/reports", requireAuth, reportCreateLimit, (req, res) => {
    const me = req.user;
    const targetUserId = typeof req.body?.targetUserId === "string" ? req.body.targetUserId : "";
    const serverId = typeof req.body?.serverId === "string" && req.body.serverId ? req.body.serverId : null;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 80) : "";
    const details = typeof req.body?.details === "string" ? req.body.details.trim().slice(0, 500) : "";
    if (!store.getUserById(targetUserId) || !reason) {
      res.status(400).json({ error: "Valid target user and reason are required." });
      return;
    }
    const report = {
      id: createId("rpt"),
      reporterId: me.id,
      targetUserId,
      serverId,
      reason,
      details,
      status: "open",
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.reports.push(report);
    store.scheduleSave();
    if (serverId) broadcastServerSnapshot(serverId);
    res.status(201).json({ ok: true, reportId: report.id });
  });
  app.patch("/api/servers/:serverId/reports/:reportId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const reportId = String(req.params.reportId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageModeration && !ctx.perms.administrator) {
      res.status(403).json({ error: "You need moderation permission." });
      return;
    }
    const report = store.db.reports.find((r) => r.id === reportId && r.serverId === serverId);
    if (!report) {
      res.status(404).json({ error: "Report not found." });
      return;
    }
    if (req.body?.status === "reviewed" || req.body?.status === "dismissed" || req.body?.status === "open") {
      report.status = req.body.status;
    }
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.post("/api/servers", requireAuth, serverCreateLimit, (req, res) => {
    const me = req.user;
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
    const iconUrl = typeof req.body?.iconUrl === "string" ? req.body.iconUrl.trim() : null;
    const template = req.body?.template === "gaming" ? "gaming" : req.body?.template === "blank" ? "blank" : "community";
    const isPublic = Boolean(req.body?.isPublic);
    const category = typeof req.body?.category === "string" ? req.body.category : "Gaming";
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.filter((t) => typeof t === "string") : [];
    if (name.length < 2 || name.length > 64) {
      res.status(400).json({ error: "Server name must be 2\u201364 characters." });
      return;
    }
    if (!isValidSafeUrl(iconUrl)) {
      res.status(400).json({ error: "Invalid server icon URL." });
      return;
    }
    if (!canReferenceUrl(me.id, iconUrl)) {
      res.status(403).json({ error: "You do not have access to that uploaded file." });
      return;
    }
    const snap = store.createServerWithDefaults(me.id, {
      name,
      description,
      iconUrl,
      template,
      isPublic,
      category,
      tags
    });
    broadcastToUsers([me.id], "server:sync", snap);
    res.status(201).json(snap);
  });
  app.post("/api/servers/:serverId/join", requireAuth, serverJoinLimit, (req, res) => {
    const me = req.user;
    const server = store.db.servers.find((s) => s.id === String(req.params.serverId));
    if (!server || !server.isPublic) {
      res.status(404).json({ error: "Public server not found." });
      return;
    }
    if (!store.getServerMember(server.id, me.id)) {
      store.db.members.push({
        userId: me.id,
        serverId: server.id,
        roleIds: [],
        nickname: null,
        joinedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      const pulse = store.addPulse({
        kind: "server_join",
        title: `${me.displayName} joined ${server.name}`,
        body: `Discovered in Community Hub \xB7 ${server.category}`,
        userId: me.id,
        serverId: server.id
      });
      store.scheduleSave();
      broadcastPulse(pulse);
    }
    broadcastServerSnapshot(server.id);
    res.json(store.buildServerSnapshot(server.id, me.id));
  });
  app.get("/api/servers/:serverId", requireAuth, (req, res) => {
    const snap = store.buildServerSnapshot(String(req.params.serverId), req.user.id);
    if (!snap) {
      res.status(404).json({ error: "Server not found or access denied." });
      return;
    }
    res.json(snap);
  });
  app.patch("/api/servers/:serverId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageServer) {
      res.status(403).json({ error: "You need Manage Server permission." });
      return;
    }
    if (typeof req.body?.name === "string") {
      const n = req.body.name.trim();
      if (n.length < 2 || n.length > 64) {
        res.status(400).json({ error: "Server name must be 2\u201364 characters." });
        return;
      }
      ctx.server.name = n;
    }
    if (typeof req.body?.description === "string") ctx.server.description = req.body.description.trim().slice(0, 280);
    if (typeof req.body?.isPublic === "boolean") {
      ctx.server.isPublic = req.body.isPublic;
      ctx.server.isDiscoverable = req.body.isPublic;
    }
    if (typeof req.body?.category === "string") ctx.server.category = req.body.category.trim().slice(0, 32);
    if (Array.isArray(req.body?.tags)) {
      ctx.server.tags = req.body.tags.filter((t) => typeof t === "string").map((t) => t.trim().toLowerCase().slice(0, 20)).filter(Boolean).slice(0, 5);
    }
    if (req.body?.iconUrl === null || typeof req.body?.iconUrl === "string") {
      if (!isValidSafeUrl(req.body.iconUrl)) {
        res.status(400).json({ error: "Invalid server icon URL." });
        return;
      }
      if (!canReferenceUrl(req.user.id, req.body.iconUrl)) {
        res.status(403).json({ error: "You do not have access to that uploaded file." });
        return;
      }
      ctx.server.iconUrl = req.body.iconUrl || null;
    }
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json(store.buildServerSnapshot(serverId, req.user.id));
  });
  app.delete("/api/servers/:serverId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const server = store.db.servers.find((s) => s.id === serverId);
    if (!server) {
      res.status(404).json({ error: "Server not found." });
      return;
    }
    if (server.ownerId !== req.user.id) {
      res.status(403).json({ error: "Only the server owner can delete this server." });
      return;
    }
    const memberIds = store.getServerMemberIds(serverId);
    const channelIds = new Set(store.db.channels.filter((c) => c.serverId === serverId).map((c) => c.id));
    for (const cid of channelIds) store.voiceRooms.delete(cid);
    store.db.servers = store.db.servers.filter((s) => s.id !== serverId);
    store.db.categories = store.db.categories.filter((c) => c.serverId !== serverId);
    store.db.channels = store.db.channels.filter((c) => c.serverId !== serverId);
    store.db.roles = store.db.roles.filter((r) => r.serverId !== serverId);
    store.db.members = store.db.members.filter((m) => m.serverId !== serverId);
    store.db.invites = store.db.invites.filter((i) => i.serverId !== serverId);
    store.db.messages = store.db.messages.filter((m) => !(m.scopeType === "channel" && channelIds.has(m.scopeId)));
    store.db.parties = store.db.parties.filter((p) => p.serverId !== serverId);
    store.scheduleSave();
    broadcastToUsers(memberIds, "server:deleted", { serverId });
    res.json({ ok: true });
  });
  app.post("/api/servers/:serverId/leave", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const server = store.db.servers.find((s) => s.id === serverId);
    if (!server) {
      res.status(404).json({ error: "Server not found." });
      return;
    }
    if (server.ownerId === req.user.id) {
      res.status(400).json({ error: "Server owners cannot leave. Delete the server instead." });
      return;
    }
    store.db.members = store.db.members.filter((m) => !(m.serverId === serverId && m.userId === req.user.id));
    const left = store.leaveAllVoiceRooms(req.user.id);
    for (const cid of left) broadcastVoiceChannel(cid);
    store.scheduleSave();
    broadcastToUsers([req.user.id], "server:deleted", { serverId });
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.delete("/api/servers/:serverId/members/:userId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const targetId = String(req.params.userId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.kickMembers) {
      res.status(403).json({ error: "You do not have permission to remove members." });
      return;
    }
    if (targetId === ctx.server.ownerId) {
      res.status(400).json({ error: "Cannot remove the server owner." });
      return;
    }
    const targetMember = store.getServerMember(serverId, targetId);
    if (!targetMember) {
      res.status(404).json({ error: "Member not found." });
      return;
    }
    if (targetId === req.user.id) {
      res.status(400).json({ error: "Use leave server to remove yourself." });
      return;
    }
    if (!canManageMember(req.user.id, ctx.server, ctx.roles, ctx.member, targetMember)) {
      res.status(403).json({ error: "You cannot remove a member with an equal or higher role." });
      return;
    }
    store.db.members = store.db.members.filter((m) => !(m.serverId === serverId && m.userId === targetId));
    const left = store.leaveAllVoiceRooms(targetId);
    for (const cid of left) broadcastVoiceChannel(cid);
    store.scheduleSave();
    broadcastToUsers([targetId], "server:deleted", { serverId });
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.patch("/api/servers/:serverId/members/:userId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const targetId = String(req.params.userId);
    const actorId = req.user.id;
    const ctx = store.getServerPermissions(serverId, actorId);
    if (!ctx || !ctx.member) {
      res.status(403).json({ error: "Access denied." });
      return;
    }
    const isOwner = ctx.server.ownerId === actorId;
    const targetMember = store.getServerMember(serverId, targetId);
    if (!targetMember) {
      res.status(404).json({ error: "Member not found." });
      return;
    }
    if (Array.isArray(req.body?.roleIds)) {
      if (!ctx.perms.manageRoles && !ctx.perms.administrator) {
        res.status(403).json({ error: "You need Manage Roles permission." });
        return;
      }
      if (!isOwner && targetId !== actorId && !canManageMember(actorId, ctx.server, ctx.roles, ctx.member, targetMember)) {
        res.status(403).json({ error: "You cannot manage roles for a member with an equal or higher role." });
        return;
      }
      const assignableRoles = new Map(ctx.roles.filter((r) => !r.isDefault).map((r) => [r.id, r]));
      const requestedIds = Array.from(
        new Set(
          req.body.roleIds.filter((id) => typeof id === "string" && assignableRoles.has(id))
        )
      );
      const currentSet = new Set(targetMember.roleIds.filter((id) => assignableRoles.has(id)));
      const requestedSet = new Set(requestedIds);
      if (!isOwner) {
        const actorPos = getMemberHighestPosition(actorId, ctx.server, ctx.roles, ctx.member);
        const changedIds = /* @__PURE__ */ new Set();
        for (const id of requestedSet) if (!currentSet.has(id)) changedIds.add(id);
        for (const id of currentSet) if (!requestedSet.has(id)) changedIds.add(id);
        for (const roleId of changedIds) {
          const role = assignableRoles.get(roleId);
          if (!role) continue;
          if (role.position >= actorPos) {
            res.status(403).json({ error: "You cannot assign or remove a role at or above your highest role." });
            return;
          }
          if (requestedSet.has(roleId) && !hasAllPermissions(ctx.perms, role.permissions)) {
            res.status(403).json({ error: "You cannot assign a role with permissions you do not have." });
            return;
          }
        }
      }
      targetMember.roleIds = requestedIds;
    }
    if (req.body?.nickname === null || typeof req.body?.nickname === "string") {
      if (targetId !== actorId && !ctx.perms.manageServer) {
        res.status(403).json({ error: "Cannot edit another member nickname." });
        return;
      }
      if (!isOwner && targetId !== actorId && !canManageMember(actorId, ctx.server, ctx.roles, ctx.member, targetMember)) {
        res.status(403).json({ error: "You cannot edit the nickname of a member with an equal or higher role." });
        return;
      }
      targetMember.nickname = req.body.nickname ? req.body.nickname.trim().slice(0, 32) : null;
    }
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.post("/api/servers/:serverId/roles", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const actorId = req.user.id;
    const ctx = store.getServerPermissions(serverId, actorId);
    if (!ctx || !ctx.perms.manageRoles) {
      res.status(403).json({ error: "You need Manage Roles permission." });
      return;
    }
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 32) : "";
    const color = typeof req.body?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : "#dc2626";
    if (!name) {
      res.status(400).json({ error: "Role name is required." });
      return;
    }
    const isOwner = ctx.server.ownerId === actorId;
    const permissions = sanitizeRolePermissions(req.body?.permissions || {});
    if (!isOwner) {
      const forbidden = getForbiddenPermissionGrants(ctx.perms, permissions);
      if (forbidden.length > 0) {
        res.status(403).json({ error: "You cannot grant permissions you do not have." });
        return;
      }
    }
    let position;
    if (isOwner) {
      const maxPos = ctx.roles.reduce((m, r) => Math.max(m, r.position), 0);
      position = maxPos + 1;
    } else {
      const actorPos = getMemberHighestPosition(actorId, ctx.server, ctx.roles, ctx.member);
      if (actorPos <= 0) {
        res.status(403).json({ error: "Your role position is too low to create roles." });
        return;
      }
      const maxBelow = ctx.roles.filter((r) => r.position < actorPos).reduce((m, r) => Math.max(m, r.position), 0);
      if (maxBelow + 1 < actorPos) {
        position = maxBelow + 1;
      } else {
        for (const r of store.db.roles) {
          if (r.serverId === serverId && r.position >= actorPos) {
            r.position += 1;
          }
        }
        position = actorPos;
      }
    }
    const role = {
      id: createId("role"),
      serverId,
      name,
      color,
      position,
      isDefault: false,
      permissions
    };
    store.db.roles.push(role);
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.status(201).json({ role });
  });
  app.patch("/api/servers/:serverId/roles/:roleId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const roleId = String(req.params.roleId);
    const actorId = req.user.id;
    const ctx = store.getServerPermissions(serverId, actorId);
    if (!ctx || !ctx.perms.manageRoles) {
      res.status(403).json({ error: "You need Manage Roles permission." });
      return;
    }
    const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
    if (!role) {
      res.status(404).json({ error: "Role not found." });
      return;
    }
    const isOwner = ctx.server.ownerId === actorId;
    if (!isOwner && !canManageRole(actorId, ctx.server, ctx.roles, ctx.member, role)) {
      res.status(403).json({ error: "You cannot edit a role at or above your highest role." });
      return;
    }
    if (req.body?.permissions && typeof req.body.permissions === "object") {
      const nextPermissions = sanitizeRolePermissions(req.body.permissions);
      if (!isOwner) {
        const forbidden = getForbiddenPermissionGrants(ctx.perms, nextPermissions, role.permissions);
        if (forbidden.length > 0) {
          res.status(403).json({ error: "You cannot modify or grant permissions you do not have." });
          return;
        }
      }
      role.permissions = nextPermissions;
    }
    if (typeof req.body?.name === "string" && !role.isDefault) role.name = req.body.name.trim().slice(0, 32) || role.name;
    if (typeof req.body?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) role.color = req.body.color;
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ role });
  });
  app.delete("/api/servers/:serverId/roles/:roleId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const roleId = String(req.params.roleId);
    const actorId = req.user.id;
    const ctx = store.getServerPermissions(serverId, actorId);
    if (!ctx || !ctx.perms.manageRoles) {
      res.status(403).json({ error: "You need Manage Roles permission." });
      return;
    }
    const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
    if (!role || role.isDefault) {
      res.status(400).json({ error: "Default role cannot be deleted." });
      return;
    }
    if (!canManageRole(actorId, ctx.server, ctx.roles, ctx.member, role)) {
      res.status(403).json({ error: "You cannot delete a role at or above your highest role." });
      return;
    }
    store.db.roles = store.db.roles.filter((r) => r.id !== roleId);
    for (const m of store.db.members) if (m.serverId === serverId) m.roleIds = m.roleIds.filter((id) => id !== roleId);
    for (const c of store.db.channels) {
      if (c.serverId === serverId) {
        c.allowedRoleIds = c.allowedRoleIds.filter((id) => id !== roleId);
        c.overrides = c.overrides.filter((o) => o.roleId !== roleId);
      }
    }
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.post("/api/servers/:serverId/invites", requireAuth, inviteCreateLimit, (req, res) => {
    const serverId = String(req.params.serverId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.createInvites) {
      res.status(403).json({ error: "You do not have permission to create invites." });
      return;
    }
    const maxUses = typeof req.body?.maxUses === "number" && req.body.maxUses > 0 ? Math.floor(req.body.maxUses) : null;
    const expiresInHours = typeof req.body?.expiresInHours === "number" && req.body.expiresInHours > 0 ? req.body.expiresInHours : null;
    const invite = {
      code: createInviteCode(),
      serverId,
      createdBy: req.user.id,
      expiresAt: expiresInHours ? new Date(Date.now() + expiresInHours * 3600 * 1e3).toISOString() : null,
      maxUses,
      uses: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.invites.push(invite);
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.status(201).json({ invite });
  });
  app.post("/api/invites/:code/join", requireAuth, inviteJoinLimit, (req, res) => {
    const rawCode = String(req.params.code || "").trim();
    const code = rawCode.includes("/") ? rawCode.split("/").filter(Boolean).pop() || rawCode : rawCode;
    const invite = store.db.invites.find((i) => i.code.toLowerCase() === code.toLowerCase());
    if (!invite) {
      res.status(404).json({ error: "Invite code not found." });
      return;
    }
    if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= Date.now()) {
      res.status(410).json({ error: "This invite has expired." });
      return;
    }
    if (invite.maxUses !== null && invite.uses >= invite.maxUses) {
      res.status(410).json({ error: "This invite has reached its usage limit." });
      return;
    }
    const server = store.db.servers.find((s) => s.id === invite.serverId);
    if (!server) {
      res.status(404).json({ error: "Server no longer exists." });
      return;
    }
    if (!store.getServerMember(server.id, req.user.id)) {
      store.db.members.push({
        userId: req.user.id,
        serverId: server.id,
        roleIds: [],
        nickname: null,
        joinedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      invite.uses += 1;
      const notif = store.addNotification({
        userId: server.ownerId,
        category: "community",
        kind: "server_join",
        title: `New member in ${server.name}`,
        body: `${req.user.displayName} (@${req.user.username}) joined via invite link.`,
        scopeType: "server",
        scopeId: server.id,
        serverId: server.id
      });
      if (notif) broadcastToUsers([server.ownerId], "notification:created", notif);
      store.scheduleSave();
    }
    broadcastServerSnapshot(server.id);
    res.json(store.buildServerSnapshot(server.id, req.user.id));
  });
  app.post("/api/servers/:serverId/categories", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 40) : "";
    if (!name) {
      res.status(400).json({ error: "Category name is required." });
      return;
    }
    const category = {
      id: createId("cat"),
      serverId,
      name,
      position: store.db.categories.filter((c) => c.serverId === serverId).length
    };
    store.db.categories.push(category);
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.status(201).json({ category });
  });
  app.delete("/api/servers/:serverId/categories/:categoryId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const categoryId = String(req.params.categoryId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    store.db.categories = store.db.categories.filter((c) => !(c.id === categoryId && c.serverId === serverId));
    for (const ch of store.db.channels) if (ch.serverId === serverId && ch.categoryId === categoryId) ch.categoryId = null;
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.post("/api/servers/:serverId/channels", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    const kind = req.body?.kind === "voice" ? "voice" : req.body?.kind === "announcement" ? "announcement" : "text";
    const rawName = String(req.body?.name || "").trim();
    const name = kind === "voice" ? rawName.slice(0, 48) : normalizeChannelName(rawName);
    if (name.length < 1) {
      res.status(400).json({ error: "Channel name is required." });
      return;
    }
    const smartMode = ["gaming", "event", "lfg", "discussion"].includes(req.body?.smartMode) ? req.body.smartMode : "none";
    const topic = typeof req.body?.topic === "string" ? req.body.topic.trim().slice(0, 180) : "";
    const categoryId = typeof req.body?.categoryId === "string" && req.body.categoryId ? req.body.categoryId : null;
    if (categoryId && !store.db.categories.some((c) => c.id === categoryId && c.serverId === serverId)) {
      res.status(400).json({ error: "Category does not belong to this server." });
      return;
    }
    const isPrivate = Boolean(req.body?.isPrivate);
    const validRoleIds = new Set(ctx.roles.map((r) => r.id));
    const allowedRoleIds = Array.isArray(req.body?.allowedRoleIds) ? req.body.allowedRoleIds.filter((id) => typeof id === "string" && validRoleIds.has(id)) : [];
    const channel = {
      id: createId("ch"),
      serverId,
      categoryId,
      name,
      topic,
      kind,
      smartMode,
      smartMeta: typeof req.body?.smartMeta === "string" ? req.body.smartMeta.trim().slice(0, 60) : void 0,
      isPrivate,
      allowedRoleIds,
      overrides: [],
      position: store.db.channels.filter((c) => c.serverId === serverId && c.categoryId === categoryId).length,
      lastMessageAt: null,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.channels.push(channel);
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.status(201).json({ channel });
  });
  app.post("/api/servers/:serverId/smart-room", requireAuth, (req, res) => {
    const me = req.user;
    const serverId = String(req.params.serverId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 40) : "";
    const smartMode = ["gaming", "event", "lfg", "discussion"].includes(req.body?.mode) ? req.body.mode : "gaming";
    const createVoice = Boolean(req.body?.createVoice ?? true);
    if (!title) {
      res.status(400).json({ error: "Provide a room title." });
      return;
    }
    let smartCat = store.db.categories.find((c) => c.serverId === serverId && c.name.toLowerCase() === "smart rooms");
    if (!smartCat) {
      smartCat = {
        id: createId("cat"),
        serverId,
        name: "Smart Rooms",
        position: store.db.categories.filter((c) => c.serverId === serverId).length
      };
      store.db.categories.push(smartCat);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const textChannel = {
      id: createId("ch"),
      serverId,
      categoryId: smartCat.id,
      name: normalizeChannelName(title) || "session",
      topic: `Smart Room (${smartMode}) created by ${me.displayName}`,
      kind: "text",
      smartMode,
      smartMeta: title,
      isPrivate: false,
      allowedRoleIds: [],
      overrides: [],
      position: store.db.channels.filter((c) => c.serverId === serverId && c.categoryId === smartCat.id).length,
      lastMessageAt: null,
      createdAt: now
    };
    store.db.channels.push(textChannel);
    let voiceChannel = null;
    if (createVoice) {
      voiceChannel = {
        id: createId("ch"),
        serverId,
        categoryId: smartCat.id,
        name: `${title} Voice`,
        topic: `Voice comms for ${title}`,
        kind: "voice",
        smartMode,
        smartMeta: title,
        isPrivate: false,
        allowedRoleIds: [],
        overrides: [],
        position: textChannel.position + 1,
        lastMessageAt: null,
        createdAt: now
      };
      store.db.channels.push(voiceChannel);
    }
    const pulse = store.addPulse({
      kind: "smart_room",
      title: `${me.displayName} spun up Smart Room \u201C${title}\u201D`,
      body: `${ctx.server.name} \xB7 ${smartMode}`,
      userId: me.id,
      serverId,
      channelId: textChannel.id
    });
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    broadcastPulse(pulse);
    res.status(201).json({ textChannel, voiceChannel });
  });
  app.patch("/api/servers/:serverId/channels/:channelId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const channelId = String(req.params.channelId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    const channel = store.db.channels.find((c) => c.id === channelId && c.serverId === serverId);
    if (!channel) {
      res.status(404).json({ error: "Channel not found." });
      return;
    }
    if (typeof req.body?.name === "string") {
      const n = channel.kind === "voice" ? req.body.name.trim().slice(0, 48) : normalizeChannelName(req.body.name);
      if (n) channel.name = n;
    }
    if (typeof req.body?.topic === "string") channel.topic = req.body.topic.trim().slice(0, 180);
    if (typeof req.body?.isPrivate === "boolean") channel.isPrivate = req.body.isPrivate;
    if (req.body?.categoryId === null || typeof req.body?.categoryId === "string") {
      const nextCategoryId = req.body.categoryId || null;
      if (nextCategoryId && !store.db.categories.some((c) => c.id === nextCategoryId && c.serverId === serverId)) {
        res.status(400).json({ error: "Category does not belong to this server." });
        return;
      }
      channel.categoryId = nextCategoryId;
    }
    if (["none", "gaming", "event", "lfg", "discussion"].includes(req.body?.smartMode)) {
      channel.smartMode = req.body.smartMode;
    }
    if (Array.isArray(req.body?.allowedRoleIds)) {
      const validRoleIds = new Set(ctx.roles.map((r) => r.id));
      channel.allowedRoleIds = req.body.allowedRoleIds.filter((id) => typeof id === "string" && validRoleIds.has(id));
    }
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ channel });
  });
  app.delete("/api/servers/:serverId/channels/:channelId", requireAuth, (req, res) => {
    const serverId = String(req.params.serverId);
    const channelId = String(req.params.channelId);
    const ctx = store.getServerPermissions(serverId, req.user.id);
    if (!ctx || !ctx.perms.manageChannels) {
      res.status(403).json({ error: "You need Manage Channels permission." });
      return;
    }
    store.voiceRooms.delete(channelId);
    store.db.channels = store.db.channels.filter((c) => !(c.id === channelId && c.serverId === serverId));
    store.db.messages = store.db.messages.filter((m) => !(m.scopeType === "channel" && m.scopeId === channelId));
    store.scheduleSave();
    broadcastServerSnapshot(serverId);
    res.json({ ok: true });
  });
  app.get("/api/messages/:scopeType(channel|dm)/:scopeId", requireAuth, (req, res) => {
    const scopeType = req.params.scopeType === "dm" ? "dm" : "channel";
    const scopeId = String(req.params.scopeId);
    if (!canReadScope(req.user.id, scopeType, scopeId)) {
      res.status(403).json({ error: "You do not have access to this conversation." });
      return;
    }
    const q = String(req.query.q || "").trim().toLowerCase();
    const pinnedOnly = req.query.pinned === "true";
    const parsedLimit = Number(req.query.limit);
    const limitNum = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 200) : 80;
    let list = store.db.messages.filter((m) => m.scopeType === scopeType && m.scopeId === scopeId && !m.deleted);
    if (pinnedOnly) list = list.filter((m) => m.pinned);
    if (q) list = list.filter((m) => m.content.toLowerCase().includes(q));
    res.json({ messages: list.slice(-limitNum).map((m) => store.enrichMessage(m, req.user.id)) });
  });
  app.post("/api/messages/:scopeType(channel|dm)/:scopeId", requireAuth, messageSendLimit, (req, res) => {
    const me = req.user;
    const scopeType = req.params.scopeType === "dm" ? "dm" : "channel";
    const scopeId = String(req.params.scopeId);
    const check = store.checkMessageSendPermission(me.id, scopeType, scopeId);
    if (!check.allowed) {
      res.status(check.status).json({ error: check.error || "Forbidden." });
      return;
    }
    const content = typeof req.body?.content === "string" ? req.body.content.trim().slice(0, 4e3) : "";
    const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 6).filter((a) => Boolean(a && typeof a === "object" && typeof a.url === "string" && isValidSafeUrl(a.url))).map((a) => ({
      id: typeof a.id === "string" ? a.id : createId("att"),
      url: a.url,
      name: String(a.name || "file").slice(0, 80),
      mimeType: String(a.mimeType || "application/octet-stream"),
      size: Number(a.size || 0),
      isImage: Boolean(a.isImage),
      isAudio: Boolean(a.isAudio),
      durationSec: typeof a.durationSec === "number" ? a.durationSec : void 0
    })) : [];
    if (attachments.length > 0 && scopeType === "channel") {
      const ch = store.db.channels.find((c) => c.id === scopeId);
      const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
      if (ctx && !ctx.perms.uploadFiles) {
        res.status(403).json({ error: "You do not have permission to attach files in this channel." });
        return;
      }
    }
    for (const att of attachments) {
      if (!canReferenceUrl(me.id, att.url)) {
        res.status(403).json({ error: "You do not have permission to attach one or more referenced files." });
        return;
      }
    }
    if (!content && attachments.length === 0) {
      res.status(400).json({ error: "Message cannot be empty." });
      return;
    }
    let replyToId = null;
    let replyPreview = null;
    if (typeof req.body?.replyToId === "string" && req.body.replyToId) {
      const target = store.db.messages.find((m) => m.id === req.body.replyToId && m.scopeType === scopeType && m.scopeId === scopeId);
      if (target) {
        const targetAuthor = store.getUserById(target.authorId);
        replyToId = target.id;
        replyPreview = {
          id: target.id,
          authorId: target.authorId,
          authorName: targetAuthor?.displayName || "Unknown",
          content: target.deleted ? "Message deleted" : target.content.slice(0, 120) || "Attachment"
        };
      }
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const msg = {
      id: createId("msg"),
      scopeType,
      scopeId,
      authorId: me.id,
      content,
      attachments,
      replyToId,
      replyPreview,
      reactions: [],
      pinned: false,
      pinnedAt: null,
      pinnedBy: null,
      editedAt: null,
      deleted: false,
      createdAt: now
    };
    store.db.messages.push(msg);
    store.markScopeRead(me.id, scopeId);
    if (scopeType === "channel") {
      const ch = store.db.channels.find((c) => c.id === scopeId);
      if (ch) {
        ch.lastMessageAt = now;
        if (ch.kind === "announcement") {
          const srv = store.db.servers.find((s) => s.id === ch.serverId);
          const pulse = store.addPulse({
            kind: "announcement",
            title: `Announcement in ${srv?.name || "Community"}`,
            body: content.slice(0, 120) || "New announcement posted",
            userId: me.id,
            serverId: ch.serverId,
            channelId: ch.id
          });
          broadcastPulse(pulse);
        }
        const mentionedHandles = /* @__PURE__ */ new Set();
        for (const match of content.matchAll(/@([a-zA-Z0-9_.-]{3,24})/g)) {
          if (match[1]) mentionedHandles.add(match[1].toLowerCase());
        }
        for (const uid of check.recipients) {
          if (uid === me.id) continue;
          const recipient = store.getUserById(uid);
          if (!recipient) continue;
          const isMentioned = mentionedHandles.has(recipient.username);
          const isReply = replyPreview?.authorId === uid;
          if (isMentioned || isReply || ch.kind === "announcement") {
            const notif = store.addNotification({
              userId: uid,
              category: ch.kind === "announcement" && !isMentioned && !isReply ? "community" : "direct",
              kind: isReply ? "reply" : isMentioned ? "mention" : "announcement",
              title: isReply ? `${me.displayName} replied to you` : isMentioned ? `${me.displayName} mentioned you` : `Announcement in #${ch.name}`,
              body: content.slice(0, 90) || "Voice or file attachment",
              scopeType: "channel",
              scopeId: ch.id,
              serverId: ch.serverId
            });
            if (notif) broadcastToUsers([uid], "notification:created", notif);
          }
        }
      }
    } else {
      const conv = store.db.conversations.find((c) => c.id === scopeId);
      if (conv) {
        conv.lastMessageAt = now;
        const hasAudio = attachments.some((a) => a.isAudio);
        const preview = content ? content.slice(0, 80) : hasAudio ? "Voice message" : `Sent ${attachments.length} attachment(s)`;
        conv.lastMessagePreview = preview;
        for (const uid of conv.participantIds) {
          if (uid === me.id) continue;
          const recipient = store.getUserById(uid);
          if (!recipient || recipient.settings.notifications.mentionsOnly) continue;
          const notif = store.addNotification({
            userId: uid,
            category: "direct",
            kind: "dm",
            title: conv.isGroup ? conv.name || "Group conversation" : me.displayName,
            body: preview,
            scopeType: "dm",
            scopeId: conv.id
          });
          if (notif) broadcastToUsers([uid], "notification:created", notif);
        }
      }
    }
    store.scheduleSave();
    const enriched = store.enrichMessage(msg, me.id);
    broadcastToUsers(check.recipients, "message:created", enriched);
    res.status(201).json({ message: enriched });
  });
  app.post("/api/messages/:messageId/pin", requireAuth, (req, res) => {
    const me = req.user;
    const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
    if (!msg || msg.deleted) {
      res.status(404).json({ error: "Message not found." });
      return;
    }
    if (!canReadScope(me.id, msg.scopeType, msg.scopeId)) {
      res.status(403).json({ error: "Access denied." });
      return;
    }
    if (msg.scopeType === "channel") {
      const ch = store.db.channels.find((c) => c.id === msg.scopeId);
      const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
      if (!ctx || !ctx.perms.pinMessages && !ctx.perms.manageMessages && !ctx.perms.administrator) {
        res.status(403).json({ error: "You need Pin Messages permission." });
        return;
      }
    }
    msg.pinned = !msg.pinned;
    msg.pinnedAt = msg.pinned ? (/* @__PURE__ */ new Date()).toISOString() : null;
    msg.pinnedBy = msg.pinned ? me.id : null;
    store.scheduleSave();
    const recipients = msg.scopeType === "channel" ? store.getChannelViewerIds(msg.scopeId) : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
    const enriched = store.enrichMessage(msg, me.id);
    broadcastToUsers(recipients, "message:updated", enriched);
    res.json({ message: enriched });
  });
  app.patch("/api/messages/:messageId", requireAuth, (req, res) => {
    const me = req.user;
    const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
    if (!msg || msg.deleted) {
      res.status(404).json({ error: "Message not found." });
      return;
    }
    if (msg.authorId !== me.id) {
      res.status(403).json({ error: "You can only edit your own messages." });
      return;
    }
    const content = typeof req.body?.content === "string" ? req.body.content.trim().slice(0, 4e3) : "";
    if (!content) {
      res.status(400).json({ error: "Message content cannot be empty." });
      return;
    }
    msg.content = content;
    msg.editedAt = (/* @__PURE__ */ new Date()).toISOString();
    store.scheduleSave();
    const recipients = msg.scopeType === "channel" ? store.getChannelViewerIds(msg.scopeId) : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
    const enriched = store.enrichMessage(msg, me.id);
    broadcastToUsers(recipients, "message:updated", enriched);
    res.json({ message: enriched });
  });
  app.delete("/api/messages/:messageId", requireAuth, (req, res) => {
    const me = req.user;
    const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
    if (!msg || msg.deleted) {
      res.status(404).json({ error: "Message not found." });
      return;
    }
    let canDelete = msg.authorId === me.id;
    if (!canDelete && msg.scopeType === "channel") {
      const ch = store.db.channels.find((c) => c.id === msg.scopeId);
      const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
      if (ctx && (ctx.perms.manageMessages || ctx.perms.administrator)) canDelete = true;
    }
    if (!canDelete) {
      res.status(403).json({ error: "You do not have permission to delete this message." });
      return;
    }
    msg.deleted = true;
    msg.content = "";
    msg.attachments = [];
    msg.pinned = false;
    store.scheduleSave();
    const recipients = msg.scopeType === "channel" ? store.getChannelViewerIds(msg.scopeId) : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
    broadcastToUsers(recipients, "message:deleted", { id: msg.id, scopeType: msg.scopeType, scopeId: msg.scopeId });
    res.json({ ok: true });
  });
  app.post("/api/messages/:messageId/reactions", requireAuth, (req, res) => {
    const me = req.user;
    const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
    if (!msg || msg.deleted) {
      res.status(404).json({ error: "Message not found." });
      return;
    }
    if (!canReadScope(me.id, msg.scopeType, msg.scopeId)) {
      res.status(403).json({ error: "Access denied." });
      return;
    }
    const emoji = typeof req.body?.emoji === "string" ? req.body.emoji.trim().slice(0, 12) : "";
    if (!emoji) {
      res.status(400).json({ error: "Emoji is required." });
      return;
    }
    let reaction = msg.reactions.find((r) => r.emoji === emoji);
    if (!reaction) {
      reaction = { emoji, userIds: [me.id] };
      msg.reactions.push(reaction);
    } else if (reaction.userIds.includes(me.id)) {
      reaction.userIds = reaction.userIds.filter((id) => id !== me.id);
      if (reaction.userIds.length === 0) msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
    } else {
      reaction.userIds.push(me.id);
    }
    store.scheduleSave();
    const recipients = msg.scopeType === "channel" ? store.getChannelViewerIds(msg.scopeId) : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
    broadcastToUsers(recipients, "reaction:updated", {
      messageId: msg.id,
      scopeType: msg.scopeType,
      scopeId: msg.scopeId,
      reactions: msg.reactions
    });
    res.json({ reactions: msg.reactions });
  });
  app.post("/api/read/:scopeId", requireAuth, (req, res) => {
    const scopeId = String(req.params.scopeId);
    const isChannel = store.db.channels.some((c) => c.id === scopeId);
    const isDm = !isChannel && store.db.conversations.some((c) => c.id === scopeId);
    if (!isChannel && !isDm) {
      res.status(404).json({ error: "Channel or conversation not found." });
      return;
    }
    const scopeType = isChannel ? "channel" : "dm";
    if (!canReadScope(req.user.id, scopeType, scopeId)) {
      res.status(403).json({ error: "You do not have access to this conversation." });
      return;
    }
    res.json({ scopeId, readAt: store.markScopeRead(req.user.id, scopeId) });
  });
  app.post("/api/friends/request", requireAuth, friendRequestLimit, (req, res) => {
    const me = req.user;
    const username = typeof req.body?.username === "string" ? normalizeUsername(req.body.username) : "";
    const target = username ? store.getUserByUsername(username) : typeof req.body?.userId === "string" ? store.getUserById(req.body.userId) : void 0;
    if (!target) {
      res.status(404).json({ error: "No user found with that username." });
      return;
    }
    if (target.id === me.id) {
      res.status(400).json({ error: "You cannot send a friend request to yourself." });
      return;
    }
    if (store.isBlockedEitherWay(me.id, target.id)) {
      res.status(403).json({ error: "Cannot send a friend request to this user." });
      return;
    }
    if (!target.settings.privacy.allowFriendRequests) {
      res.status(403).json({ error: "This user is not accepting friend requests." });
      return;
    }
    const existing = store.db.friendships.find(
      (f) => f.requesterId === me.id && f.recipientId === target.id || f.requesterId === target.id && f.recipientId === me.id
    );
    if (existing) {
      if (existing.status === "accepted") {
        res.status(409).json({ error: "You are already friends." });
        return;
      }
      if (existing.requesterId === target.id) {
        existing.status = "accepted";
        existing.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        store.scheduleSave();
        broadcastToUsers([me.id, target.id], "friendship:sync", {});
        res.json({ friendship: store.buildFriendship(existing, me.id) });
        return;
      }
      res.status(409).json({ error: "Friend request already sent." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const friendship = { id: createId("fr"), requesterId: me.id, recipientId: target.id, status: "pending", createdAt: now, updatedAt: now };
    store.db.friendships.push(friendship);
    const notif = store.addNotification({
      userId: target.id,
      category: "direct",
      kind: "friend_request",
      title: "New friend request",
      body: `${me.displayName} (@${me.username}) wants to connect.`,
      scopeType: "friends"
    });
    store.scheduleSave();
    broadcastToUsers([me.id, target.id], "friendship:sync", {});
    if (notif) broadcastToUsers([target.id], "notification:created", notif);
    res.status(201).json({ friendship: store.buildFriendship(friendship, me.id) });
  });
  app.post("/api/friends/:friendshipId/accept", requireAuth, (req, res) => {
    const me = req.user;
    const f = store.db.friendships.find((item) => item.id === String(req.params.friendshipId));
    if (!f || f.recipientId !== me.id) {
      res.status(404).json({ error: "Friend request not found." });
      return;
    }
    f.status = "accepted";
    f.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    const notif = store.addNotification({
      userId: f.requesterId,
      category: "direct",
      kind: "friend_accepted",
      title: "Friend request accepted",
      body: `${me.displayName} accepted your friend request.`,
      scopeType: "friends"
    });
    store.scheduleSave();
    broadcastToUsers([f.requesterId, f.recipientId], "friendship:sync", {});
    if (notif) broadcastToUsers([f.requesterId], "notification:created", notif);
    res.json({ friendship: store.buildFriendship(f, me.id) });
  });
  app.delete("/api/friends/:friendshipId", requireAuth, (req, res) => {
    const me = req.user;
    const f = store.db.friendships.find((item) => item.id === String(req.params.friendshipId));
    if (!f || f.requesterId !== me.id && f.recipientId !== me.id) {
      res.status(404).json({ error: "Friendship not found." });
      return;
    }
    store.db.friendships = store.db.friendships.filter((item) => item.id !== f.id);
    store.scheduleSave();
    broadcastToUsers([f.requesterId, f.recipientId], "friendship:sync", {});
    res.json({ ok: true });
  });
  app.get("/api/friends", requireAuth, (req, res) => {
    const me = req.user;
    res.json({
      friendships: store.db.friendships.filter((f) => f.requesterId === me.id || f.recipientId === me.id).map((f) => store.buildFriendship(f, me.id))
    });
  });
  app.post("/api/conversations", requireAuth, conversationCreateLimit, (req, res) => {
    const me = req.user;
    const participantIdsRaw = Array.isArray(req.body?.participantIds) ? req.body.participantIds.filter((id) => typeof id === "string") : [];
    const uniqueOthers = Array.from(new Set(participantIdsRaw.filter((id) => id !== me.id)));
    if (uniqueOthers.length === 0) {
      res.status(400).json({ error: "Select at least one person to message." });
      return;
    }
    for (const oid of uniqueOthers) {
      const other = store.getUserById(oid);
      if (!other) {
        res.status(404).json({ error: "User not found." });
        return;
      }
      if (store.isBlockedEitherWay(me.id, oid)) {
        res.status(403).json({ error: "Cannot start a conversation with a blocked user." });
        return;
      }
      const isFriend = store.db.friendships.some(
        (f) => f.status === "accepted" && (f.requesterId === me.id && f.recipientId === oid || f.requesterId === oid && f.recipientId === me.id)
      );
      if (!isFriend && (!other.settings.privacy.allowDMsFromServerMembers || !store.sharesServer(me.id, oid))) {
        res.status(403).json({ error: `Cannot message @${other.username} unless you are friends or share a server.` });
        return;
      }
    }
    const isGroup = uniqueOthers.length > 1 || Boolean(req.body?.isGroup);
    const allParticipants = [me.id, ...uniqueOthers];
    if (!isGroup && uniqueOthers.length === 1) {
      const existing = store.db.conversations.find(
        (c) => !c.isGroup && c.participantIds.length === 2 && c.participantIds.includes(me.id) && c.participantIds.includes(uniqueOthers[0])
      );
      if (existing) {
        res.json({ conversation: store.buildConversation(existing, me.id) });
        return;
      }
    }
    const conv = {
      id: createId("dm"),
      isGroup,
      name: isGroup ? typeof req.body?.name === "string" && req.body.name.trim().slice(0, 60) || allParticipants.map((id) => store.getUserById(id)?.displayName).filter(Boolean).slice(0, 3).join(", ") : null,
      iconUrl: null,
      ownerId: me.id,
      participantIds: allParticipants,
      lastMessageAt: null,
      lastMessagePreview: null,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.db.conversations.push(conv);
    store.scheduleSave();
    for (const pid of allParticipants) broadcastToUsers([pid], "conversation:sync", store.buildConversation(conv, pid));
    res.status(201).json({ conversation: store.buildConversation(conv, me.id) });
  });
  app.get("/api/conversations", requireAuth, (req, res) => {
    const me = req.user;
    res.json({
      conversations: store.db.conversations.filter((c) => c.participantIds.includes(me.id)).sort((a, b) => {
        const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
        const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
        return tb - ta;
      }).map((c) => store.buildConversation(c, me.id))
    });
  });
  app.post("/api/notifications/read-all", requireAuth, (req, res) => {
    const category = typeof req.body?.category === "string" ? req.body.category : null;
    for (const n of store.db.notifications) {
      if (n.userId === req.user.id && (!category || n.category === category)) n.read = true;
    }
    store.scheduleSave();
    res.json({ ok: true });
  });
  app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
    const n = store.db.notifications.find((item) => item.id === String(req.params.id) && item.userId === req.user.id);
    if (n) {
      n.read = true;
      store.scheduleSave();
    }
    res.json({ ok: true });
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });
  httpServer.on("upgrade", (req, socket, head) => {
    if (shuttingDown) {
      socket.write(
        "HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nServer shutting down"
      );
      socket.destroy();
      return;
    }
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws") {
      const wsProto = req.headers["sec-websocket-protocol"];
      const isViteDevUpgrade = process.env.NODE_ENV !== "production" && process.env.DISABLE_HMR !== "true" && pathname === "/__vite_hmr" && (wsProto === "vite-hmr" || wsProto === "vite-ping");
      if (isViteDevUpgrade) return;
      socket.destroy();
      return;
    }
    if (!isAllowedWsOrigin(req)) {
      socket.write(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nForbidden origin"
      );
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });
  let socketIdSeq = 0;
  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const meta = socketMeta.get(client);
      if (meta && !store.isSessionHashValid(meta.tokenHash)) {
        revokeSocket(client, "Session expired or revoked");
        continue;
      }
      if (aliveSockets.get(client) === false) {
        client.terminate();
        continue;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();
  wss.on("connection", (ws, req) => {
    const socketId = `sock_${++socketIdSeq}`;
    let boundUserId = null;
    let boundTokenHash = null;
    let authAttempts = 0;
    let authTimer = null;
    aliveSockets.set(ws, true);
    ws.on("pong", () => {
      aliveSockets.set(ws, true);
    });
    const notifyThrottled = (eventName) => {
      if (wsErrorNoticeLimiter.check(`err:${socketId}`).allowed) {
        sendWs(ws, "error", { error: `Rate limit exceeded for "${eventName}". Please slow down.` });
      }
    };
    const bindUser = (user, tokenHash) => {
      if (boundUserId || revokedSockets.has(ws)) return;
      boundUserId = user.id;
      boundTokenHash = tokenHash;
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      socketMeta.set(ws, { userId: user.id, tokenHash });
      let userSet = socketsByUser.get(user.id);
      if (!userSet) {
        userSet = /* @__PURE__ */ new Set();
        socketsByUser.set(user.id, userSet);
      }
      userSet.add(ws);
      let sessionSet = socketsBySessionHash.get(tokenHash);
      if (!sessionSet) {
        sessionSet = /* @__PURE__ */ new Set();
        socketsBySessionHash.set(tokenHash, sessionSet);
      }
      sessionSet.add(ws);
      const becameOnline = store.markSocketConnected(user.id);
      sendWs(ws, "ready", { userId: user.id });
      if (becameOnline) broadcastPresence(user);
    };
    const { token } = extractToken(req);
    if (token) {
      const user = store.resolveSession(token);
      if (user) bindUser(user, sha256(token));
    }
    if (!boundUserId) {
      authTimer = setTimeout(() => {
        if (!boundUserId) ws.close(4001, "Unauthorized");
      }, 5e3);
      authTimer.unref?.();
    }
    ws.on("message", (raw) => {
      if (revokedSockets.has(ws)) return;
      const hardCap = wsSocketHardCapLimiter.check(`hard:${socketId}`);
      if (!hardCap.allowed) {
        ws.close(1008, "Rate limit exceeded");
        return;
      }
      if (!wsSocketFrameLimiter.check(`frame:${socketId}`).allowed) {
        notifyThrottled("messages");
        return;
      }
      try {
        const data = JSON.parse(String(raw));
        if (data.event === "auth" && !boundUserId) {
          authAttempts += 1;
          if (authAttempts > WS_MAX_AUTH_ATTEMPTS) {
            ws.close(4001, "Unauthorized");
            return;
          }
          const rawAuthToken = typeof data.payload?.token === "string" ? data.payload.token : "";
          const user2 = store.resolveSession(rawAuthToken);
          if (!user2) {
            ws.close(4001, "Unauthorized");
            return;
          }
          bindUser(user2, sha256(rawAuthToken));
          return;
        }
        if (!boundUserId || !boundTokenHash) return;
        if (!store.isSessionHashValid(boundTokenHash)) {
          revokeSocket(ws, "Session expired or revoked");
          return;
        }
        const user = store.getUserById(boundUserId);
        if (!user) {
          revokeSocket(ws, "Session expired or revoked");
          return;
        }
        if (data.event === "typing") {
          if (!wsTypingLimiter.check(`typing:${user.id}`).allowed) {
            notifyThrottled("typing");
            return;
          }
          const scopeType = data.payload?.scopeType === "dm" ? "dm" : "channel";
          const scopeId = typeof data.payload?.scopeId === "string" ? data.payload.scopeId : "";
          const active = Boolean(data.payload?.active);
          if (!scopeId || !canReadScope(user.id, scopeType, scopeId)) return;
          if (active) {
            const cooldownKey = `${user.id}:${scopeId}`;
            const now = Date.now();
            const lastAt = wsTypingActiveCooldown.get(cooldownKey) || 0;
            if (now - lastAt < 1e3) return;
            if (wsTypingActiveCooldown.size > 1e4) wsTypingActiveCooldown.clear();
            wsTypingActiveCooldown.set(cooldownKey, now);
          } else {
            wsTypingActiveCooldown.delete(`${user.id}:${scopeId}`);
          }
          const recipients = scopeType === "channel" ? store.getChannelViewerIds(scopeId) : store.db.conversations.find((c) => c.id === scopeId)?.participantIds || [];
          broadcastToUsers(
            recipients.filter((id) => id !== user.id),
            "typing",
            { scopeType, scopeId, userId: user.id, displayName: user.displayName, active }
          );
        }
        if (data.event === "voice:join") {
          if (!wsVoiceJoinLimiter.check(`vjoin:${user.id}`).allowed) {
            notifyThrottled("voice:join");
            return;
          }
          const channelId = typeof data.payload?.channelId === "string" ? data.payload.channelId : "";
          const ch = store.db.channels.find((c) => c.id === channelId && c.kind === "voice");
          if (!ch) return;
          const ctx = store.getServerPermissions(ch.serverId, user.id);
          if (!ctx || !ctx.member || !canViewChannel(user.id, ctx.server, ch, ctx.roles, ctx.member) || !ctx.perms.connectVoice) {
            sendWs(ws, "voice:error", { error: "You do not have permission to join this voice room." });
            return;
          }
          const prevLeft = store.leaveAllVoiceRooms(user.id);
          for (const oldCid of prevLeft) broadcastVoiceChannel(oldCid);
          const joined = store.joinVoiceRoom(user, channelId, ch.serverId);
          broadcastVoiceChannel(channelId);
          const existingPeers = store.getVoiceParticipants(channelId).filter((p) => p.userId !== user.id);
          sendWs(ws, "voice:peers", { channelId, peers: existingPeers });
          const pulse = store.addPulse({
            kind: "voice",
            title: `${user.displayName} joined voice in ${ctx.server.name}`,
            body: ch.name,
            userId: user.id,
            serverId: ch.serverId,
            channelId: ch.id
          });
          broadcastPulse(pulse);
          void joined;
        }
        if (data.event === "voice:leave") {
          if (!wsVoiceLeaveLimiter.check(`vleave:${user.id}`).allowed) {
            notifyThrottled("voice:leave");
            return;
          }
          const left = store.leaveAllVoiceRooms(user.id);
          for (const cid of left) broadcastVoiceChannel(cid);
        }
        if (data.event === "voice:state") {
          if (!wsVoiceStateLimiter.check(`vstate:${user.id}`).allowed) {
            notifyThrottled("voice:state");
            return;
          }
          const channelId = typeof data.payload?.channelId === "string" ? data.payload.channelId : "";
          if (!channelId) return;
          const room = store.voiceRooms.get(channelId);
          if (!room || !room.has(user.id)) return;
          const ch = store.db.channels.find((c) => c.id === channelId && c.kind === "voice");
          if (!ch) return;
          let nextSharingScreen = typeof data.payload?.sharingScreen === "boolean" ? data.payload.sharingScreen : void 0;
          if (nextSharingScreen === true) {
            const ctx = store.getServerPermissions(ch.serverId, user.id);
            if (!ctx || !ctx.member || !canViewChannel(user.id, ctx.server, ch, ctx.roles, ctx.member) || !ctx.perms.shareScreen) {
              sendWs(ws, "voice:error", {
                code: "share_screen_forbidden",
                channelId,
                error: "You do not have permission to share your screen in this voice room."
              });
              nextSharingScreen = false;
            }
          }
          const updated = store.updateVoiceParticipant(user.id, channelId, {
            muted: typeof data.payload?.muted === "boolean" ? data.payload.muted : void 0,
            deafened: typeof data.payload?.deafened === "boolean" ? data.payload.deafened : void 0,
            sharingScreen: nextSharingScreen,
            speaking: typeof data.payload?.speaking === "boolean" ? data.payload.speaking : void 0
          });
          if (updated) broadcastVoiceChannel(channelId);
        }
        if (data.event === "voice:signal") {
          if (!wsVoiceSignalLimiter.check(`vsig:${user.id}`).allowed) {
            notifyThrottled("voice:signal");
            return;
          }
          const channelId = typeof data.payload?.channelId === "string" ? data.payload.channelId : "";
          const targetUserId = typeof data.payload?.targetUserId === "string" ? data.payload.targetUserId : "";
          const signal = data.payload?.signal;
          if (!channelId || !targetUserId || !signal || typeof signal !== "object") return;
          if (JSON.stringify(signal).length > WS_MAX_SIGNAL_BYTES) return;
          const room = store.voiceRooms.get(channelId);
          if (!room || !room.has(user.id) || !room.has(targetUserId)) return;
          broadcastToUsers([targetUserId], "voice:signal", {
            channelId,
            fromUserId: user.id,
            signal
          });
        }
        if (data.event === "ping") {
          if (!wsPingLimiter.check(`ping:${socketId}`).allowed) {
            notifyThrottled("ping");
            return;
          }
          sendWs(ws, "pong", { t: Date.now() });
        }
      } catch {
      }
    });
    ws.on("error", (err) => {
      const code = err?.code;
      if (code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") return;
      try {
        ws.terminate();
      } catch {
      }
    });
    ws.on("close", () => {
      if (authTimer) clearTimeout(authTimer);
      wsSocketFrameLimiter.delete(`frame:${socketId}`);
      wsSocketHardCapLimiter.delete(`hard:${socketId}`);
      wsPingLimiter.delete(`ping:${socketId}`);
      wsErrorNoticeLimiter.delete(`err:${socketId}`);
      detachSocket(ws);
    });
  });
  const close = (closeOptions = {}) => {
    if (closePromise) return closePromise;
    shuttingDown = true;
    const graceMs = Math.max(0, closeOptions.graceMs ?? shutdownGraceMs);
    const shouldFlush = closeOptions.flush !== false;
    closePromise = (async () => {
      clearInterval(heartbeatTimer);
      for (const timer of revokeTimers) clearTimeout(timer);
      revokeTimers.clear();
      limiters.disposeAll();
      wsTypingActiveCooldown.clear();
      const httpClosed = new Promise((resolve) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        const forceTimer = setTimeout(() => {
          httpServer.closeAllConnections?.();
          resolve();
        }, Math.max(graceMs + 500, 1500));
        forceTimer.unref?.();
        httpServer.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
        httpServer.closeIdleConnections?.();
      });
      const openClients = Array.from(wss.clients);
      if (openClients.length > 0) {
        const wsDrain = Promise.all(
          openClients.map(
            (client) => new Promise((resolve) => {
              if (client.readyState === WebSocket.CLOSED) {
                resolve();
                return;
              }
              const finish = () => {
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(() => {
                if (client.readyState !== WebSocket.CLOSED) {
                  try {
                    client.terminate();
                  } catch {
                  }
                }
                resolve();
              }, graceMs);
              timer.unref?.();
              client.once("close", finish);
              try {
                client.close(1001, "Server shutting down");
              } catch {
                try {
                  client.terminate();
                } catch {
                }
                finish();
              }
            })
          )
        );
        await wsDrain;
      }
      await new Promise((resolve) => wss.close(() => resolve()));
      await httpClosed;
      if (shouldFlush && store.hasPendingChanges()) {
        const result = store.flushSync();
        lastFlushOk = result.ok;
      } else {
        store.cancelScheduledSave();
      }
    })();
    return closePromise;
  };
  return {
    app,
    httpServer,
    wss,
    store,
    close,
    isShuttingDown: () => shuttingDown,
    wasLastFlushOk: () => lastFlushOk
  };
}
async function start() {
  const { app, httpServer, store, close, wasLastFlushOk } = createEmberServer();
  if (process.env.NODE_ENV === "production") {
    const distDir = path2.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const enableHmr = process.env.DISABLE_HMR !== "true";
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? { server: httpServer, path: "/__vite_hmr" } : false
      },
      appType: "spa"
    });
    if (!enableHmr) {
      app.get("/@vite/client", async (_req, res, next) => {
        try {
          const result = await vite.transformRequest("/@vite/client");
          if (!result?.code) {
            next();
            return;
          }
          const patched = result.code.replace(
            "await wsTransport.connect(handlers);",
            "return;"
          );
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  }
  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(PORT, "0.0.0.0", () => {
      httpServer.off("error", reject);
      console.log(`EMBER server listening on http://localhost:${PORT}`);
      resolve();
    });
  });
  let shutdownStarted = false;
  const shutdown = (signal) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    console.log(`[EMBER server] Received ${signal}. Starting graceful shutdown...`);
    const forcedExit = setTimeout(() => {
      console.error("[EMBER server] Graceful shutdown timed out; forcing exit.");
      if (store.hasPendingChanges()) store.flushSync();
      process.exit(1);
    }, 1e4);
    forcedExit.unref?.();
    close({ flush: true }).then(() => {
      clearTimeout(forcedExit);
      let exitCode = wasLastFlushOk() ? 0 : 1;
      if (store.hasPendingChanges()) {
        const finalFlush = store.flushSync();
        if (!finalFlush.ok) exitCode = 1;
      }
      console.log(`[EMBER server] Graceful shutdown complete (exit ${exitCode}).`);
      process.exit(exitCode);
    }).catch((err) => {
      clearTimeout(forcedExit);
      console.error("[EMBER server] Error during graceful shutdown:", err instanceof Error ? err.message : "Unknown error");
      if (store.hasPendingChanges()) store.flushSync();
      process.exit(1);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
var isMainModule = Boolean(process.argv[1]) && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule && process.env.EMBER_NO_AUTOSTART !== "1") {
  start().catch((err) => {
    if (err instanceof StoreLoadError) {
      console.error(`[EMBER server] Startup aborted: ${err.message}`);
    } else {
      console.error("Failed to start EMBER server:", err instanceof Error ? err.message : err);
    }
    process.exit(1);
  });
}
export {
  createEmberServer
};
