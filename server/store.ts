import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthUser,
  BootstrapPayload,
  Category,
  Channel,
  DirectConversation,
  Friendship,
  GameActivity,
  GamingParty,
  Message,
  NotificationCategory,
  NotificationItem,
  PresenceStatus,
  PublicUser,
  PulseItem,
  Role,
  Server,
  ServerInvite,
  ServerMember,
  ServerSnapshot,
  UserReport,
  UserSettings,
  VoiceParticipant,
} from '../src/types/ember.ts';
import {
  ADMIN_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
} from '../src/types/ember.ts';
import {
  canSendInChannel,
  canViewChannel,
  computeMemberPermissions,
} from '../src/lib/permissions.ts';

export interface StoredUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  status: PresenceStatus;
  gameActivity: GameActivity | null;
  passwordHash: string;
  passwordSalt: string;
  settings: UserSettings;
  blockedUserIds: string[];
  createdAt: string;
  activeBusinessWorkspaceId?: string | null;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StoredResetToken {
  email: string;
  codeHash: string;
  salt?: string;
  attempts?: number;
  expiresAt: string;
  used: boolean;
}

export interface StoredUpload {
  filename: string;
  uploaderId: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface BusinessWorkspace {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  onboardingCompletedAt?: string | null;
}

export interface BusinessWorkspaceMember {
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
}

export interface BusinessWorkspaceInvite { id: string; workspaceId: string; email: string; role: 'admin' | 'member'; tokenHash: string; invitedBy: string; createdAt: string; expiresAt: string; acceptedAt: string | null; }

export interface StoredBusinessProject {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description: string;
  type: string;
  status: 'active' | 'paused' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export interface StoredBusinessGoal {
  id: string;
  workspaceId: string;
  projectId: string;
  createdBy: string;
  title: string;
  target: number;
  currency: string;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredBusinessSalesDataset {
  workspaceId: string;
  projectId?: string;
  importedBy: string;
  filename: string;
  importedAt: string;
  rows: Array<{ orderId: string; date: string; total: number; currency: string; product?: string; cost?: number; expenses?: number }>;
}

export interface StoredBusinessWebsiteDraft {
  workspaceId: string;
  projectId?: string;
  updatedBy: string;
  updatedAt: string;
  draft: Record<string, unknown>;
  publishedSlug?: string;
  publishedHtml?: string;
  publishedDraft?: Record<string, unknown>;
  publishedAt?: string;
  publishedBy?: string;
}

export interface StoredBusinessAIConversation {
  workspaceId: string;
  projectId: string | null;
  messages: Array<{ role: 'user' | 'model'; content: string }>;
  updatedAt: string;
}

export interface StoredBusinessMarketingDraft {
  workspaceId: string;
  projectId: string | null;
  updatedBy: string;
  updatedAt: string;
  draft: Record<string, unknown>;
}

export interface StoredBusinessSubscription {
  workspaceId: string;
  userId: string;
  paypalSubscriptionId: string;
  plan: 'pro' | 'business';
  status: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED' | 'EXPIRED' | 'APPROVAL_PENDING' | 'SUPERSEDED';
  payerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredBusinessIntegration {
  workspaceId: string;
  projectId?: string;
  provider: 'shopify' | 'woocommerce';
  storeUrl: string;
  encryptedCredentials: string;
  connectedAt: string;
  lastTestedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncCount: number;
}

export interface StoredBusinessOrder {
  id: string;
  workspaceId: string;
  siteSlug: string;
  customer: { name: string; email: string; phone: string; address: string; note: string };
  items: Array<{ productName: string; quantity: number; priceLabel: string }>;
  status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface StoredBusinessAIRecommendation {
  id: string;
  title: string;
  evidence: string;
  recommendation: string;
  nextAction: string;
  actionType: 'draft_campaign' | 'edit_website_copy' | 'review_orders' | 'review_stock' | 'prepare_checklist';
  actionPayload: { task: string; product?: string; draftTitle?: string; draftBody?: string; cta?: string; audience?: string; channel?: 'instagram' | 'facebook' | 'google' | 'tiktok' };
  metric: string;
  confidence: 'low' | 'medium' | 'high';
  status: 'pending' | 'approved' | 'dismissed' | 'prepared';
  generatedAt: string;
  preparedAt?: string;
  decidedAt?: string;
  decidedBy?: string;
}

export interface StoredBusinessAutomation {
  workspaceId: string;
  projectId?: string;
  weeklySummaryEnabled: boolean;
  updatedAt: string;
  actionDecisions?: Record<string, { status: 'approved' | 'dismissed'; decidedBy: string; decidedAt: string }>;
  aiRecommendation?: StoredBusinessAIRecommendation;
  lastRun: null | { ranAt: string; periodStart: string; periodEnd: string; currency: string; revenue: number; orders: number; averageOrderValue: number; topProduct: string | null; topProductRevenue: number; actions?: Array<{ id: string; title: string; evidence: string; recommendation: string; confidence: 'low' | 'medium' | 'high' }> };
}

export interface DatabaseSchema {
  version: number;
  users: StoredUser[];
  sessions: StoredSession[];
  resetTokens: StoredResetToken[];
  uploads: StoredUpload[];
  servers: Server[];
  categories: Category[];
  channels: Channel[];
  roles: Role[];
  members: ServerMember[];
  invites: ServerInvite[];
  messages: Message[];
  friendships: Friendship[];
  conversations: DirectConversation[];
  notifications: NotificationItem[];
  readStates: Record<string, Record<string, string>>;
  parties: GamingParty[];
  pulse: PulseItem[];
  reports: UserReport[];
  businessWorkspaces: BusinessWorkspace[];
  businessWorkspaceMembers: BusinessWorkspaceMember[];
  businessWorkspaceInvites: BusinessWorkspaceInvite[];
  businessProjects: StoredBusinessProject[];
  businessGoals: StoredBusinessGoal[];
  businessSales: StoredBusinessSalesDataset[];
  businessAutomations: StoredBusinessAutomation[];
  businessWebsiteDrafts: StoredBusinessWebsiteDraft[];
  businessOrders: StoredBusinessOrder[];
  businessIntegrations: StoredBusinessIntegration[];
  businessSubscriptions: StoredBusinessSubscription[];
  businessAiConversations: StoredBusinessAIConversation[];
  businessMarketingDrafts: StoredBusinessMarketingDraft[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'ember-store.json');

export function ensureDirectories(dataDir: string = DATA_DIR): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.resolve(dataDir, 'uploads'), { recursive: true });
}

export function defaultUserSettings(): UserSettings {
  return {
    privacy: {
      allowFriendRequests: true,
      allowDMsFromServerMembers: true,
      showOnlineStatus: true,
      showGameActivity: true,
    },
    notifications: {
      desktopEnabled: true,
      soundEnabled: true,
      mentionsOnly: false,
      muteAll: false,
      muteDirect: false,
      muteGaming: false,
      muteCommunity: false,
    },
    appearance: {
      theme: 'dark',
      density: 'comfortable',
      fontScale: 'md',
      accentPreset: 'crimson',
      reducedMotion: false,
    },
    favoriteServerIds: [],
    shortcuts: [],
  };
}

function emptyDb(): DatabaseSchema {
  return {
    version: 8,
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
    reports: [],
    businessWorkspaces: [],
    businessWorkspaceMembers: [],
    businessWorkspaceInvites: [],
    businessProjects: [],
    businessGoals: [],
    businessSales: [],
    businessAutomations: [],
    businessWebsiteDrafts: [],
    businessOrders: [],
    businessIntegrations: [],
    businessSubscriptions: [],
    businessAiConversations: [],
    businessMarketingDrafts: [],
  };
}

export function createId(prefix = ''): string {
  const raw = crypto.randomBytes(9).toString('base64url');
  return prefix ? `${prefix}_${raw}` : raw;
}

export function createInviteCode(): string {
  return crypto.randomBytes(5).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
}

export function hashPassword(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashResetCode(code: string, saltHex?: string): { codeHash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  return { codeHash: sha256(`${salt}:${code}`), salt };
}

export function verifyResetCode(code: string, record: StoredResetToken): boolean {
  const candidateHex = record.salt ? sha256(`${record.salt}:${code}`) : sha256(code);
  const candidate = Buffer.from(candidateHex, 'hex');
  const expected = Buffer.from(record.codeHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

const UPLOAD_FILENAME_RE = /^[a-f0-9-]{36}\.[a-z0-9]+$/i;

export function extractUploadFilename(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string' || !url.startsWith('/api/uploads/')) return null;
  const raw = url.slice('/api/uploads/'.length).split('?')[0].split('#')[0];
  return UPLOAD_FILENAME_RE.test(raw) ? raw : null;
}

export function isValidSafeUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  if (url.startsWith('/api/uploads/')) return /^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(url);
  if (url.startsWith('/src/assets/images/')) return /^\/src\/assets\/images\/[a-zA-Z0-9._-]+$/.test(url);
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
}

export function normalizeChannelName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 48);
}

export class StoreLoadError extends Error {
  public readonly code: string;
  public readonly filePath: string;

  constructor(message: string, code: string, filePath: string) {
    super(message);
    this.name = 'StoreLoadError';
    this.code = code;
    this.filePath = filePath;
  }
}

export interface FlushResult {
  ok: boolean;
  error?: Error;
}

export interface StoreHealthStatus {
  ready: boolean;
  hasPendingChanges: boolean;
  lastSavedAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  backupAvailable: boolean;
}

export interface EmberStoreOptions {
  backupIntervalMs?: number;
  onFlush?: () => Promise<void>;
  saveUploadBlob?: (filename: string, content: Uint8Array) => Promise<void>;
  loadUploadBlob?: (filename: string) => Promise<Uint8Array | null>;
}

const REQUIRED_CORE_ARRAYS = [
  'users',
  'sessions',
  'resetTokens',
  'servers',
  'categories',
  'channels',
  'roles',
  'members',
  'invites',
  'messages',
  'friendships',
  'conversations',
  'notifications',
] as const;

const OPTIONAL_ARRAYS = ['uploads', 'parties', 'pulse', 'reports', 'businessWorkspaces', 'businessWorkspaceMembers', 'businessWorkspaceInvites', 'businessProjects', 'businessGoals', 'businessSales', 'businessAutomations', 'businessWebsiteDrafts', 'businessOrders', 'businessIntegrations', 'businessSubscriptions', 'businessAiConversations', 'businessMarketingDrafts'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function validateDatabaseSchema(parsed: unknown): {
  valid: boolean;
  reason?: string;
} {
  if (!isPlainObject(parsed)) {
    return { valid: false, reason: 'Database root must be a JSON object.' };
  }
  if (parsed.version !== undefined && (typeof parsed.version !== 'number' || !Number.isFinite(parsed.version))) {
    return { valid: false, reason: 'Field "version" must be a finite number.' };
  }
  if (!('users' in parsed) || !Array.isArray(parsed.users)) {
    return { valid: false, reason: 'Required array field "users" is missing or invalid.' };
  }
  for (const key of REQUIRED_CORE_ARRAYS) {
    if (key in parsed && !Array.isArray(parsed[key])) {
      return { valid: false, reason: `Field "${key}" must be an array.` };
    }
  }
  for (const key of OPTIONAL_ARRAYS) {
    if (key in parsed && parsed[key] !== undefined && !Array.isArray(parsed[key])) {
      return { valid: false, reason: `Field "${key}" must be an array when present.` };
    }
  }
  if ('readStates' in parsed && parsed.readStates !== undefined && !isPlainObject(parsed.readStates)) {
    return { valid: false, reason: 'Field "readStates" must be an object when present.' };
  }
  return { valid: true };
}

function normalizeParsedDb(parsed: Record<string, unknown>): DatabaseSchema {
  return {
    ...emptyDb(),
    ...(parsed as Partial<DatabaseSchema>),
    readStates: isPlainObject(parsed.readStates) ? (parsed.readStates as Record<string, Record<string, string>>) : {},
    uploads: Array.isArray(parsed.uploads) ? (parsed.uploads as StoredUpload[]) : [],
    parties: Array.isArray(parsed.parties) ? (parsed.parties as GamingParty[]) : [],
    pulse: Array.isArray(parsed.pulse) ? (parsed.pulse as PulseItem[]) : [],
    reports: Array.isArray(parsed.reports) ? (parsed.reports as UserReport[]) : [],
    businessWorkspaces: Array.isArray(parsed.businessWorkspaces) ? (parsed.businessWorkspaces as BusinessWorkspace[]) : [],
    businessWorkspaceMembers: Array.isArray(parsed.businessWorkspaceMembers) ? (parsed.businessWorkspaceMembers as BusinessWorkspaceMember[]) : [],
    businessWorkspaceInvites: Array.isArray(parsed.businessWorkspaceInvites) ? (parsed.businessWorkspaceInvites as BusinessWorkspaceInvite[]) : [],
    businessSales: Array.isArray(parsed.businessSales) ? (parsed.businessSales as StoredBusinessSalesDataset[]) : [],
    businessAutomations: Array.isArray(parsed.businessAutomations) ? (parsed.businessAutomations as StoredBusinessAutomation[]) : [],
    businessWebsiteDrafts: Array.isArray(parsed.businessWebsiteDrafts) ? (parsed.businessWebsiteDrafts as StoredBusinessWebsiteDraft[]) : [],
    businessOrders: Array.isArray(parsed.businessOrders) ? (parsed.businessOrders as StoredBusinessOrder[]) : [],
    businessIntegrations: Array.isArray(parsed.businessIntegrations) ? (parsed.businessIntegrations as StoredBusinessIntegration[]) : [],
    businessSubscriptions: Array.isArray(parsed.businessSubscriptions) ? (parsed.businessSubscriptions as StoredBusinessSubscription[]) : [],
    businessAiConversations: Array.isArray(parsed.businessAiConversations) ? (parsed.businessAiConversations as StoredBusinessAIConversation[]) : [],
    businessMarketingDrafts: Array.isArray(parsed.businessMarketingDrafts) ? (parsed.businessMarketingDrafts as StoredBusinessMarketingDraft[]) : [],
  };
}

function fsyncDirectoryBestEffort(dirPath: string): void {
  let fd: number | null = null;
  try {
    fd = fs.openSync(dirPath, 'r');
    fs.fsyncSync(fd);
  } catch {
    // Some filesystems/platforms disallow fsync on directories.
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function writeFileAtomically(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const uniqueTmp = `${targetPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const expectedBytes = Buffer.byteLength(content, 'utf-8');
  let fd: number | null = null;
  try {
    fd = fs.openSync(uniqueTmp, 'w', 0o600);
    fs.writeFileSync(fd, content, 'utf-8');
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
        // ignore close error
      }
    }
    try {
      if (fs.existsSync(uniqueTmp)) fs.unlinkSync(uniqueTmp);
    } catch {
      // ignore temp cleanup error
    }
    throw err;
  }
}

function readAndValidateStoreFile(filePath: string): DatabaseSchema {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code || 'READ_ERROR';
    throw new StoreLoadError(
      `Failed to read EMBER database file (${code}). Refusing to start with empty data.`,
      code,
      filePath
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new StoreLoadError(
      'EMBER database file contains invalid JSON. Original file has been preserved.',
      'INVALID_JSON',
      filePath
    );
  }

  const check = validateDatabaseSchema(parsed);
  if (!check.valid) {
    throw new StoreLoadError(
      `EMBER database schema validation failed: ${check.reason} Original file has been preserved.`,
      'INVALID_SCHEMA',
      filePath
    );
  }

  return normalizeParsedDb(parsed as Record<string, unknown>);
}

function safeErrorCode(err: unknown): string {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (typeof code === 'string' && code) return code;
  if (err instanceof Error && err.name) return err.name;
  return 'UNKNOWN_ERROR';
}

export class EmberStore {
  public readonly dataDir: string;
  public readonly uploadsDir: string;
  public readonly backupsDir: string;
  public readonly backupFile: string;
  private readonly dbFile: string;
  private readonly backupIntervalMs: number;
  private readonly onFlush?: () => Promise<void>;
  private readonly saveUploadBlob?: (filename: string, content: Uint8Array) => Promise<void>;
  private readonly loadUploadBlobFn?: (filename: string) => Promise<Uint8Array | null>;
  private externalPersistenceQueue: Promise<void> = Promise.resolve();
  private externalPersistenceError: Error | null = null;
  public db: DatabaseSchema;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingChanges = false;
  private lastSavedAt: string | null = null;
  private lastBackupAtMs = 0;
  private lastPersistError: string | null = null;
  private consecutivePersistFailures = 0;
  private onlineUserCounts: Map<string, number> = new Map();
  // Live voice room state (channelId -> Map<userId, VoiceParticipant>)
  public voiceRooms: Map<string, Map<string, VoiceParticipant>> = new Map();

  constructor(dataDir?: string, options: EmberStoreOptions = {}) {
    this.dataDir = path.resolve(dataDir || process.env.EMBER_DATA_DIR || DATA_DIR);
    this.uploadsDir = path.resolve(this.dataDir, 'uploads');
    this.backupsDir = path.resolve(this.dataDir, 'backups');
    this.dbFile = path.resolve(this.dataDir, 'ember-store.json');
    this.backupFile = path.resolve(this.backupsDir, 'ember-store.bak.json');
    this.backupIntervalMs = Math.max(0, options.backupIntervalMs ?? 60_000);
    this.onFlush = options.onFlush;
    this.saveUploadBlob = options.saveUploadBlob;
    this.loadUploadBlobFn = options.loadUploadBlob;
    ensureDirectories(this.dataDir);
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.db = this.load();
    this.migrate();
    this.pruneExpired();
  }

  public static restoreFromBackup(dataDir?: string): {
    restoredFrom: string;
    preservedCorruptPath: string | null;
  } {
    const resolvedDir = path.resolve(dataDir || process.env.EMBER_DATA_DIR || DATA_DIR);
    const dbFile = path.resolve(resolvedDir, 'ember-store.json');
    const backupsDir = path.resolve(resolvedDir, 'backups');
    const backupFile = path.resolve(backupsDir, 'ember-store.bak.json');

    if (!fs.existsSync(backupFile)) {
      throw new StoreLoadError(
        'No backup database file found for recovery.',
        'BACKUP_MISSING',
        backupFile
      );
    }

    const validatedBackup = readAndValidateStoreFile(backupFile);
    let preservedCorruptPath: string | null = null;

    if (fs.existsSync(dbFile)) {
      fs.mkdirSync(backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      preservedCorruptPath = path.resolve(backupsDir, `ember-store.corrupt-${stamp}.json`);
      fs.copyFileSync(dbFile, preservedCorruptPath);
    }

    writeFileAtomically(dbFile, JSON.stringify(validatedBackup));
    return { restoredFrom: backupFile, preservedCorruptPath };
  }

  private load(): DatabaseSchema {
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

  private migrate(): void {
    const defaults = defaultUserSettings();
    if (!Array.isArray(this.db.uploads)) this.db.uploads = [];
    for (const u of this.db.users) {
      if (u.gameActivity === undefined) u.gameActivity = null;
      u.settings = {
        privacy: { ...defaults.privacy, ...(u.settings?.privacy || {}) },
        notifications: { ...defaults.notifications, ...(u.settings?.notifications || {}) },
        appearance: { ...defaults.appearance, ...(u.settings?.appearance || {}) },
        favoriteServerIds: Array.isArray(u.settings?.favoriteServerIds) ? u.settings.favoriteServerIds : [],
        shortcuts: Array.isArray(u.settings?.shortcuts) ? u.settings.shortcuts : [],
      };
    }
    for (const s of this.db.servers) {
      if (typeof s.isPublic !== 'boolean') s.isPublic = Boolean(s.isDiscoverable);
      if (!s.category) s.category = 'Gaming';
      if (!Array.isArray(s.tags)) s.tags = [];
    }
    for (const c of this.db.channels) {
      if (!c.smartMode) c.smartMode = 'none';
      if (!c.kind) c.kind = 'text';
    }
    for (const m of this.db.messages) {
      if (typeof m.pinned !== 'boolean') m.pinned = false;
      if (m.pinnedAt === undefined) m.pinnedAt = null;
      if (m.pinnedBy === undefined) m.pinnedBy = null;
    }
    for (const r of this.db.roles) {
      const base = r.permissions?.administrator ? ADMIN_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
      r.permissions = { ...base, ...r.permissions };
    }
    for (const n of this.db.notifications) {
      if (!n.category) {
        n.category =
          n.kind === 'dm' || n.kind === 'mention' || n.kind === 'reply' || n.kind === 'friend_request' || n.kind === 'friend_accepted'
            ? 'direct'
            : n.kind === 'party_invite' || n.kind === 'voice_join'
              ? 'gaming'
              : 'community';
      }
    }
    if (!Array.isArray(this.db.businessWorkspaces)) this.db.businessWorkspaces = [];
    if (!Array.isArray(this.db.businessWorkspaceMembers)) this.db.businessWorkspaceMembers = [];
    if (!Array.isArray(this.db.businessWorkspaceInvites)) this.db.businessWorkspaceInvites = [];
    if (!Array.isArray(this.db.businessProjects)) this.db.businessProjects = [];
    if (!Array.isArray(this.db.businessGoals)) this.db.businessGoals = [];
    if (!Array.isArray(this.db.businessSales)) this.db.businessSales = [];
    if (!Array.isArray(this.db.businessAutomations)) this.db.businessAutomations = [];
    if (!Array.isArray(this.db.businessWebsiteDrafts)) this.db.businessWebsiteDrafts = [];
    if (!Array.isArray(this.db.businessAiConversations)) this.db.businessAiConversations = [];
    if (!Array.isArray(this.db.businessMarketingDrafts)) this.db.businessMarketingDrafts = [];
    this.db.version = 8;
  }

  public createBackup(label?: string): string | null {
    if (!fs.existsSync(this.dbFile)) return null;
    // Validate the on-disk file before backing it up so a broken file never overwrites a good backup.
    const existingRaw = fs.readFileSync(this.dbFile, 'utf-8');
    const parsed = JSON.parse(existingRaw);
    const check = validateDatabaseSchema(parsed);
    if (!check.valid) {
      throw new StoreLoadError(
        `Refusing to back up invalid database file: ${check.reason}`,
        'INVALID_SCHEMA',
        this.dbFile
      );
    }

    fs.mkdirSync(this.backupsDir, { recursive: true });
    const target = label
      ? path.resolve(this.backupsDir, `ember-store.${label.replace(/[^a-zA-Z0-9._-]/g, '_')}.bak.json`)
      : this.backupFile;
    writeFileAtomically(target, existingRaw);
    if (!label) this.lastBackupAtMs = Date.now();
    return target;
  }

  public scheduleSave(): void {
    this.pendingChanges = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 150);
    this.saveTimer.unref?.();
  }

  public cancelScheduledSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  public hasPendingChanges(): boolean {
    return this.pendingChanges;
  }

  public getHealthStatus(): StoreHealthStatus {
    return {
      ready: this.consecutivePersistFailures === 0 && this.externalPersistenceError === null,
      hasPendingChanges: this.pendingChanges,
      lastSavedAt: this.lastSavedAt,
      lastError: this.externalPersistenceError?.message ?? this.lastPersistError,
      consecutiveFailures: this.consecutivePersistFailures,
      backupAvailable: fs.existsSync(this.backupFile),
    };
  }

  private queueExternalPersistence(): void {
    if (!this.onFlush) return;
    const task = this.externalPersistenceQueue.then(async () => {
      await this.onFlush!();
      this.externalPersistenceError = null;
    });
    this.externalPersistenceQueue = task.catch((error: unknown) => {
      this.externalPersistenceError = error instanceof Error ? error : new Error(String(error));
      console.error('[EMBER store] External PostgreSQL persistence failed:', this.externalPersistenceError.message);
    });
  }

  public async waitForExternalPersistence(): Promise<void> {
    await this.externalPersistenceQueue;
    if (this.externalPersistenceError) throw this.externalPersistenceError;
  }

  public async syncExternalPersistence(): Promise<void> {
    this.queueExternalPersistence();
    await this.waitForExternalPersistence();
  }

  public flushSync(options?: { forceBackup?: boolean }): FlushResult {
    this.cancelScheduledSave();
    try {
      const serialized = JSON.stringify(this.db);
      if (typeof serialized !== 'string' || serialized.length === 0) {
        throw new Error('Serialized database payload is empty.');
      }

      fs.mkdirSync(this.dataDir, { recursive: true });

      // Rotate a rolling backup from the previously committed on-disk file when due.
      if (
        fs.existsSync(this.dbFile) &&
        (options?.forceBackup || Date.now() - this.lastBackupAtMs >= this.backupIntervalMs)
      ) {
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
      this.lastSavedAt = new Date().toISOString();
      this.lastPersistError = null;
      this.consecutivePersistFailures = 0;
      this.queueExternalPersistence();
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

  private pruneExpired(): void {
    const now = Date.now();
    this.db.sessions = this.db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
    this.db.resetTokens = this.db.resetTokens.filter(
      (t) => !t.used && new Date(t.expiresAt).getTime() > now
    );
  }

  // Presence
  public markSocketConnected(userId: string): boolean {
    const prev = this.onlineUserCounts.get(userId) || 0;
    this.onlineUserCounts.set(userId, prev + 1);
    return prev === 0;
  }

  public markSocketDisconnected(userId: string): boolean {
    const prev = this.onlineUserCounts.get(userId) || 0;
    if (prev <= 1) {
      this.onlineUserCounts.delete(userId);
      return true;
    }
    this.onlineUserCounts.set(userId, prev - 1);
    return false;
  }

  public isUserConnected(userId: string): boolean {
    return (this.onlineUserCounts.get(userId) || 0) > 0;
  }

  public getEffectiveStatus(user: StoredUser): PresenceStatus {
    if (!user.settings.privacy.showOnlineStatus) return 'offline';
    if (user.status === 'offline') return 'offline';
    if (!this.isUserConnected(user.id)) return 'offline';
    return user.status;
  }

  public toPublicUser(user: StoredUser, viewerId?: string): PublicUser {
    const isSelf = viewerId === user.id;
    const effectiveStatus: PresenceStatus = isSelf ? user.status : this.getEffectiveStatus(user);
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
      createdAt: user.createdAt,
    };
  }

  public toAuthUser(user: StoredUser): AuthUser {
    return {
      ...this.toPublicUser(user, user.id),
      email: user.email,
      settings: user.settings,
      blockedUserIds: [...user.blockedUserIds],
    };
  }

  public getUserById(id: string): StoredUser | undefined {
    return this.db.users.find((u) => u.id === id);
  }

  public getUserByEmail(email: string): StoredUser | undefined {
    const normalized = email.trim().toLowerCase();
    return this.db.users.find((u) => u.email === normalized);
  }

  public getUserByUsername(username: string): StoredUser | undefined {
    const normalized = normalizeUsername(username);
    return this.db.users.find((u) => u.username === normalized);
  }

  // Sessions
  public createSession(userId: string): string {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 30);
    this.db.sessions.push({
      tokenHash: sha256(rawToken),
      userId,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    });
    this.scheduleSave();
    return rawToken;
  }

  public resolveSession(rawToken: string | null | undefined): StoredUser | null {
    if (!rawToken || typeof rawToken !== 'string') return null;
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

  public isSessionHashValid(tokenHash: string | null | undefined): boolean {
    if (!tokenHash || typeof tokenHash !== 'string') return false;
    const session = this.db.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return false;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== tokenHash);
      this.scheduleSave();
      return false;
    }
    return Boolean(this.getUserById(session.userId));
  }

  public revokeSession(rawToken: string): void {
    const hash = sha256(rawToken);
    this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== hash);
    this.scheduleSave();
  }

  public revokeAllUserSessions(userId: string, exceptToken?: string): void {
    const keepHash = exceptToken ? sha256(exceptToken) : null;
    this.db.sessions = this.db.sessions.filter(
      (s) => s.userId !== userId || (keepHash !== null && s.tokenHash === keepHash)
    );
    this.scheduleSave();
  }

  // Voice rooms (live ephemeral state)
  public joinVoiceRoom(user: StoredUser, channelId: string, serverId: string): VoiceParticipant {
    this.leaveAllVoiceRooms(user.id);
    let room = this.voiceRooms.get(channelId);
    if (!room) {
      room = new Map();
      this.voiceRooms.set(channelId, room);
    }
    const participant: VoiceParticipant = {
      userId: user.id,
      channelId,
      serverId,
      muted: false,
      deafened: false,
      sharingScreen: false,
      speaking: false,
      joinedAt: new Date().toISOString(),
    };
    room.set(user.id, participant);
    return { ...participant, user: this.toPublicUser(user) };
  }

  public leaveVoiceRoom(userId: string, channelId: string): boolean {
    const room = this.voiceRooms.get(channelId);
    if (!room) return false;
    const removed = room.delete(userId);
    if (room.size === 0) this.voiceRooms.delete(channelId);
    return removed;
  }

  public leaveAllVoiceRooms(userId: string): string[] {
    const left: string[] = [];
    for (const [channelId, room] of this.voiceRooms.entries()) {
      if (room.delete(userId)) {
        left.push(channelId);
        if (room.size === 0) this.voiceRooms.delete(channelId);
      }
    }
    return left;
  }

  public updateVoiceParticipant(
    userId: string,
    channelId: string,
    patch: Partial<Pick<VoiceParticipant, 'muted' | 'deafened' | 'sharingScreen' | 'speaking'>>
  ): VoiceParticipant | null {
    const room = this.voiceRooms.get(channelId);
    if (!room) return null;
    const p = room.get(userId);
    if (!p) return null;
    if (typeof patch.muted === 'boolean') p.muted = patch.muted;
    if (typeof patch.deafened === 'boolean') p.deafened = patch.deafened;
    if (typeof patch.sharingScreen === 'boolean') p.sharingScreen = patch.sharingScreen;
    if (typeof patch.speaking === 'boolean') p.speaking = patch.speaking;
    const u = this.getUserById(userId);
    return { ...p, user: u ? this.toPublicUser(u) : undefined };
  }

  public getVoiceParticipants(channelId: string, viewerId?: string): VoiceParticipant[] {
    const room = this.voiceRooms.get(channelId);
    if (!room) return [];
    const list: VoiceParticipant[] = [];
    for (const p of room.values()) {
      const u = this.getUserById(p.userId);
      list.push({ ...p, user: u ? this.toPublicUser(u, viewerId) : undefined });
    }
    return list;
  }

  public getVoiceStatesForUser(userId: string): Record<string, VoiceParticipant[]> {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === userId).map((m) => m.serverId)
    );
    const out: Record<string, VoiceParticipant[]> = {};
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
  public getServerMember(serverId: string, userId: string): ServerMember | undefined {
    return this.db.members.find((m) => m.serverId === serverId && m.userId === userId);
  }

  public getServerRoles(serverId: string): Role[] {
    return this.db.roles
      .filter((r) => r.serverId === serverId)
      .sort((a, b) => a.position - b.position);
  }

  public getServerPermissions(serverId: string, userId: string) {
    const server = this.db.servers.find((s) => s.id === serverId);
    if (!server) return null;
    const roles = this.getServerRoles(serverId);
    const member = this.getServerMember(serverId, userId);
    return {
      server,
      roles,
      member,
      perms: computeMemberPermissions(userId, server, roles, member),
    };
  }

  public createServerWithDefaults(
    ownerId: string,
    options: {
      name: string;
      description: string;
      iconUrl: string | null;
      template: 'community' | 'gaming' | 'blank';
      isPublic: boolean;
      category: string;
      tags: string[];
    }
  ): ServerSnapshot {
    const now = new Date().toISOString();
    const serverId = createId('srv');

    const server: Server = {
      id: serverId,
      name: options.name.trim().slice(0, 64),
      description: options.description.trim().slice(0, 280),
      iconUrl: isValidSafeUrl(options.iconUrl) ? options.iconUrl || null : null,
      bannerUrl: null,
      ownerId,
      isPublic: Boolean(options.isPublic),
      isDiscoverable: Boolean(options.isPublic),
      category: options.category.trim().slice(0, 32) || 'Gaming',
      tags: options.tags.slice(0, 5).map((t) => t.trim().toLowerCase().slice(0, 20)).filter(Boolean),
      createdAt: now,
    };

    const everyoneRole: Role = {
      id: createId('role'),
      serverId,
      name: 'Member',
      color: '#a1a1aa',
      position: 0,
      isDefault: true,
      permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
    };

    const modRole: Role = {
      id: createId('role'),
      serverId,
      name: 'Moderator',
      color: '#f87171',
      position: 10,
      isDefault: false,
      permissions: {
        ...DEFAULT_MEMBER_PERMISSIONS,
        manageChannels: true,
        manageMessages: true,
        kickMembers: true,
        pinMessages: true,
        manageModeration: true,
      },
    };

    const adminRole: Role = {
      id: createId('role'),
      serverId,
      name: 'Admin',
      color: '#dc2626',
      position: 20,
      isDefault: false,
      permissions: { ...ADMIN_PERMISSIONS },
    };

    this.db.servers.push(server);
    this.db.roles.push(everyoneRole, modRole, adminRole);

    const ownerMember: ServerMember = {
      userId: ownerId,
      serverId,
      roleIds: [adminRole.id],
      nickname: null,
      joinedAt: now,
    };
    this.db.members.push(ownerMember);

    const categories: Category[] = [];
    const channels: Channel[] = [];

    if (options.template === 'gaming') {
      const catInfo: Category = { id: createId('cat'), serverId, name: 'Headquarters', position: 0 };
      const catText: Category = { id: createId('cat'), serverId, name: 'Squad Chat', position: 1 };
      const catVoice: Category = { id: createId('cat'), serverId, name: 'Voice Rooms', position: 2 };
      categories.push(catInfo, catText, catVoice);

      channels.push(
        {
          id: createId('ch'),
          serverId,
          categoryId: catInfo.id,
          name: 'announcements',
          topic: 'Match schedules, patch notes, and server updates.',
          kind: 'announcement',
          smartMode: 'event',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catText.id,
          name: 'general',
          topic: 'Hang out, drop clips, and talk games.',
          kind: 'text',
          smartMode: 'discussion',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catText.id,
          name: 'looking-for-group',
          topic: 'Find teammates and spin up Smart Rooms for your sessions.',
          kind: 'text',
          smartMode: 'lfg',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catVoice.id,
          name: 'Main Lobby',
          topic: 'Open low-latency voice room for everyone.',
          kind: 'voice',
          smartMode: 'none',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catVoice.id,
          name: 'Squad Alpha',
          topic: 'Competitive comms & screen share.',
          kind: 'voice',
          smartMode: 'gaming',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now,
        }
      );
    } else if (options.template === 'community') {
      const catInfo: Category = { id: createId('cat'), serverId, name: 'Information', position: 0 };
      const catChat: Category = { id: createId('cat'), serverId, name: 'Discussions', position: 1 };
      const catVoice: Category = { id: createId('cat'), serverId, name: 'Voice', position: 2 };
      categories.push(catInfo, catChat, catVoice);

      channels.push(
        {
          id: createId('ch'),
          serverId,
          categoryId: catInfo.id,
          name: 'announcements',
          topic: 'Important updates and community notes.',
          kind: 'announcement',
          smartMode: 'event',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catChat.id,
          name: 'general',
          topic: 'Open conversation for everyone in the community.',
          kind: 'text',
          smartMode: 'none',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catChat.id,
          name: 'staff',
          topic: 'Private coordination room for moderators and admins.',
          kind: 'text',
          smartMode: 'none',
          isPrivate: true,
          allowedRoleIds: [adminRole.id, modRole.id],
          overrides: [],
          position: 1,
          lastMessageAt: null,
          createdAt: now,
        },
        {
          id: createId('ch'),
          serverId,
          categoryId: catVoice.id,
          name: 'Lounge',
          topic: 'Drop in for voice chat or screen sharing.',
          kind: 'voice',
          smartMode: 'none',
          isPrivate: false,
          allowedRoleIds: [],
          overrides: [],
          position: 0,
          lastMessageAt: null,
          createdAt: now,
        }
      );
    } else {
      const catGeneral: Category = { id: createId('cat'), serverId, name: 'Channels', position: 0 };
      categories.push(catGeneral);
      channels.push({
        id: createId('ch'),
        serverId,
        categoryId: catGeneral.id,
        name: 'general',
        topic: 'Welcome to your new space.',
        kind: 'text',
        smartMode: 'none',
        isPrivate: false,
        allowedRoleIds: [],
        overrides: [],
        position: 0,
        lastMessageAt: null,
        createdAt: now,
      });
    }

    this.db.categories.push(...categories);
    this.db.channels.push(...channels);

    const invite: ServerInvite = {
      code: createInviteCode(),
      serverId,
      createdBy: ownerId,
      expiresAt: null,
      maxUses: null,
      uses: 0,
      createdAt: now,
    };
    this.db.invites.push(invite);

    this.scheduleSave();
    return this.buildServerSnapshot(serverId, ownerId)!;
  }

  public getUnreadCount(userId: string, scopeType: 'channel' | 'dm', scopeId: string): number {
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

  public markScopeRead(userId: string, scopeId: string): string {
    const iso = new Date().toISOString();
    if (!this.db.readStates[userId]) this.db.readStates[userId] = {};
    this.db.readStates[userId][scopeId] = iso;
    this.scheduleSave();
    return iso;
  }

  public buildServerSnapshot(serverId: string, viewerId: string): ServerSnapshot | null {
    const server = this.db.servers.find((s) => s.id === serverId);
    if (!server) return null;
    const member = this.getServerMember(serverId, viewerId);
    if (!member) return null;

    const roles = this.getServerRoles(serverId);
    const perms = computeMemberPermissions(viewerId, server, roles, member);

    const categories = this.db.categories
      .filter((c) => c.serverId === serverId)
      .sort((a, b) => a.position - b.position);

    const channels = this.db.channels
      .filter((c) => c.serverId === serverId && canViewChannel(viewerId, server, c, roles, member))
      .sort((a, b) => a.position - b.position)
      .map((c) => ({
        ...c,
        unreadCount: c.kind === 'voice' ? 0 : this.getUnreadCount(viewerId, 'channel', c.id),
      }));

    const members = this.db.members
      .filter((m) => m.serverId === serverId)
      .map((m) => {
        const u = this.getUserById(m.userId);
        return {
          ...m,
          user: u ? this.toPublicUser(u, viewerId) : undefined,
        };
      })
      .filter((m) => Boolean(m.user));

    const onlineCount = members.filter((m) => m.user?.effectiveStatus !== 'offline').length;
    const voiceCount = channels
      .filter((c) => c.kind === 'voice')
      .reduce((acc, c) => acc + (this.voiceRooms.get(c.id)?.size || 0), 0);

    const invites =
      perms.manageServer || perms.createInvites || perms.administrator
        ? this.db.invites.filter((i) => i.serverId === serverId)
        : [];

    const reports =
      perms.manageModeration || perms.administrator
        ? this.db.reports
            .filter((r) => r.serverId === serverId)
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .map((r) => ({
              ...r,
              reporter: this.getUserById(r.reporterId) ? this.toPublicUser(this.getUserById(r.reporterId)!, viewerId) : undefined,
              targetUser: this.getUserById(r.targetUserId) ? this.toPublicUser(this.getUserById(r.targetUserId)!, viewerId) : undefined,
            }))
        : undefined;

    const totalUnread = channels.reduce((sum, ch) => sum + (ch.unreadCount || 0), 0);

    return {
      server: {
        ...server,
        memberCount: members.length,
        onlineCount,
        voiceCount,
        unreadCount: totalUnread,
      },
      categories,
      channels,
      roles,
      members,
      invites,
      reports,
    };
  }

  public getPublicServers(search?: string, category?: string): Server[] {
    const q = (search || '').trim().toLowerCase();
    const cat = (category || '').trim().toLowerCase();
    return this.db.servers
      .filter((s) => s.isPublic)
      .filter((s) => !cat || cat === 'all' || s.category.toLowerCase() === cat)
      .filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.tags.some((t) => t.includes(q))
      )
      .map((s) => {
        const mems = this.db.members.filter((m) => m.serverId === s.id);
        const onlineCount = mems.filter((m) => {
          const u = this.getUserById(m.userId);
          return u && this.getEffectiveStatus(u) !== 'offline';
        }).length;
        const chIds = this.db.channels.filter((c) => c.serverId === s.id && c.kind === 'voice').map((c) => c.id);
        const voiceCount = chIds.reduce((sum, id) => sum + (this.voiceRooms.get(id)?.size || 0), 0);
        return { ...s, memberCount: mems.length, onlineCount, voiceCount };
      })
      .sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));
  }

  public enrichMessage(msg: Message, viewerId?: string): Message {
    const author = this.getUserById(msg.authorId);
    return {
      ...msg,
      author: author ? this.toPublicUser(author, viewerId) : undefined,
    };
  }

  public enrichParty(party: GamingParty, viewerId?: string): GamingParty {
    const host = this.getUserById(party.hostId);
    const members = party.memberIds
      .map((id) => this.getUserById(id))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => this.toPublicUser(u, viewerId));
    return {
      ...party,
      host: host ? this.toPublicUser(host, viewerId) : undefined,
      members,
    };
  }

  public getVisibleParties(viewerId: string): GamingParty[] {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === viewerId).map((m) => m.serverId)
    );
    const friendIds = new Set(
      this.db.friendships
        .filter((f) => f.status === 'accepted' && (f.requesterId === viewerId || f.recipientId === viewerId))
        .map((f) => (f.requesterId === viewerId ? f.recipientId : f.requesterId))
    );
    return this.db.parties
      .filter((p) => p.status !== 'closed')
      .filter(
        (p) =>
          p.hostId === viewerId ||
          p.memberIds.includes(viewerId) ||
          friendIds.has(p.hostId) ||
          (p.serverId !== null && myServerIds.has(p.serverId)) ||
          (p.serverId !== null && Boolean(this.db.servers.find((s) => s.id === p.serverId)?.isPublic))
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 40)
      .map((p) => this.enrichParty(p, viewerId));
  }

  public addPulse(item: Omit<PulseItem, 'id' | 'createdAt' | 'user'>): PulseItem {
    const entry: PulseItem = {
      ...item,
      id: createId('pls'),
      createdAt: new Date().toISOString(),
    };
    this.db.pulse.push(entry);
    if (this.db.pulse.length > 300) {
      this.db.pulse = this.db.pulse.slice(-200);
    }
    this.scheduleSave();
    const u = entry.userId ? this.getUserById(entry.userId) : undefined;
    return { ...entry, user: u ? this.toPublicUser(u) : undefined };
  }

  public getVisiblePulse(viewerId: string): PulseItem[] {
    const myServerIds = new Set(
      this.db.members.filter((m) => m.userId === viewerId).map((m) => m.serverId)
    );
    const audience = this.getAudienceForUser(viewerId);
    return this.db.pulse
      .filter(
        (p) =>
          (p.userId && audience.has(p.userId)) ||
          (p.serverId && myServerIds.has(p.serverId)) ||
          (p.serverId && Boolean(this.db.servers.find((s) => s.id === p.serverId)?.isPublic))
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 50)
      .map((p) => {
        const u = p.userId ? this.getUserById(p.userId) : undefined;
        return { ...p, user: u ? this.toPublicUser(u, viewerId) : undefined };
      });
  }

  public buildConversation(conv: DirectConversation, viewerId: string): DirectConversation {
    const participants = conv.participantIds
      .map((id) => this.getUserById(id))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => this.toPublicUser(u, viewerId));

    return {
      ...conv,
      participants,
      unreadCount: this.getUnreadCount(viewerId, 'dm', conv.id),
    };
  }

  public buildFriendship(f: Friendship, viewerId: string): Friendship {
    const otherId = f.requesterId === viewerId ? f.recipientId : f.requesterId;
    const other = this.getUserById(otherId);
    return {
      ...f,
      otherUser: other ? this.toPublicUser(other, viewerId) : undefined,
    };
  }

  public getBootstrapPayload(user: StoredUser): BootstrapPayload {
    const myServerIds = this.db.members
      .filter((m) => m.userId === user.id)
      .map((m) => m.serverId);

    const serverDetails: Record<string, ServerSnapshot> = {};
    const servers: Server[] = [];
    const unreadMap: Record<string, number> = {};

    for (const sid of myServerIds) {
      const snap = this.buildServerSnapshot(sid, user.id);
      if (!snap) continue;
      serverDetails[sid] = snap;
      servers.push(snap.server);
      for (const ch of snap.channels) {
        unreadMap[ch.id] = ch.unreadCount || 0;
      }
    }

    const conversations = this.db.conversations
      .filter((c) => c.participantIds.includes(user.id))
      .sort((a, b) => {
        const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
        const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
        return tb - ta;
      })
      .map((c) => {
        const enriched = this.buildConversation(c, user.id);
        unreadMap[c.id] = enriched.unreadCount || 0;
        return enriched;
      });

    const friendships = this.db.friendships
      .filter((f) => f.requesterId === user.id || f.recipientId === user.id)
      .map((f) => this.buildFriendship(f, user.id));

    const notifications = this.db.notifications
      .filter((n) => n.userId === user.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 80);

    return {
      user: this.toAuthUser(user),
      servers,
      serverDetails,
      conversations,
      friendships,
      notifications,
      unreadMap,
      readStates: { ...(this.db.readStates[user.id] || {}) },
      voiceStates: this.getVoiceStatesForUser(user.id),
      parties: this.getVisibleParties(user.id),
      pulse: this.getVisiblePulse(user.id),
    };
  }

  public getAudienceForUser(userId: string): Set<string> {
    const audience = new Set<string>([userId]);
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

  public getServerMemberIds(serverId: string): string[] {
    return this.db.members.filter((m) => m.serverId === serverId).map((m) => m.userId);
  }

  public getChannelViewerIds(channelId: string): string[] {
    const channel = this.db.channels.find((c) => c.id === channelId);
    if (!channel) return [];
    const server = this.db.servers.find((s) => s.id === channel.serverId);
    if (!server) return [];
    const roles = this.getServerRoles(server.id);
    return this.db.members
      .filter((m) => m.serverId === server.id && canViewChannel(m.userId, server, channel, roles, m))
      .map((m) => m.userId);
  }

  public checkMessageSendPermission(
    userId: string,
    scopeType: 'channel' | 'dm',
    scopeId: string
  ): { allowed: boolean; status: number; error?: string; recipients: string[] } {
    if (scopeType === 'channel') {
      const channel = this.db.channels.find((c) => c.id === scopeId);
      if (!channel) return { allowed: false, status: 404, error: 'Channel not found.', recipients: [] };
      const ctx = this.getServerPermissions(channel.serverId, userId);
      if (!ctx || !ctx.member) return { allowed: false, status: 403, error: 'Not a member of this server.', recipients: [] };
      if (!canViewChannel(userId, ctx.server, channel, ctx.roles, ctx.member)) {
        return { allowed: false, status: 403, error: 'You do not have access to this channel.', recipients: [] };
      }
      if (channel.kind === 'voice') return { allowed: false, status: 400, error: 'Voice channels do not accept text posts.', recipients: [] };
      if (!canSendInChannel(userId, ctx.server, channel, ctx.roles, ctx.member)) {
        if (channel.kind === 'announcement') {
          return { allowed: false, status: 403, error: 'Only moderators and admins can post in announcement channels.', recipients: [] };
        }
        return { allowed: false, status: 403, error: 'You do not have permission to send messages here.', recipients: [] };
      }
      return { allowed: true, status: 200, recipients: this.getChannelViewerIds(channel.id) };
    }

    const conv = this.db.conversations.find((c) => c.id === scopeId);
    if (!conv) return { allowed: false, status: 404, error: 'Conversation not found.', recipients: [] };
    if (!conv.participantIds.includes(userId)) {
      return { allowed: false, status: 403, error: 'Not a participant in this conversation.', recipients: [] };
    }

    if (!conv.isGroup) {
      const otherId = conv.participantIds.find((id) => id !== userId);
      if (otherId) {
        const sender = this.getUserById(userId);
        const other = this.getUserById(otherId);
        if (sender?.blockedUserIds.includes(otherId)) {
          return { allowed: false, status: 403, error: 'You have blocked this user.', recipients: [] };
        }
        if (other?.blockedUserIds.includes(userId)) {
          return { allowed: false, status: 403, error: 'You cannot send messages to this user.', recipients: [] };
        }
      }
    }

    return { allowed: true, status: 200, recipients: conv.participantIds };
  }

  public addNotification(
    item: Omit<NotificationItem, 'id' | 'read' | 'createdAt' | 'category'> & {
      category?: NotificationCategory;
    }
  ): NotificationItem | null {
    const recipient = this.getUserById(item.userId);
    const category: NotificationCategory =
      item.category ||
      (item.kind === 'dm' || item.kind === 'mention' || item.kind === 'reply' || item.kind === 'friend_request' || item.kind === 'friend_accepted'
        ? 'direct'
        : item.kind === 'party_invite' || item.kind === 'voice_join'
          ? 'gaming'
          : 'community');

    if (recipient) {
      const ns = recipient.settings.notifications;
      if (ns.muteAll) return null;
      if (category === 'direct' && ns.muteDirect) return null;
      if (category === 'gaming' && ns.muteGaming) return null;
      if (category === 'community' && ns.muteCommunity) return null;
    }

    const notification: NotificationItem = {
      ...item,
      category,
      id: createId('ntf'),
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.db.notifications.push(notification);
    if (this.db.notifications.length > 2000) {
      this.db.notifications = this.db.notifications.slice(-1500);
    }
    this.scheduleSave();
    return notification;
  }

  public isBlockedEitherWay(a: string, b: string): boolean {
    const ua = this.getUserById(a);
    const ub = this.getUserById(b);
    return Boolean(ua?.blockedUserIds.includes(b) || ub?.blockedUserIds.includes(a));
  }

  public recordUpload(entry: StoredUpload): void {
    this.db.uploads.push(entry);
    this.scheduleSave();
  }

  public forgetUpload(filename: string): void {
    this.db.uploads = this.db.uploads.filter((entry) => entry.filename !== filename);
    this.scheduleSave();
  }

  public async persistUploadBlob(filename: string, content: Uint8Array): Promise<void> {
    if (this.saveUploadBlob) await this.saveUploadBlob(filename, content);
  }

  public async loadUploadBlob(filename: string): Promise<Uint8Array | null> {
    return this.loadUploadBlobFn ? this.loadUploadBlobFn(filename) : null;
  }

  public canUserAccessScope(userId: string, scopeType: 'channel' | 'dm', scopeId: string): boolean {
    if (scopeType === 'channel') {
      const ch = this.db.channels.find((c) => c.id === scopeId);
      if (!ch) return false;
      const ctx = this.getServerPermissions(ch.serverId, userId);
      if (!ctx || !ctx.member) return false;
      return canViewChannel(userId, ctx.server, ch, ctx.roles, ctx.member);
    }
    const conv = this.db.conversations.find((c) => c.id === scopeId);
    return Boolean(conv && conv.participantIds.includes(userId));
  }

  public canUserAccessUpload(userId: string, filename: string): boolean {
    if (!UPLOAD_FILENAME_RE.test(filename)) return false;
    const meta = this.db.uploads.find((u) => u.filename === filename);
    if (meta && meta.uploaderId === userId) return true;

    for (const msg of this.db.messages) {
      if (msg.deleted) continue;
      if (msg.attachments.some((a) => extractUploadFilename(a.url) === filename)) {
        if (this.canUserAccessScope(userId, msg.scopeType, msg.scopeId)) return true;
      }
    }

    if (
      this.db.users.some(
        (u) => extractUploadFilename(u.avatarUrl) === filename
      )
    ) {
      return true;
    }

    for (const srv of this.db.servers) {
      if (
        extractUploadFilename(srv.iconUrl) === filename ||
        extractUploadFilename(srv.bannerUrl) === filename
      ) {
        if (srv.isPublic || this.getServerMember(srv.id, userId)) return true;
      }
    }

    for (const conv of this.db.conversations) {
      if (
        extractUploadFilename(conv.iconUrl) === filename &&
        conv.participantIds.includes(userId)
      ) {
        return true;
      }
    }

    return false;
  }

  public sharesServer(a: string, b: string): boolean {
    const aServers = new Set(this.db.members.filter((m) => m.userId === a).map((m) => m.serverId));
    return this.db.members.some((m) => m.userId === b && aServers.has(m.serverId));
  }
}
