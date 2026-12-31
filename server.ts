import http from 'node:http';
import crypto from 'node:crypto';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  EmberStore,
  StoreLoadError,
  createId,
  createInviteCode,
  defaultUserSettings,
  extractUploadFilename,
  hashPassword,
  hashResetCode,
  isValidSafeUrl,
  normalizeChannelName,
  normalizeUsername,
  sha256,
  verifyPassword,
  verifyResetCode,
  type StoredUser,
  type StoredIntegration,
  type StoredBusinessSale,
} from './server/store.ts';
import {
  RateLimiterRegistry,
  setRateLimitHeaders,
  type FixedWindowRateLimiter,
} from './server/rateLimit.ts';
import {
  createEnvPasswordResetSender,
  type PasswordResetEmailSender,
} from './server/mailer.ts';
import type {
  Category,
  Channel,
  ChannelKind,
  DirectConversation,
  GameActivity,
  GamingParty,
  Message,
  MessageAttachment,
  PresenceStatus,
  Role,
  RolePermissions,
  SmartRoomMode,
  UserReport,
} from './src/types/ember.ts';
import { DEFAULT_MEMBER_PERMISSIONS } from './src/types/ember.ts';
import {
  canManageMember,
  canManageRole,
  canViewChannel,
  getForbiddenPermissionGrants,
  getMemberHighestPosition,
  hasAllPermissions,
} from './src/lib/permissions.ts';

const PORT = Number(process.env.PORT || 3000);
const COOKIE_NAME = 'ember_session';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_UPLOAD_TYPES = new Map<string, { ext: string; isImage: boolean; isAudio: boolean }>([
  ['image/png', { ext: '.png', isImage: true, isAudio: false }],
  ['image/jpeg', { ext: '.jpg', isImage: true, isAudio: false }],
  ['image/webp', { ext: '.webp', isImage: true, isAudio: false }],
  ['image/gif', { ext: '.gif', isImage: true, isAudio: false }],
  ['audio/webm', { ext: '.webm', isImage: false, isAudio: true }],
  ['audio/ogg', { ext: '.ogg', isImage: false, isAudio: true }],
  ['audio/mp4', { ext: '.m4a', isImage: false, isAudio: true }],
  ['audio/mpeg', { ext: '.mp3', isImage: false, isAudio: true }],
  ['audio/wav', { ext: '.wav', isImage: false, isAudio: true }],
  ['application/pdf', { ext: '.pdf', isImage: false, isAudio: false }],
  ['text/plain', { ext: '.txt', isImage: false, isAudio: false }],
  ['text/markdown', { ext: '.md', isImage: false, isAudio: false }],
  ['text/csv', { ext: '.csv', isImage: false, isAudio: false }],
  ['application/json', { ext: '.json', isImage: false, isAudio: false }],
]);

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export interface CreateEmberServerOptions {
  store?: EmberStore;
  sendPasswordResetEmail?: PasswordResetEmailSender | null;
  allowedWsOrigins?: string[];
  wsHeartbeatIntervalMs?: number;
  wsRevokeTerminateGraceMs?: number;
  wsShutdownGraceMs?: number;
  /** Disable WebSocket upgrade handling and heartbeat in stateless HTTP runtimes. */
  enableWebSockets?: boolean;
}

const MAX_RESET_ATTEMPTS = 5;
const RESET_EXPIRY_MINUTES = 15;
const WS_MAX_PAYLOAD_BYTES = 64 * 1024;
const WS_MAX_SIGNAL_BYTES = 32 * 1024;
const WS_MAX_AUTH_ATTEMPTS = 3;
const WS_DEFAULT_HEARTBEAT_MS = 30_000;
const WS_DEFAULT_REVOKE_GRACE_MS = 500;
const WS_DEFAULT_SHUTDOWN_GRACE_MS = 500;

function normalizeHttpOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function createEmberServer(options: CreateEmberServerOptions = {}) {
  const store = options.store ?? new EmberStore();
  const passwordResetSender =
    options.sendPasswordResetEmail === undefined
      ? createEnvPasswordResetSender()
      : options.sendPasswordResetEmail;
  const heartbeatIntervalMs = options.wsHeartbeatIntervalMs ?? WS_DEFAULT_HEARTBEAT_MS;
  const revokeTerminateGraceMs = options.wsRevokeTerminateGraceMs ?? WS_DEFAULT_REVOKE_GRACE_MS;
  const shutdownGraceMs = options.wsShutdownGraceMs ?? WS_DEFAULT_SHUTDOWN_GRACE_MS;
  let shuttingDown = false;
  let closePromise: Promise<void> | null = null;
  let lastFlushOk = true;

  const explicitAllowedWsOrigins = new Set<string>();
  const addAllowedOrigin = (raw: string | undefined) => {
    if (!raw) return;
    const normalized = normalizeHttpOrigin(raw);
    if (normalized) explicitAllowedWsOrigins.add(normalized);
  };
  addAllowedOrigin(process.env.APP_URL);
  if (process.env.ALLOWED_WS_ORIGINS) {
    for (const part of process.env.ALLOWED_WS_ORIGINS.split(',')) {
      addAllowedOrigin(part);
    }
  }
  if (options.allowedWsOrigins) {
    for (const origin of options.allowedWsOrigins) {
      addAllowedOrigin(origin);
    }
  }

  const socketsByUser = new Map<string, Set<WebSocket>>();
  const socketsBySessionHash = new Map<string, Set<WebSocket>>();
  const socketMeta = new WeakMap<WebSocket, { userId: string; tokenHash: string }>();
  const aliveSockets = new WeakMap<WebSocket, boolean>();
  const revokedSockets = new WeakSet<WebSocket>();
  const revokeTimers = new Set<ReturnType<typeof setTimeout>>();
  const limiters = new RateLimiterRegistry();

  const clientIp = (req: Request): string =>
    req.ip || req.socket.remoteAddress || 'unknown';
  const integrationEncryptionKey = (): Buffer | null => {
    const secret = process.env.EMBER_INTEGRATION_ENCRYPTION_KEY || '';
    if (secret.length < 32) return null;
    return crypto.createHash('sha256').update(secret).digest();
  };
  const encryptIntegrationSecret = (plain: string): string => {
    const key = integrationEncryptionKey();
    if (!key) throw new Error('Integration encryption is not configured.');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  };
  const decryptIntegrationSecret = (stored: string): string => {
    const key = integrationEncryptionKey();
    if (!key) throw new Error('Integration encryption is not configured.');
    const [ivPart, tagPart, dataPart] = stored.split('.');
    if (!ivPart || !tagPart || !dataPart) throw new Error('Stored integration credential is invalid.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
  };
  const getUserIntegration = (userId: string, provider: StoredIntegration['provider']) =>
    store.db.integrations.find(item => item.userId === userId && item.provider === provider);

  const isPublicIp = (address: string): boolean => {
    const family = isIP(address);
    if (family === 4) {
      const [a, b, c] = address.split('.').map(Number);
      if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) return false;
      if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
      if (a === 203 && b === 0 && c === 113) return false;
      return true;
    }
    if (family === 6) {
      const value = address.toLowerCase();
      if (value === '::' || value === '::1' || (!value.startsWith('2') && !value.startsWith('3')) || value.startsWith('2001:db8:') || value.startsWith('2001:0:')) return false;
      if (value.startsWith('::ffff:')) return isPublicIp(value.slice(7));
      return true;
    }
    return false;
  };
  const callWooCommerce = async (storeUrl: string, consumerKey: string, consumerSecret: string, endpoint: string): Promise<{ status: number; body: unknown }> => {
    const base = new URL(storeUrl);
    if (base.protocol !== 'https:' || base.username || base.password || (base.port && base.port !== '443') || base.hostname === 'localhost' || base.hostname.endsWith('.local') || isIP(base.hostname)) {
      throw new Error('WooCommerce URL must be a public HTTPS hostname.');
    }
    const addresses = await lookup(base.hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(item => !isPublicIp(item.address))) throw new Error('WooCommerce host resolves to a non-public IP address.');
    const address = addresses[0];
    let prefix = base.pathname;
    while (prefix.endsWith('/')) prefix = prefix.slice(0, -1);
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
    const target = new URL(prefix + '/wp-json/wc/v3/' + cleanEndpoint, base.origin);
    return await new Promise((resolve, reject) => {
      const request = https.request({
        hostname: base.hostname,
        port: 443,
        path: target.pathname + target.search,
        method: 'GET',
        auth: consumerKey + ':' + consumerSecret,
        headers: { Accept: 'application/json', 'User-Agent': 'EMBER Business OS' },
        timeout: 15_000,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      }, response => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', chunk => {
          size += Buffer.byteLength(chunk);
          if (size > 2 * 1024 * 1024) { request.destroy(new Error('WooCommerce response too large.')); return; }
          chunks.push(Buffer.from(chunk));
        });
        response.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let body: unknown = null;
          try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
          resolve({ status: response.statusCode || 502, body });
        });
      });
      request.on('timeout', () => request.destroy(new Error('WooCommerce request timed out.')));
      request.on('error', reject);
      request.end();
    });
  };

  const normalizeShopifyDomain = (raw: string): string | null => {
    const value = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (value.length > 255 || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(value)) return null;
    return value;
  };
  const callShopify = async (domain: string, token: string, query: string, variables: Record<string, unknown> = {}) => {
    const normalized = normalizeShopifyDomain(domain);
    if (!normalized) throw new Error('Invalid Shopify domain.');
    const response = await fetch('https://' + normalized + '/admin/api/2026-10/graphql.json', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    });
    const payload = await response.json() as { data?: Record<string, any>; errors?: Array<{ message?: string }> };
    return { status: response.status, payload };
  };

  const callStripe = async (key: string, endpoint: string) => fetch('https://api.stripe.com/v1/' + endpoint, {
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  const callPrintify = async (token: string, endpoint: string) => fetch('https://api.printify.com/v1/' + endpoint, {
    headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'EMBER Business OS (support@ember.app)', Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  const emailHashKey = (raw: unknown): string => {
    const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return normalized ? sha256(normalized).slice(0, 16) : 'empty';
  };
  const makeRateLimitMiddleware = (
    limiter: FixedWindowRateLimiter,
    keyFn: (req: AuthedRequest) => string,
    message = 'Too many requests. Please try again later.'
  ) => (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const result = limiter.check(keyFn(req));
    setRateLimitHeaders(res, result);
    if (!result.allowed) {
      res.status(429).json({ error: message });
      return;
    }
    next();
  };

  // HTTP rate limiters
  const apiGlobalLimiter = limiters.create({ max: 300, windowMs: 60_000 });
  const websiteGenerationLimiter = limiters.create({ max: 4, windowMs: 60_000 });
  const businessAnalysisLimiter = limiters.create({ max: 8, windowMs: 60_000 });
  const integrationLimiter = limiters.create({ max: 12, windowMs: 60_000 });
  const uploadReadLimiter = limiters.create({ max: 240, windowMs: 60_000 });
  const registerIpLimiter = limiters.create({ max: 15, windowMs: 15 * 60_000 });
  const loginIpLimiter = limiters.create({ max: 20, windowMs: 15 * 60_000 });
  const loginAccountLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const forgotIpLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const forgotAccountLimiter = limiters.create({ max: 3, windowMs: 15 * 60_000 });
  const resetIpLimiter = limiters.create({ max: 15, windowMs: 15 * 60_000 });
  const resetAccountLimiter = limiters.create({ max: 5, windowMs: 15 * 60_000 });
  const changePasswordLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const uploadWriteUserLimiter = limiters.create({ max: 20, windowMs: 60_000 });
  const uploadWriteIpLimiter = limiters.create({ max: 40, windowMs: 60_000 });
  const messageSendLimiter = limiters.create({ max: 45, windowMs: 60_000 });
  const friendRequestLimiter = limiters.create({ max: 15, windowMs: 60_000 });
  const reportCreateLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const serverCreateLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const inviteCreateLimiter = limiters.create({ max: 15, windowMs: 60_000 });
  const inviteJoinLimiter = limiters.create({ max: 15, windowMs: 60_000 });
  const serverJoinLimiter = limiters.create({ max: 20, windowMs: 60_000 });
  const conversationCreateLimiter = limiters.create({ max: 20, windowMs: 60_000 });
  const userSearchLimiter = limiters.create({ max: 30, windowMs: 60_000 });

  // WebSocket event throttlers
  const wsSocketFrameLimiter = limiters.create({ max: 150, windowMs: 10_000 });
  const wsSocketHardCapLimiter = limiters.create({ max: 500, windowMs: 10_000 });
  const wsTypingLimiter = limiters.create({ max: 30, windowMs: 10_000 });
  const wsVoiceJoinLimiter = limiters.create({ max: 5, windowMs: 10_000 });
  const wsVoiceLeaveLimiter = limiters.create({ max: 10, windowMs: 10_000 });
  const wsVoiceStateLimiter = limiters.create({ max: 30, windowMs: 10_000 });
  const wsVoiceSignalLimiter = limiters.create({ max: 120, windowMs: 10_000 });
  const wsPingLimiter = limiters.create({ max: 15, windowMs: 10_000 });
  const wsErrorNoticeLimiter = limiters.create({ max: 1, windowMs: 5_000 });
  const wsTypingActiveCooldown = new Map<string, number>();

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

function sendWs(ws: WebSocket, event: string, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, payload }));
  }
}

function broadcastToUsers(userIds: Iterable<string>, event: string, payload: unknown): void {
  const seen = new Set<string>();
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

function broadcastPresence(user: StoredUser): void {
  const audience = store.getAudienceForUser(user.id);
  const publicUser = store.toPublicUser(user);
  for (const targetId of audience) {
    const payload =
      targetId === user.id
        ? {
            userId: user.id,
            status: user.status,
            effectiveStatus: user.status,
            customStatus: user.customStatus,
            gameActivity: user.gameActivity,
          }
        : {
            userId: user.id,
            status: user.status,
            effectiveStatus: publicUser.effectiveStatus,
            customStatus: user.customStatus,
            gameActivity: publicUser.gameActivity,
          };
    broadcastToUsers([targetId], 'presence:update', payload);
  }
}

function broadcastServerSnapshot(serverId: string): void {
  const memberIds = store.getServerMemberIds(serverId);
  for (const uid of memberIds) {
    const snap = store.buildServerSnapshot(serverId, uid);
    if (snap) broadcastToUsers([uid], 'server:sync', snap);
  }
}

function broadcastVoiceChannel(channelId: string): void {
  const viewers = store.getChannelViewerIds(channelId);
  const participants = store.getVoiceParticipants(channelId);
  broadcastToUsers(viewers, 'voice:sync', { channelId, participants });
}

function isAllowedWsOrigin(req: http.IncomingMessage): boolean {
  const rawOrigin = req.headers.origin;
  if (rawOrigin === undefined || rawOrigin === '') {
    // Non-browser clients (e.g., Bearer-authenticated CLIs/tests) omit Origin.
    // Browsers always send Origin (or "null" from sandboxed iframes).
    return true;
  }
  if (typeof rawOrigin !== 'string') return false;
  const normalized = normalizeHttpOrigin(rawOrigin);
  if (!normalized) return false;
  if (explicitAllowedWsOrigins.has(normalized)) return true;
  try {
    const originHost = new URL(normalized).host;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

function detachSocket(ws: WebSocket): void {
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

function revokeSocket(ws: WebSocket, reason = 'Session revoked'): void {
  if (revokedSockets.has(ws)) return;
  revokedSockets.add(ws);
  detachSocket(ws);
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    try {
      ws.close(4001, reason);
    } catch {
      // ignore close errors on already-dropping sockets
    }
    const timer = setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) {
        try {
          ws.terminate();
        } catch {
          // ignore terminate errors
        }
      }
    }, revokeTerminateGraceMs);
    timer.unref?.();
    revokeTimers.add(timer);
    ws.once('close', () => {
      clearTimeout(timer);
      revokeTimers.delete(timer);
    });
  }
}

function terminateSocketsForSession(tokenHash: string, reason = 'Session revoked'): void {
  const set = socketsBySessionHash.get(tokenHash);
  if (!set) return;
  for (const sock of Array.from(set)) {
    revokeSocket(sock, reason);
  }
}

function terminateSocketsForUser(
  userId: string,
  exceptTokenHash: string | null = null,
  reason = 'Session invalidated'
): void {
  const set = socketsByUser.get(userId);
  if (!set) return;
  for (const sock of Array.from(set)) {
    const meta = socketMeta.get(sock);
    if (exceptTokenHash && meta?.tokenHash === exceptTokenHash) continue;
    revokeSocket(sock, reason);
  }
}

function broadcastPulse(item: ReturnType<typeof store.addPulse>): void {
  const targets = new Set<string>();
  if (item.userId) {
    for (const id of store.getAudienceForUser(item.userId)) targets.add(id);
  }
  if (item.serverId) {
    for (const id of store.getServerMemberIds(item.serverId)) targets.add(id);
  }
  if (targets.size === 0) return;
  broadcastToUsers(targets, 'pulse:created', item);
}

function broadcastPartyUpdate(party: GamingParty): void {
  const targets = new Set<string>([party.hostId, ...party.memberIds]);
  for (const id of store.getAudienceForUser(party.hostId)) targets.add(id);
  if (party.serverId) {
    for (const id of store.getServerMemberIds(party.serverId)) targets.add(id);
  }
  broadcastToUsers(targets, 'party:sync', store.enrichParty(party));
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  }
  return out;
}

function setSessionCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${60 * 60 * 24 * 30}`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
  );
}

function extractToken(req: http.IncomingMessage): { token: string | null; fromCookie: boolean } {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return { token: t, fromCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) {
    return { token: cookies[COOKIE_NAME], fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

function isTrustedOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'ember') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, fromCookie } = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (fromCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !isTrustedOrigin(req)) {
    res.status(403).json({ error: 'Invalid request origin.' });
    return;
  }
  const user = store.resolveSession(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

function sanitizeRolePermissions(input: Partial<RolePermissions>): RolePermissions {
  const out: RolePermissions = { ...DEFAULT_MEMBER_PERMISSIONS };
  (Object.keys(out) as Array<keyof RolePermissions>).forEach((k) => {
    out[k] = Boolean(input[k]);
  });
  return out;
}

function canReadScope(userId: string, scopeType: 'channel' | 'dm', scopeId: string): boolean {
  return store.canUserAccessScope(userId, scopeType, scopeId);
}

function canReferenceUrl(userId: string, url: string | null | undefined): boolean {
  if (!url) return true;
  if (!isValidSafeUrl(url)) return false;
  const filename = extractUploadFilename(url);
  if (!filename) return true;
  return store.canUserAccessUpload(userId, filename);
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object') {
    const e = err as { type?: string; status?: number };
    if (e.type === 'entity.too.large' || e.status === 413) {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (e.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
  }
  next(err);
});

// ========================
// AI WEBSITE GENERATION
// ========================
app.post('/api/website/generate', requireAuth, async (req: AuthedRequest, res: Response) => {
  const rate = websiteGenerationLimiter.check(`website_ai:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) {
    res.status(429).json({ error: 'Atingiste o limite temporário de gerações. Tenta novamente dentro de um minuto.' });
    return;
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 1800) : '';
  if (prompt.length < 20) {
    res.status(400).json({ error: 'Descreve o negócio com pelo menos 20 caracteres.' });
    return;
  }
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'A geração por IA ainda não está configurada. Adiciona GEMINI_API_KEY às variáveis de ambiente do servidor.',
      code: 'AI_NOT_CONFIGURED',
    });
    return;
  }

  const instruction = [
    'És o diretor criativo e engenheiro frontend da EMBER Website Studio.',
    'Cria um website comercial completo, visualmente excecional e pronto para ser guardado como um único ficheiro HTML.',
    'Responde APENAS com HTML completo, começando por <!doctype html>. Sem markdown, sem blocos de código e sem explicações.',
    'Inclui CSS responsivo dentro de <style>, tipografia elegante, hierarquia editorial, navegação, hero, secções de produtos/serviços adequadas ao negócio, prova social, chamada à ação e footer.',
    'Usa conteúdo em português de Portugal, textos concretos e naturais, sem lorem ipsum e sem frases genéricas de IA.',
    'Cria uma direção visual própria e sofisticada adequada à marca descrita. Não uses o aspeto padrão de template.',
    'Usa imagens remotas de imagens públicas relevantes via images.unsplash.com com parâmetros de dimensão; garante fallback de cor e alt text.',
    'Não incluas JavaScript, scripts, iframes, formulários que submetam dados, trackers, pixels, cookies, bibliotecas externas ou dependências de build.',
    'Não inventes moradas, testemunhos reais, certificações, prémios, preços ou alegações factuais. Se não forem fornecidos, usa placeholders claramente editáveis.',
    'A página deve funcionar sem build, sem framework e sem dependências locais. Inclui meta viewport e title.',
    '',
    'Briefing do utilizador:',
    prompt,
  ].join('\n');

  try {
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: instruction }] }],
          generationConfig: { temperature: 0.8, maxOutputTokens: 8192, responseMimeType: 'text/plain' },
        }),
        signal: AbortSignal.timeout(90_000),
      }
    );
    const payload = await response.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };
    if (!response.ok) {
      console.error('[website-ai] Gemini request failed:', response.status, payload.error?.message || 'unknown error');
      res.status(response.status === 429 ? 503 : 502).json({
        error: response.status === 429
          ? 'O serviço de IA está temporariamente ocupado. Tenta novamente mais tarde.'
          : 'Não foi possível gerar o website neste momento. Verifica a configuração da IA.',
      });
      return;
    }
    let html = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim() || '';
    html = html.replace(/^\uFEFF/, '').replace(/^```(?:html)?\s*/i, '').replace(/\s*```$/, '');
    html = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<(iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');
    if (!/^<!doctype html>/i.test(html) || html.length < 500) {
      res.status(502).json({ error: 'A IA não devolveu um website válido. Tenta reformular a descrição.' });
      return;
    }
    res.json({ html, model: 'gemini-2.5-flash' });
  } catch (error) {
    console.error('[website-ai] Generation error:', error);
    res.status(502).json({ error: 'A geração demorou demasiado ou falhou. Tenta novamente.' });
  }
});


// ========================
 // BUSINESS SALES HISTORY
 // ========================
 app.get('/api/business/sales', requireAuth, (req: AuthedRequest, res: Response) => {
   const userRows = store.db.businessSales.filter(item => item.userId === req.user!.id);
   if (!userRows.length) { res.json({ rows: [], source: null, importedAt: null }); return; }
   const latest = userRows.reduce((current, item) => item.importedAt > current ? item.importedAt : current, '');
   const latestSource = userRows.find(item => item.importedAt === latest)?.source || null;
   const sourceRows = userRows.filter(item => item.source === latestSource);
   res.json({ rows: sourceRows, source: latestSource, importedAt: latest });
 });

 app.post('/api/business/sales', requireAuth, (req: AuthedRequest, res: Response) => {
   const rate = integrationLimiter.check(`business_sales:${req.user!.id}`);
   setRateLimitHeaders(res, rate);
   if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas importações. Tenta novamente dentro de um minuto.' }); return; }
   const source = req.body?.source;
   const rows = req.body?.rows;
   if (typeof source !== 'string' || !['csv', 'woocommerce', 'shopify', 'stripe', 'printify'].includes(source) || !Array.isArray(rows) || rows.length < 1 || rows.length > 5000) {
     res.status(400).json({ error: 'Fonte ou conjunto de vendas inválido. O limite é 5000 linhas por importação.' }); return;
   }
   const userSalesCount = store.db.businessSales.filter(item => item.userId === req.user!.id).length;
   const importedAt = new Date().toISOString();
   let rejected = 0;
   let inserted = 0;
   for (let index = 0; index < rows.length; index += 1) {
     const input = rows[index] && typeof rows[index] === 'object' ? rows[index] as Record<string, unknown> : {};
     const orderId = typeof input.orderId === 'string' ? input.orderId.trim().slice(0, 160) : '';
     const product = typeof input.product === 'string' ? input.product.trim().slice(0, 160) : 'Produto não identificado';
     const date = typeof input.date === 'string' ? input.date.slice(0, 80) : '';
     const amount = Number(input.amount);
     const productRevenue = Number(input.productRevenue);
     const quantity = Number(input.quantity);
     const status = typeof input.status === 'string' ? input.status.slice(0, 40) : 'unknown';
     if (!orderId || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000 ||
         !Number.isFinite(productRevenue) || productRevenue < 0 || productRevenue > 1_000_000_000 ||
         !Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000) { rejected += 1; continue; }
     const externalKey = sha256([source, orderId, product, date, String(quantity)].join(':'));
     const existing = store.db.businessSales.find(item => item.userId === req.user!.id && item.source === source && item.externalKey === externalKey);
     if (!existing && userSalesCount + inserted >= 50_000) { rejected += 1; continue; }
     const record = {
       id: existing?.id || createId('sale'),
       userId: req.user!.id,
       source: source as StoredBusinessSale['source'],
       externalKey,
       orderId,
       amount,
       productRevenue,
       date,
       product,
       quantity,
       status,
       importedAt,
     };
     if (existing) Object.assign(existing, record);
     else { store.db.businessSales.push(record); inserted += 1; }
   }
   store.scheduleSave();
   res.status(200).json({ saved: rows.length - rejected, rejected, importedAt });
 });

 app.post('/api/business/analyze', requireAuth, async (req: AuthedRequest, res: Response) => {
  const rate = businessAnalysisLimiter.check(`business_ai:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) {
    res.status(429).json({ error: 'Atingiste o limite temporário de análises. Tenta novamente dentro de um minuto.' });
    return;
  }
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({ error: 'A análise por IA ainda não está configurada. Adiciona GEMINI_API_KEY às variáveis de ambiente.', code: 'AI_NOT_CONFIGURED' });
    return;
  }
  const body = req.body || {};
  const business = typeof body.business === 'string' ? body.business.slice(0, 100) : 'Negócio';
  const orders = Number(body.orders);
  const revenue = Number(body.revenue);
  const averageOrder = Number(body.averageOrder);
  if (!Number.isFinite(orders) || orders < 1 || orders > 1_000_000 ||
      !Number.isFinite(revenue) || revenue < 0 || revenue > 1_000_000_000 ||
      !Number.isFinite(averageOrder) || averageOrder < 0) {
    res.status(400).json({ error: 'Os dados de vendas enviados não são válidos.' });
    return;
  }
  const products = Array.isArray(body.products)
    ? body.products.slice(0, 5).map((item: unknown) => {
        const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return {
          name: typeof row.name === 'string' ? row.name.slice(0, 100) : 'Produto',
          quantity: Number.isFinite(Number(row.quantity)) ? Math.max(0, Number(row.quantity)) : 0,
          revenue: Number.isFinite(Number(row.revenue)) ? Math.max(0, Number(row.revenue)) : 0,
        };
      })
    : [];
  const prompt = [
    'És a EMBER Intelligence, um analista sénior de ecommerce. Analisa apenas os dados fornecidos.',
    'Responde em português de Portugal, com linguagem clara, direta e útil.',
    'Estrutura a resposta em: Diagnóstico, Oportunidades (3 ações concretas por ordem de impacto), O que falta medir.',
    'Não inventes margens, tráfego, conversões, stock, carrinhos abandonados, tendências temporais ou causas que não estejam nos dados.',
    'Distingue claramente factos observados de hipóteses. Recomenda ações pequenas, mensuráveis e de baixo custo.',
    'Dados agregados fornecidos pelo utilizador:',
    JSON.stringify({ business, orders, revenue, averageOrder, products }),
  ].join('\n');
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.35, maxOutputTokens: 1800, responseMimeType: 'text/plain' },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const payload = await response.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };
    if (!response.ok) {
      console.error('[business-ai] Gemini request failed:', response.status, payload.error?.message || 'unknown error');
      res.status(response.status === 429 ? 503 : 502).json({ error: 'Não foi possível analisar as vendas neste momento. Tenta novamente mais tarde.' });
      return;
    }
    const analysis = payload.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim() || '';
    if (!analysis) {
      res.status(502).json({ error: 'A IA não devolveu uma análise. Tenta novamente.' });
      return;
    }
    res.json({ analysis: analysis.slice(0, 12000), model: 'gemini-2.5-flash' });
  } catch (error) {
    console.error('[business-ai] Analysis error:', error);
    res.status(502).json({ error: 'A análise demorou demasiado ou falhou. Tenta novamente.' });
  }
});

app.get('/healthz', (_req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    status: shuttingDown ? 'shutting_down' : 'ok',
    uptimeSec: Math.floor(process.uptime()),
  });
});

app.get('/readyz', (_req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (shuttingDown) {
    res.status(503).json({ ok: false, status: 'shutting_down' });
    return;
  }
  const health = store.getHealthStatus();
  if (!health.ready) {
    res.status(503).json({ ok: false, status: 'degraded' });
    return;
  }
  res.status(200).json({
    ok: true,
    status: 'ready',
    backupAvailable: health.backupAvailable,
  });
});

app.use('/api', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (req.path.startsWith('/uploads/')) {
    next();
    return;
  }
  const result = apiGlobalLimiter.check(`api:${clientIp(req)}`);
  setRateLimitHeaders(res, result);
  if (!result.allowed) {
    res.status(429).json({ error: 'Too many requests. Please try again later.' });
    return;
  }
  next();
});




app.post('/api/integrations/stripe/connect', requireAuth, async (req: AuthedRequest, res) => {
  const rate = integrationLimiter.check(`integration:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas tentativas. Tenta novamente dentro de um minuto.' }); return; }
  if (!integrationEncryptionKey()) { res.status(503).json({ error: 'Falta configurar EMBER_INTEGRATION_ENCRYPTION_KEY no servidor.', code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED' }); return; }
  const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
  if (!key.startsWith('rk_') || key.length < 20 || key.length > 300) {
    res.status(400).json({ error: 'Usa uma Restricted API key da Stripe (rk_live_ ou rk_test_) com permissões apenas de leitura.' }); return;
  }
  try {
    const response = await callStripe(key, 'balance');
    if (response.status === 401 || response.status === 403) { res.status(400).json({ error: 'A Stripe rejeitou esta chave. Confirma que está ativa e tem permissão de leitura de saldo.' }); return; }
    if (!response.ok) { res.status(502).json({ error: 'Não foi possível validar a conta Stripe.' }); return; }
    const balance = await response.json() as { livemode?: boolean; available?: Array<{ currency?: string }> };
    const now = new Date().toISOString();
    const existing = getUserIntegration(req.user!.id, 'stripe');
    const record: StoredIntegration = {
      id: existing?.id || createId('int'),
      userId: req.user!.id,
      provider: 'stripe',
      encryptedSecret: encryptIntegrationSecret(key),
      metadata: { mode: balance.livemode ? 'live' : 'test', currency: balance.available?.[0]?.currency || 'unknown' },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) Object.assign(existing, record); else store.db.integrations.push(record);
    store.scheduleSave();
    res.json({ connected: true, mode: balance.livemode ? 'live' : 'test', currency: record.metadata.currency });
  } catch (error) {
    console.error('[integrations] Stripe connect failed:', error);
    res.status(502).json({ error: 'Não foi possível contactar a Stripe.' });
  }
});

app.get('/api/integrations/stripe/charges', requireAuth, async (req: AuthedRequest, res) => {
  const record = getUserIntegration(req.user!.id, 'stripe');
  if (!record) { res.status(404).json({ error: 'A conta Stripe ainda não está ligada.' }); return; }
  try {
    const response = await callStripe(decryptIntegrationSecret(record.encryptedSecret), 'charges?limit=100');
    if (!response.ok) { res.status(502).json({ error: 'Não foi possível obter pagamentos Stripe.' }); return; }
    const payload = await response.json() as { data?: Array<Record<string, unknown>> };
    const charges = (Array.isArray(payload.data) ? payload.data : []).map(charge => ({
      id: String(charge.id || ''),
      amount: Math.max(0, Number(charge.amount) - Number(charge.amount_refunded || 0)) / 100,
      currency: typeof charge.currency === 'string' ? charge.currency.toLowerCase() : 'unknown',
      createdAt: typeof charge.created === 'number' ? new Date(charge.created * 1000).toISOString() : '',
      status: charge.paid === true && charge.refunded !== true ? 'succeeded' : 'refunded_or_failed',
      description: typeof charge.description === 'string' ? charge.description.slice(0, 120) : 'Pagamento Stripe',
    }));
    res.json({ charges });
  } catch (error) {
    console.error('[integrations] Stripe charges failed:', error);
    res.status(502).json({ error: 'Falha ao consultar pagamentos Stripe.' });
  }
});

app.delete('/api/integrations/stripe', requireAuth, (req: AuthedRequest, res) => {
  const before = store.db.integrations.length;
  store.db.integrations = store.db.integrations.filter(item => !(item.userId === req.user!.id && item.provider === 'stripe'));
  if (store.db.integrations.length !== before) store.scheduleSave();
  res.json({ disconnected: true });
});

app.post('/api/integrations/woocommerce/connect', requireAuth, async (req: AuthedRequest, res) => {
  const rate = integrationLimiter.check(`integration:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas tentativas. Tenta novamente dentro de um minuto.' }); return; }
  if (!integrationEncryptionKey()) { res.status(503).json({ error: 'Falta configurar EMBER_INTEGRATION_ENCRYPTION_KEY no servidor.', code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED' }); return; }
  const storeUrl = typeof req.body?.storeUrl === 'string' ? req.body.storeUrl.trim() : '';
  const consumerKey = typeof req.body?.consumerKey === 'string' ? req.body.consumerKey.trim() : '';
  const consumerSecret = typeof req.body?.consumerSecret === 'string' ? req.body.consumerSecret.trim() : '';
  if (storeUrl.length > 500 || !consumerKey.startsWith('ck_') || !consumerSecret.startsWith('cs_') || consumerKey.length > 200 || consumerSecret.length > 200) {
    res.status(400).json({ error: 'URL ou chaves WooCommerce inválidas. Usa uma chave REST ck_ e um segredo cs_.' }); return;
  }
  try {
    const result = await callWooCommerce(storeUrl, consumerKey, consumerSecret, 'orders?per_page=1');
    if (result.status === 401 || result.status === 403) { res.status(400).json({ error: 'A WooCommerce rejeitou as chaves. Confirma as permissões REST.' }); return; }
    if (result.status < 200 || result.status >= 300 || !Array.isArray(result.body)) { res.status(502).json({ error: 'Não foi possível validar a loja WooCommerce. Confirma o URL e a API REST.' }); return; }
    const now = new Date().toISOString();
    const existing = getUserIntegration(req.user!.id, 'woocommerce');
    const record: StoredIntegration = {
      id: existing?.id || createId('int'),
      userId: req.user!.id,
      provider: 'woocommerce',
      encryptedSecret: encryptIntegrationSecret(JSON.stringify({ storeUrl, consumerKey, consumerSecret })),
      metadata: { storeUrl, verified: 'true' },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) Object.assign(existing, record); else store.db.integrations.push(record);
    store.scheduleSave();
    res.json({ connected: true, storeUrl });
  } catch (error) {
    console.error('[integrations] WooCommerce connect failed:', error);
    res.status(400).json({ error: 'Não foi possível ligar esta loja. Verifica se o endereço é público e usa HTTPS.' });
  }
});

app.get('/api/integrations/woocommerce/orders', requireAuth, async (req: AuthedRequest, res) => {
  const record = getUserIntegration(req.user!.id, 'woocommerce');
  if (!record) { res.status(404).json({ error: 'A loja WooCommerce ainda não está ligada.' }); return; }
  try {
    const credentials = JSON.parse(decryptIntegrationSecret(record.encryptedSecret)) as { storeUrl: string; consumerKey: string; consumerSecret: string };
    const result = await callWooCommerce(credentials.storeUrl, credentials.consumerKey, credentials.consumerSecret, 'orders?per_page=50&orderby=date&order=desc');
    if (result.status < 200 || result.status >= 300 || !Array.isArray(result.body)) { res.status(502).json({ error: 'Não foi possível sincronizar encomendas WooCommerce.' }); return; }
    const orders = (result.body as Array<Record<string, unknown>>).map(order => {
      const items = Array.isArray(order.line_items) ? order.line_items as Array<Record<string, unknown>> : [];
      return {
        id: String(order.id || ''),
        amount: Math.max(0, Number(order.total) || 0),
        currency: typeof order.currency === 'string' ? order.currency.toLowerCase() : 'unknown',
        createdAt: typeof order.date_created === 'string' ? order.date_created : '',
        status: typeof order.status === 'string' ? order.status : 'unknown',
        products: items.slice(0, 30).map(item => ({
          name: typeof item.name === 'string' ? item.name.slice(0, 120) : 'Produto WooCommerce',
          quantity: Math.max(1, Math.min(1000, Number(item.quantity) || 1)),
          revenue: Math.max(0, Number(item.total) || 0),
        })),
      };
    });
    res.json({ orders });
  } catch (error) {
    console.error('[integrations] WooCommerce orders failed:', error);
    res.status(502).json({ error: 'Falha ao consultar encomendas WooCommerce.' });
  }
});

app.delete('/api/integrations/woocommerce', requireAuth, (req: AuthedRequest, res) => {
  const before = store.db.integrations.length;
  store.db.integrations = store.db.integrations.filter(item => !(item.userId === req.user!.id && item.provider === 'woocommerce'));
  if (store.db.integrations.length !== before) store.scheduleSave();
  res.json({ disconnected: true });
});


app.post('/api/integrations/shopify/connect', requireAuth, async (req: AuthedRequest, res) => {
  const rate = integrationLimiter.check(`integration:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas tentativas. Tenta novamente dentro de um minuto.' }); return; }
  if (!integrationEncryptionKey()) { res.status(503).json({ error: 'Falta configurar EMBER_INTEGRATION_ENCRYPTION_KEY no servidor.', code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED' }); return; }
  const shopDomain = typeof req.body?.shopDomain === 'string' ? normalizeShopifyDomain(req.body.shopDomain) : null;
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!shopDomain || !token.startsWith('shpat_') || token.length < 20 || token.length > 300) {
    res.status(400).json({ error: 'Indica o domínio *.myshopify.com e um Admin API access token (shpat_) válido.' }); return;
  }
  try {
    const result = await callShopify(shopDomain, token, 'query { shop { name myshopifyDomain } }');
    if (result.status === 401 || result.status === 403) { res.status(400).json({ error: 'A Shopify rejeitou o token. Confirma o token e a permissão read_orders.' }); return; }
    const shop = result.payload.data?.shop as { name?: string; myshopifyDomain?: string } | undefined;
    if (result.status < 200 || result.status >= 300 || !shop?.myshopifyDomain || result.payload.errors?.length) {
      res.status(502).json({ error: 'Não foi possível validar a loja Shopify. Confirma o domínio e as permissões da app.' }); return;
    }
    const now = new Date().toISOString();
    const existing = getUserIntegration(req.user!.id, 'shopify');
    const record: StoredIntegration = {
      id: existing?.id || createId('int'),
      userId: req.user!.id,
      provider: 'shopify',
      encryptedSecret: encryptIntegrationSecret(JSON.stringify({ shopDomain, token })),
      metadata: { shopDomain, shopName: String(shop.name || shopDomain), verified: 'true' },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) Object.assign(existing, record); else store.db.integrations.push(record);
    store.scheduleSave();
    res.json({ connected: true, shopDomain, shopName: String(shop.name || shopDomain) });
  } catch (error) {
    console.error('[integrations] Shopify connect failed:', error);
    res.status(502).json({ error: 'Não foi possível contactar a Shopify. Verifica o domínio e tenta novamente.' });
  }
});

app.get('/api/integrations/shopify/orders', requireAuth, async (req: AuthedRequest, res) => {
  const rate = integrationLimiter.check(`integration_read:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas sincronizações. Tenta novamente dentro de um minuto.' }); return; }
  const record = getUserIntegration(req.user!.id, 'shopify');
  if (!record) { res.status(404).json({ error: 'A loja Shopify ainda não está ligada.' }); return; }
  try {
    const credentials = JSON.parse(decryptIntegrationSecret(record.encryptedSecret)) as { shopDomain: string; token: string };
    const query = `query EmberOrders($first: Int!) {
      orders(first: $first, sortKey: CREATED_AT, reverse: true) {
        edges { node {
          id name createdAt cancelledAt displayFinancialStatus
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 50) { edges { node {
            title quantity
            discountedTotalSet { shopMoney { amount currencyCode } }
          } } }
        } }
      }
    }`;
    const result = await callShopify(credentials.shopDomain, credentials.token, query, { first: 50 });
    if (result.status === 401 || result.status === 403) { res.status(502).json({ error: 'A Shopify recusou o acesso. Verifica se o token continua ativo.' }); return; }
    const edges = result.payload.data?.orders?.edges;
    if (result.status < 200 || result.status >= 300 || !Array.isArray(edges) || result.payload.errors?.length) {
      res.status(502).json({ error: 'Não foi possível sincronizar encomendas Shopify.' }); return;
    }
    const orders = edges.map((edge: any) => {
      const order = edge?.node || {};
      const money = order.totalPriceSet?.shopMoney || {};
      const itemEdges = Array.isArray(order.lineItems?.edges) ? order.lineItems.edges : [];
      return {
        id: String(order.id || order.name || ''),
        amount: Math.max(0, Number(money.amount) || 0),
        currency: String(money.currencyCode || 'unknown').toLowerCase(),
        createdAt: typeof order.createdAt === 'string' ? order.createdAt : '',
        status: order.cancelledAt ? 'cancelled' : String(order.displayFinancialStatus || 'unknown').toLowerCase(),
        products: itemEdges.slice(0, 50).map((itemEdge: any) => {
          const item = itemEdge?.node || {};
          const itemMoney = item.discountedTotalSet?.shopMoney || {};
          return {
            name: typeof item.title === 'string' ? item.title.slice(0, 120) : 'Produto Shopify',
            quantity: Math.max(1, Math.min(1000, Number(item.quantity) || 1)),
            revenue: Math.max(0, Number(itemMoney.amount) || 0),
          };
        }),
      };
    });
    res.json({ orders, shopDomain: credentials.shopDomain });
  } catch (error) {
    console.error('[integrations] Shopify orders failed:', error);
    res.status(502).json({ error: 'Falha ao consultar encomendas Shopify.' });
  }
});

app.delete('/api/integrations/shopify', requireAuth, (req: AuthedRequest, res) => {
  const before = store.db.integrations.length;
  store.db.integrations = store.db.integrations.filter(item => !(item.userId === req.user!.id && item.provider === 'shopify'));
  if (store.db.integrations.length !== before) store.scheduleSave();
  res.json({ disconnected: true });
});

app.get('/api/integrations', requireAuth, (req: AuthedRequest, res) => {
  const integrations = store.db.integrations.filter(item => item.userId === req.user!.id).map(item => ({
    provider: item.provider,
    connected: true,
    metadata: item.metadata,
    updatedAt: item.updatedAt,
  }));
  res.json({ integrations, encryptionConfigured: Boolean(integrationEncryptionKey()) });
});

app.post('/api/integrations/printify/connect', requireAuth, async (req: AuthedRequest, res) => {
  const rate = integrationLimiter.check(`integration:${req.user!.id}`);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) { res.status(429).json({ error: 'Demasiadas tentativas. Tenta novamente dentro de um minuto.' }); return; }
  if (!integrationEncryptionKey()) {
    res.status(503).json({ error: 'Falta configurar EMBER_INTEGRATION_ENCRYPTION_KEY no servidor (mínimo 32 caracteres).', code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED' });
    return;
  }
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token.length < 20 || token.length > 3000 || token.split('').some((char: string) => char.charCodeAt(0) <= 32)) {
    res.status(400).json({ error: 'O token Printify não parece válido. Confirma que copiaste o token completo.' });
    return;
  }
  try {
    const response = await callPrintify(token, 'shops.json');
    if (!response.ok) {
      res.status(response.status === 401 || response.status === 403 ? 400 : 502).json({ error: response.status === 401 || response.status === 403 ? 'A Printify rejeitou o token. Confirma-o e verifica as permissões.' : 'A Printify não está disponível neste momento.' });
      return;
    }
    const shops = await response.json() as Array<{ id: number | string; title?: string; sales_channel?: string }>;
    if (!Array.isArray(shops)) { res.status(502).json({ error: 'Resposta inesperada da Printify.' }); return; }
    const now = new Date().toISOString();
    const existing = getUserIntegration(req.user!.id, 'printify');
    const record: StoredIntegration = {
      id: existing?.id || createId('int'),
      userId: req.user!.id,
      provider: 'printify',
      encryptedSecret: encryptIntegrationSecret(token),
      metadata: { shopCount: String(shops.length), shopNames: shops.slice(0, 5).map(shop => String(shop.title || shop.id)).join(', ') },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) Object.assign(existing, record); else store.db.integrations.push(record);
    store.scheduleSave();
    res.json({ connected: true, shops: shops.map(shop => ({ id: String(shop.id), title: String(shop.title || 'Printify shop'), salesChannel: String(shop.sales_channel || '') })) });
  } catch (error) {
    console.error('[integrations] Printify connect failed:', error);
    res.status(502).json({ error: 'Não foi possível contactar a Printify. Tenta novamente.' });
  }
});

app.get('/api/integrations/printify/shops', requireAuth, async (req: AuthedRequest, res) => {
  const record = getUserIntegration(req.user!.id, 'printify');
  if (!record) { res.status(404).json({ error: 'A conta Printify ainda não está ligada.' }); return; }
  try {
    const response = await callPrintify(decryptIntegrationSecret(record.encryptedSecret), 'shops.json');
    if (!response.ok) { res.status(response.status === 401 ? 401 : 502).json({ error: 'Não foi possível obter as lojas Printify.' }); return; }
    const shops = await response.json();
    res.json({ shops });
  } catch (error) {
    console.error('[integrations] Printify shops failed:', error);
    res.status(502).json({ error: 'Falha ao consultar as lojas Printify.' });
  }
});

app.get('/api/integrations/printify/shops/:shopId/orders', requireAuth, async (req: AuthedRequest, res) => {
  const record = getUserIntegration(req.user!.id, 'printify');
  if (!record) { res.status(404).json({ error: 'A conta Printify ainda não está ligada.' }); return; }
  const shopId = String(req.params.shopId || '');
  if (!shopId || shopId.length > 20 || !shopId.split('').every(char => char >= '0' && char <= '9')) { res.status(400).json({ error: 'ID de loja inválido.' }); return; }
  try {
    const token = decryptIntegrationSecret(record.encryptedSecret);
    const shopsResponse = await callPrintify(token, 'shops.json');
    if (!shopsResponse.ok) { res.status(502).json({ error: 'Não foi possível validar a loja Printify.' }); return; }
    const shops = await shopsResponse.json() as Array<{ id: number | string }>;
    if (!Array.isArray(shops) || !shops.some(shop => String(shop.id) === shopId)) { res.status(404).json({ error: 'Esta loja não pertence à conta Printify ligada.' }); return; }
    const response = await callPrintify(token, `shops/${shopId}/orders.json?page=1&limit=50`);
    if (!response.ok) { res.status(502).json({ error: 'Não foi possível obter as encomendas Printify.' }); return; }
    const payload = await response.json() as { data?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
    const rawOrders = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : [];
    const orders = rawOrders.slice(0, 50).map(order => {
      const lineItems = Array.isArray(order.line_items) ? order.line_items as Array<Record<string, unknown>> : [];
      return {
        id: String(order.id || ''),
        amount: Math.max(0, Number(order.total_price) || 0) / 100,
        createdAt: typeof order.created_at === 'string' ? order.created_at : '',
        status: typeof order.status === 'string' ? order.status : 'unknown',
        products: lineItems.slice(0, 30).map(line => {
          const metadata = line.metadata && typeof line.metadata === 'object' ? line.metadata as Record<string, unknown> : {};
          const quantity = Math.max(1, Math.min(1000, Number(line.quantity) || 1));
          return {
            name: typeof metadata.title === 'string' ? metadata.title.slice(0, 120) : 'Produto Printify',
            quantity,
            revenue: Math.max(0, Number(metadata.price) || 0) / 100 * quantity,
          };
        }),
      };
    });
    res.json({ orders });
  } catch (error) {
    console.error('[integrations] Printify orders failed:', error);
    res.status(502).json({ error: 'Falha ao consultar encomendas Printify.' });
  }
});

app.delete('/api/integrations/printify', requireAuth, (req: AuthedRequest, res) => {
  const before = store.db.integrations.length;
  store.db.integrations = store.db.integrations.filter(item => !(item.userId === req.user!.id && item.provider === 'printify'));
  if (store.db.integrations.length !== before) store.scheduleSave();
  res.json({ disconnected: true });
});

// ========================
// AUTH ROUTES
// ========================
app.post('/api/auth/register', registerLimit, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const usernameRaw = typeof req.body?.username === 'string' ? req.body.username : '';
  const displayNameRaw = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!validateEmail(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const username = normalizeUsername(usernameRaw);
  if (username.length < 3 || username.length > 24) {
    res.status(400).json({ error: 'Username must be 3–24 characters (letters, numbers, _, ., -).' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }
  if (store.getUserByEmail(email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  if (store.getUserByUsername(username)) {
    res.status(409).json({ error: 'That username is already taken.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const user: StoredUser = {
    id: createId('usr'),
    email,
    username,
    displayName: (displayNameRaw || username).slice(0, 40),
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
  const token = store.createSession(user.id);
  store.scheduleSave();
  setSessionCookie(res, token);
  res.status(201).json({ token, user: store.toAuthUser(user) });
});

app.post('/api/auth/login', loginIpLimit, loginAccountLimit, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = store.getUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = store.createSession(user.id);
  setSessionCookie(res, token);
  res.json({ token, user: store.toAuthUser(user) });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.sessionToken) {
    const tokenHash = sha256(req.sessionToken);
    store.revokeSession(req.sessionToken);
    terminateSocketsForSession(tokenHash, 'Session logged out');
  }
  if (req.user && !socketsByUser.has(req.user.id)) {
    const left = store.leaveAllVoiceRooms(req.user.id);
    for (const cid of left) broadcastVoiceChannel(cid);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', forgotIpLimit, forgotAccountLimit, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!validateEmail(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  if (!passwordResetSender) {
    res.status(503).json({
      error:
        'Password recovery email delivery is not configured on this server. Please contact an administrator for assistance.',
      deliveryConfigured: false,
    });
    return;
  }

  const genericMessage =
    'If an account matches that email, a 6-digit recovery code has been sent to your inbox.';
  const user = store.getUserByEmail(email);
  if (!user) {
    res.json({ ok: true, deliveryConfigured: true, message: genericMessage });
    return;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const { codeHash, salt } = hashResetCode(code);
  const record = {
    email,
    codeHash,
    salt,
    attempts: 0,
    expiresAt: new Date(Date.now() + RESET_EXPIRY_MINUTES * 60 * 1000).toISOString(),
    used: false,
  };
  store.db.resetTokens = store.db.resetTokens.filter((t) => t.email !== email);
  store.db.resetTokens.push(record);
  store.scheduleSave();

  try {
    await passwordResetSender({
      to: email,
      code,
      expiresInMinutes: RESET_EXPIRY_MINUTES,
    });
  } catch {
    store.db.resetTokens = store.db.resetTokens.filter((t) => t !== record);
    store.scheduleSave();
    console.error('Password reset email delivery failed.');
  }

  res.json({ ok: true, deliveryConfigured: true, message: genericMessage });
});

app.post('/api/auth/reset-password', resetIpLimit, resetAccountLimit, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!validateEmail(email) || !/^\d{6}$/.test(code)) {
    res.status(400).json({ error: 'Enter your email and 6-digit recovery code.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }

  const now = Date.now();
  const activeRecord = store.db.resetTokens.find(
    (t) => t.email === email && !t.used && new Date(t.expiresAt).getTime() > now
  );
  if (!activeRecord) {
    res.status(400).json({ error: 'Invalid or expired recovery code.' });
    return;
  }

  if (!verifyResetCode(code, activeRecord)) {
    activeRecord.attempts = (activeRecord.attempts ?? 0) + 1;
    if (activeRecord.attempts >= MAX_RESET_ATTEMPTS) {
      activeRecord.used = true;
    }
    store.scheduleSave();
    res.status(400).json({ error: 'Invalid or expired recovery code.' });
    return;
  }

  const user = store.getUserByEmail(email);
  if (!user) {
    activeRecord.used = true;
    store.scheduleSave();
    res.status(400).json({ error: 'Invalid or expired recovery code.' });
    return;
  }

  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  activeRecord.used = true;
  store.revokeAllUserSessions(user.id);
  terminateSocketsForUser(user.id, null, 'Password reset');
  const token = store.createSession(user.id);
  store.scheduleSave();
  setSessionCookie(res, token);
  res.json({ ok: true, token, user: store.toAuthUser(user) });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: store.toAuthUser(req.user!) });
});

app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res) => {
  res.json(store.getBootstrapPayload(req.user!));
});

// ========================
// DISCOVERY & PULSE
// ========================
app.get('/api/discover', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '');
  const category = String(req.query.category || '');
  const servers = store.getPublicServers(q, category);
  const parties = store.getVisibleParties(req.user!.id);
  res.json({ servers, parties });
});

app.get('/api/pulse', requireAuth, (req: AuthedRequest, res) => {
  res.json({ pulse: store.getVisiblePulse(req.user!.id) });
});

// ========================
// GAMING PARTIES
// ========================
app.get('/api/parties', requireAuth, (req: AuthedRequest, res) => {
  res.json({ parties: store.getVisibleParties(req.user!.id) });
});

app.post('/api/parties', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const game = typeof req.body?.game === 'string' ? req.body.game.trim().slice(0, 60) : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 60) : '';
  const mode = typeof req.body?.mode === 'string' ? req.body.mode.trim().slice(0, 40) : 'Squad';
  const parsedMax = Number(req.body?.maxSize);
  const maxSize = Number.isFinite(parsedMax) ? Math.min(Math.max(Math.floor(parsedMax), 2), 20) : 5;
  const serverId = typeof req.body?.serverId === 'string' && req.body.serverId ? req.body.serverId : null;
  let voiceChannelId =
    typeof req.body?.voiceChannelId === 'string' && req.body.voiceChannelId ? req.body.voiceChannelId : null;

  if (!game) {
    res.status(400).json({ error: 'Enter a game name.' });
    return;
  }
  if (serverId) {
    const member = store.getServerMember(serverId, me.id);
    if (!member) {
      res.status(403).json({ error: 'You are not a member of that server.' });
      return;
    }
    if (voiceChannelId) {
      const ch = store.db.channels.find((c) => c.id === voiceChannelId && c.serverId === serverId && c.kind === 'voice');
      if (!ch) voiceChannelId = null;
    }
  } else {
    voiceChannelId = null;
  }

  const party: GamingParty = {
    id: createId('pty'),
    title: title || `${game} — ${mode}`,
    game,
    mode,
    hostId: me.id,
    serverId,
    voiceChannelId,
    maxSize,
    memberIds: [me.id],
    status: 'open',
    createdAt: new Date().toISOString(),
  };

  store.db.parties.push(party);
  me.gameActivity = {
    title: game,
    mode,
    partyNote: party.title,
    startedAt: party.createdAt,
  };
  const pulse = store.addPulse({
    kind: 'party',
    title: `${me.displayName} opened a party for ${game}`,
    body: `${party.title} · 1/${party.maxSize} players`,
    userId: me.id,
    serverId: serverId || undefined,
    channelId: voiceChannelId || undefined,
    partyId: party.id,
  });
  store.scheduleSave();
  broadcastPresence(me);
  broadcastPartyUpdate(party);
  broadcastPulse(pulse);

  res.status(201).json({ party: store.enrichParty(party, me.id) });
});

app.post('/api/parties/:partyId/join', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const party = store.db.parties.find((p) => p.id === String(req.params.partyId));
  if (!party || party.status === 'closed') {
    res.status(404).json({ error: 'Party not found or closed.' });
    return;
  }
  if (!party.memberIds.includes(me.id)) {
    if (party.memberIds.length >= party.maxSize) {
      res.status(409).json({ error: 'This party is full.' });
      return;
    }
    party.memberIds.push(me.id);
    if (party.memberIds.length >= party.maxSize) party.status = 'full';
    const notif = store.addNotification({
      userId: party.hostId,
      category: 'gaming',
      kind: 'party_invite',
      title: `${me.displayName} joined your party`,
      body: `${party.game} · ${party.memberIds.length}/${party.maxSize} players`,
      scopeType: 'party',
      scopeId: party.id,
      serverId: party.serverId || undefined,
    });
    if (notif) broadcastToUsers([party.hostId], 'notification:created', notif);
    store.scheduleSave();
  }
  broadcastPartyUpdate(party);
  res.json({ party: store.enrichParty(party, me.id) });
});

app.post('/api/parties/:partyId/leave', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const party = store.db.parties.find((p) => p.id === String(req.params.partyId));
  if (!party) {
    res.status(404).json({ error: 'Party not found.' });
    return;
  }
  party.memberIds = party.memberIds.filter((id) => id !== me.id);
  if (party.memberIds.length === 0 || party.hostId === me.id) {
    party.status = 'closed';
  } else if (party.status === 'full') {
    party.status = 'open';
  }
  store.scheduleSave();
  broadcastPartyUpdate(party);
  res.json({ ok: true, party: store.enrichParty(party, me.id) });
});

// ========================
// FILE & VOICE UPLOADS
// ========================
app.post('/api/upload', requireAuth, uploadWriteIpLimit, uploadWriteUserLimit, (req: AuthedRequest, res) => {
  const nameRaw = typeof req.body?.name === 'string' ? req.body.name : 'file';
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.toLowerCase().split(';')[0].trim() : '';
  const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
  const durationSec = typeof req.body?.durationSec === 'number' ? Math.min(Math.max(req.body.durationSec, 0), 600) : undefined;

  const allowed = ALLOWED_UPLOAD_TYPES.get(rawMime);
  if (!allowed) {
    res.status(400).json({ error: 'Unsupported file type. Upload images, voice clips (WebM/OGG/MP3/WAV/M4A), PDF, or text files.' });
    return;
  }
  const stripped = dataBase64.includes(',') ? dataBase64.slice(dataBase64.indexOf(',') + 1) : dataBase64;
  let buffer: Buffer;
  try {
    buffer = Buffer.from(stripped, 'base64');
  } catch {
    res.status(400).json({ error: 'Invalid file encoding.' });
    return;
  }
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    res.status(400).json({ error: 'File must be between 1 byte and 10 MB.' });
    return;
  }

  const filename = `${crypto.randomUUID()}${allowed.ext}`;
  const resolved = path.resolve(store.uploadsDir, filename);
  if (!resolved.startsWith(store.uploadsDir + path.sep)) {
    res.status(400).json({ error: 'Invalid file path.' });
    return;
  }
  fs.writeFileSync(resolved, buffer);
  const safeName = path.basename(nameRaw).replace(/[^\w.\- ()]/g, '_').slice(0, 80) || `attachment${allowed.ext}`;
  store.recordUpload({
    filename,
    uploaderId: req.user!.id,
    originalName: safeName,
    mimeType: rawMime,
    size: buffer.length,
    createdAt: new Date().toISOString(),
  });

  const attachment: MessageAttachment = {
    id: createId('att'),
    url: `/api/uploads/${filename}`,
    name: safeName,
    mimeType: rawMime,
    size: buffer.length,
    isImage: allowed.isImage,
    isAudio: allowed.isAudio,
    durationSec,
  };
  res.status(201).json({ attachment });
});

app.get('/api/uploads/:filename', requireAuth, uploadReadLimit, (req: AuthedRequest, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const resolved = path.resolve(store.uploadsDir, filename);
  if (!resolved.startsWith(store.uploadsDir + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  if (!store.canUserAccessUpload(req.user!.id, filename)) {
    res.status(403).json({ error: 'You do not have permission to access this file.' });
    return;
  }
  const ext = path.extname(filename).toLowerCase();
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization');
  if (!mime.startsWith('image/') && !mime.startsWith('audio/')) {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  }
  fs.createReadStream(resolved).pipe(res);
});

// ========================
// USER PROFILE, GAME ACTIVITY & REPORTS
// ========================
app.patch('/api/users/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const body = req.body || {};

  if (typeof body.username === 'string') {
    const nextUsername = normalizeUsername(body.username);
    if (nextUsername.length < 3 || nextUsername.length > 24) {
      res.status(400).json({ error: 'Username must be 3–24 characters.' });
      return;
    }
    const existing = store.getUserByUsername(nextUsername);
    if (existing && existing.id !== user.id) {
      res.status(409).json({ error: 'Username is already taken.' });
      return;
    }
    user.username = nextUsername;
  }
  if (typeof body.displayName === 'string') {
    const val = body.displayName.trim();
    if (val.length < 1 || val.length > 40) {
      res.status(400).json({ error: 'Display name must be 1–40 characters.' });
      return;
    }
    user.displayName = val;
  }
  if (typeof body.bio === 'string') user.bio = body.bio.trim().slice(0, 280);
  if (typeof body.customStatus === 'string') user.customStatus = body.customStatus.trim().slice(0, 80);
  if (body.avatarUrl === null || typeof body.avatarUrl === 'string') {
    if (!isValidSafeUrl(body.avatarUrl)) {
      res.status(400).json({ error: 'Invalid avatar URL.' });
      return;
    }
    if (!canReferenceUrl(user.id, body.avatarUrl)) {
      res.status(403).json({ error: 'You do not have access to that uploaded file.' });
      return;
    }
    user.avatarUrl = body.avatarUrl || null;
  }
  if (typeof body.status === 'string' && ['online', 'idle', 'dnd', 'offline'].includes(body.status)) {
    user.status = body.status as PresenceStatus;
  }
  if (body.gameActivity === null) {
    user.gameActivity = null;
  } else if (body.gameActivity && typeof body.gameActivity === 'object') {
    const ga = body.gameActivity as Partial<GameActivity>;
    const title = typeof ga.title === 'string' ? ga.title.trim().slice(0, 60) : '';
    if (title) {
      const nextActivity: GameActivity = {
        title,
        mode: typeof ga.mode === 'string' ? ga.mode.trim().slice(0, 40) : '',
        partyNote: typeof ga.partyNote === 'string' ? ga.partyNote.trim().slice(0, 80) : '',
        startedAt: new Date().toISOString(),
      };
      const changed = user.gameActivity?.title !== nextActivity.title;
      user.gameActivity = nextActivity;
      if (changed && user.settings.privacy.showGameActivity) {
        const pulse = store.addPulse({
          kind: 'game',
          title: `${user.displayName} started playing ${nextActivity.title}`,
          body: nextActivity.mode || nextActivity.partyNote || 'Live activity',
          userId: user.id,
        });
        broadcastPulse(pulse);
      }
    } else {
      user.gameActivity = null;
    }
  }

  if (body.settings && typeof body.settings === 'object') {
    const s = body.settings;
    if (s.privacy && typeof s.privacy === 'object') {
      user.settings.privacy = {
        allowFriendRequests: Boolean(s.privacy.allowFriendRequests ?? user.settings.privacy.allowFriendRequests),
        allowDMsFromServerMembers: Boolean(s.privacy.allowDMsFromServerMembers ?? user.settings.privacy.allowDMsFromServerMembers),
        showOnlineStatus: Boolean(s.privacy.showOnlineStatus ?? user.settings.privacy.showOnlineStatus),
        showGameActivity: Boolean(s.privacy.showGameActivity ?? user.settings.privacy.showGameActivity),
      };
    }
    if (s.notifications && typeof s.notifications === 'object') {
      user.settings.notifications = {
        desktopEnabled: Boolean(s.notifications.desktopEnabled ?? user.settings.notifications.desktopEnabled),
        soundEnabled: Boolean(s.notifications.soundEnabled ?? user.settings.notifications.soundEnabled),
        mentionsOnly: Boolean(s.notifications.mentionsOnly ?? user.settings.notifications.mentionsOnly),
        muteAll: Boolean(s.notifications.muteAll ?? user.settings.notifications.muteAll),
        muteDirect: Boolean(s.notifications.muteDirect ?? user.settings.notifications.muteDirect),
        muteGaming: Boolean(s.notifications.muteGaming ?? user.settings.notifications.muteGaming),
        muteCommunity: Boolean(s.notifications.muteCommunity ?? user.settings.notifications.muteCommunity),
      };
    }
    if (s.appearance && typeof s.appearance === 'object') {
      const theme = s.appearance.theme === 'light' ? 'light' : s.appearance.theme === 'dark' ? 'dark' : user.settings.appearance.theme;
      const density = s.appearance.density === 'compact' ? 'compact' : s.appearance.density === 'comfortable' ? 'comfortable' : user.settings.appearance.density;
      const fontScale = ['sm', 'md', 'lg'].includes(s.appearance.fontScale) ? s.appearance.fontScale : user.settings.appearance.fontScale;
      const reducedMotion = Boolean(s.appearance.reducedMotion ?? user.settings.appearance.reducedMotion);
      user.settings.appearance = { theme, density, fontScale, accentPreset: 'crimson', reducedMotion };
    }
    if (Array.isArray(s.favoriteServerIds)) {
      user.settings.favoriteServerIds = s.favoriteServerIds
        .filter((id: unknown): id is string => typeof id === 'string')
        .slice(0, 20);
    }
    if (Array.isArray(s.shortcuts)) {
      user.settings.shortcuts = s.shortcuts
        .filter((sc: unknown) => sc && typeof sc === 'object' && typeof (sc as { label?: string }).label === 'string')
        .slice(0, 12);
    }
  }

  store.scheduleSave();
  broadcastPresence(user);
  const audience = store.getAudienceForUser(user.id);
  broadcastToUsers(audience, 'user:updated', store.toPublicUser(user));
  res.json({ user: store.toAuthUser(user) });
});

app.post('/api/users/me/change-password', requireAuth, changePasswordLimit, (req: AuthedRequest, res) => {
  const user = req.user!;
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }
  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  store.revokeAllUserSessions(user.id, req.sessionToken);
  terminateSocketsForUser(
    user.id,
    req.sessionToken ? sha256(req.sessionToken) : null,
    'Password changed'
  );
  store.scheduleSave();
  res.json({ ok: true });
});

app.get('/api/users/search', requireAuth, userSearchLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) {
    res.json({ users: [] });
    return;
  }
  const matches = store.db.users
    .filter((u) => u.id !== me.id && (u.username.includes(q) || u.displayName.toLowerCase().includes(q)))
    .slice(0, 15)
    .map((u) => store.toPublicUser(u, me.id));
  res.json({ users: matches });
});

app.post('/api/users/:userId/block', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const targetId = String(req.params.userId);
  if (targetId === me.id) {
    res.status(400).json({ error: 'You cannot block yourself.' });
    return;
  }
  if (!store.getUserById(targetId)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (!me.blockedUserIds.includes(targetId)) me.blockedUserIds.push(targetId);
  store.db.friendships = store.db.friendships.filter(
    (f) => !((f.requesterId === me.id && f.recipientId === targetId) || (f.requesterId === targetId && f.recipientId === me.id))
  );
  store.scheduleSave();
  broadcastToUsers([me.id, targetId], 'friendship:sync', {});
  res.json({ blockedUserIds: me.blockedUserIds });
});

app.delete('/api/users/:userId/block', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  me.blockedUserIds = me.blockedUserIds.filter((id) => id !== String(req.params.userId));
  store.scheduleSave();
  res.json({ blockedUserIds: me.blockedUserIds });
});

app.post('/api/reports', requireAuth, reportCreateLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId : '';
  const serverId = typeof req.body?.serverId === 'string' && req.body.serverId ? req.body.serverId : null;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 80) : '';
  const details = typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 500) : '';
  if (!store.getUserById(targetUserId) || !reason) {
    res.status(400).json({ error: 'Valid target user and reason are required.' });
    return;
  }
  const report: UserReport = {
    id: createId('rpt'),
    reporterId: me.id,
    targetUserId,
    serverId,
    reason,
    details,
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  store.db.reports.push(report);
  store.scheduleSave();
  if (serverId) broadcastServerSnapshot(serverId);
  res.status(201).json({ ok: true, reportId: report.id });
});

app.patch('/api/servers/:serverId/reports/:reportId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const reportId = String(req.params.reportId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || (!ctx.perms.manageModeration && !ctx.perms.administrator)) {
    res.status(403).json({ error: 'You need moderation permission.' });
    return;
  }
  const report = store.db.reports.find((r) => r.id === reportId && r.serverId === serverId);
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  if (req.body?.status === 'reviewed' || req.body?.status === 'dismissed' || req.body?.status === 'open') {
    report.status = req.body.status;
  }
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

// ========================
// SERVERS & PUBLIC JOIN
// ========================
app.post('/api/servers', requireAuth, serverCreateLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const iconUrl = typeof req.body?.iconUrl === 'string' ? req.body.iconUrl.trim() : null;
  const template =
    req.body?.template === 'gaming' ? 'gaming' : req.body?.template === 'blank' ? 'blank' : 'community';
  const isPublic = Boolean(req.body?.isPublic);
  const category = typeof req.body?.category === 'string' ? req.body.category : 'Gaming';
  const tags = Array.isArray(req.body?.tags)
    ? req.body.tags.filter((t: unknown): t is string => typeof t === 'string')
    : [];

  if (name.length < 2 || name.length > 64) {
    res.status(400).json({ error: 'Server name must be 2–64 characters.' });
    return;
  }
  if (!isValidSafeUrl(iconUrl)) {
    res.status(400).json({ error: 'Invalid server icon URL.' });
    return;
  }
  if (!canReferenceUrl(me.id, iconUrl)) {
    res.status(403).json({ error: 'You do not have access to that uploaded file.' });
    return;
  }

  const snap = store.createServerWithDefaults(me.id, {
    name,
    description,
    iconUrl,
    template,
    isPublic,
    category,
    tags,
  });
  broadcastToUsers([me.id], 'server:sync', snap);
  res.status(201).json(snap);
});

app.post('/api/servers/:serverId/join', requireAuth, serverJoinLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const server = store.db.servers.find((s) => s.id === String(req.params.serverId));
  if (!server || !server.isPublic) {
    res.status(404).json({ error: 'Public server not found.' });
    return;
  }
  if (!store.getServerMember(server.id, me.id)) {
    store.db.members.push({
      userId: me.id,
      serverId: server.id,
      roleIds: [],
      nickname: null,
      joinedAt: new Date().toISOString(),
    });
    const pulse = store.addPulse({
      kind: 'server_join',
      title: `${me.displayName} joined ${server.name}`,
      body: `Discovered in Community Hub · ${server.category}`,
      userId: me.id,
      serverId: server.id,
    });
    store.scheduleSave();
    broadcastPulse(pulse);
  }
  broadcastServerSnapshot(server.id);
  res.json(store.buildServerSnapshot(server.id, me.id));
});

app.get('/api/servers/:serverId', requireAuth, (req: AuthedRequest, res) => {
  const snap = store.buildServerSnapshot(String(req.params.serverId), req.user!.id);
  if (!snap) {
    res.status(404).json({ error: 'Server not found or access denied.' });
    return;
  }
  res.json(snap);
});

app.patch('/api/servers/:serverId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageServer) {
    res.status(403).json({ error: 'You need Manage Server permission.' });
    return;
  }
  if (typeof req.body?.name === 'string') {
    const n = req.body.name.trim();
    if (n.length < 2 || n.length > 64) {
      res.status(400).json({ error: 'Server name must be 2–64 characters.' });
      return;
    }
    ctx.server.name = n;
  }
  if (typeof req.body?.description === 'string') ctx.server.description = req.body.description.trim().slice(0, 280);
  if (typeof req.body?.isPublic === 'boolean') {
    ctx.server.isPublic = req.body.isPublic;
    ctx.server.isDiscoverable = req.body.isPublic;
  }
  if (typeof req.body?.category === 'string') ctx.server.category = req.body.category.trim().slice(0, 32);
  if (Array.isArray(req.body?.tags)) {
    ctx.server.tags = req.body.tags
      .filter((t: unknown): t is string => typeof t === 'string')
      .map((t: string) => t.trim().toLowerCase().slice(0, 20))
      .filter(Boolean)
      .slice(0, 5);
  }
  if (req.body?.iconUrl === null || typeof req.body?.iconUrl === 'string') {
    if (!isValidSafeUrl(req.body.iconUrl)) {
      res.status(400).json({ error: 'Invalid server icon URL.' });
      return;
    }
    if (!canReferenceUrl(req.user!.id, req.body.iconUrl)) {
      res.status(403).json({ error: 'You do not have access to that uploaded file.' });
      return;
    }
    ctx.server.iconUrl = req.body.iconUrl || null;
  }
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json(store.buildServerSnapshot(serverId, req.user!.id));
});

app.delete('/api/servers/:serverId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const server = store.db.servers.find((s) => s.id === serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found.' });
    return;
  }
  if (server.ownerId !== req.user!.id) {
    res.status(403).json({ error: 'Only the server owner can delete this server.' });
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
  store.db.messages = store.db.messages.filter((m) => !(m.scopeType === 'channel' && channelIds.has(m.scopeId)));
  store.db.parties = store.db.parties.filter((p) => p.serverId !== serverId);
  store.scheduleSave();
  broadcastToUsers(memberIds, 'server:deleted', { serverId });
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/leave', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const server = store.db.servers.find((s) => s.id === serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found.' });
    return;
  }
  if (server.ownerId === req.user!.id) {
    res.status(400).json({ error: 'Server owners cannot leave. Delete the server instead.' });
    return;
  }
  store.db.members = store.db.members.filter((m) => !(m.serverId === serverId && m.userId === req.user!.id));
  const left = store.leaveAllVoiceRooms(req.user!.id);
  for (const cid of left) broadcastVoiceChannel(cid);
  store.scheduleSave();
  broadcastToUsers([req.user!.id], 'server:deleted', { serverId });
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

app.delete('/api/servers/:serverId/members/:userId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const targetId = String(req.params.userId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.kickMembers) {
    res.status(403).json({ error: 'You do not have permission to remove members.' });
    return;
  }
  if (targetId === ctx.server.ownerId) {
    res.status(400).json({ error: 'Cannot remove the server owner.' });
    return;
  }
  const targetMember = store.getServerMember(serverId, targetId);
  if (!targetMember) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'Use leave server to remove yourself.' });
    return;
  }
  if (!canManageMember(req.user!.id, ctx.server, ctx.roles, ctx.member, targetMember)) {
    res.status(403).json({ error: 'You cannot remove a member with an equal or higher role.' });
    return;
  }
  store.db.members = store.db.members.filter((m) => !(m.serverId === serverId && m.userId === targetId));
  const left = store.leaveAllVoiceRooms(targetId);
  for (const cid of left) broadcastVoiceChannel(cid);
  store.scheduleSave();
  broadcastToUsers([targetId], 'server:deleted', { serverId });
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

app.patch('/api/servers/:serverId/members/:userId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const targetId = String(req.params.userId);
  const actorId = req.user!.id;
  const ctx = store.getServerPermissions(serverId, actorId);
  if (!ctx || !ctx.member) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const isOwner = ctx.server.ownerId === actorId;
  const targetMember = store.getServerMember(serverId, targetId);
  if (!targetMember) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  if (Array.isArray(req.body?.roleIds)) {
    if (!ctx.perms.manageRoles && !ctx.perms.administrator) {
      res.status(403).json({ error: 'You need Manage Roles permission.' });
      return;
    }
    if (!isOwner && targetId !== actorId && !canManageMember(actorId, ctx.server, ctx.roles, ctx.member, targetMember)) {
      res.status(403).json({ error: 'You cannot manage roles for a member with an equal or higher role.' });
      return;
    }
    const assignableRoles = new Map(ctx.roles.filter((r) => !r.isDefault).map((r) => [r.id, r]));
    const requestedIds: string[] = Array.from(
      new Set<string>(
        req.body.roleIds.filter((id: unknown): id is string => typeof id === 'string' && assignableRoles.has(id))
      )
    );
    const currentSet = new Set(targetMember.roleIds.filter((id) => assignableRoles.has(id)));
    const requestedSet = new Set(requestedIds);

    if (!isOwner) {
      const actorPos = getMemberHighestPosition(actorId, ctx.server, ctx.roles, ctx.member);
      const changedIds = new Set<string>();
      for (const id of requestedSet) if (!currentSet.has(id)) changedIds.add(id);
      for (const id of currentSet) if (!requestedSet.has(id)) changedIds.add(id);

      for (const roleId of changedIds) {
        const role = assignableRoles.get(roleId);
        if (!role) continue;
        if (role.position >= actorPos) {
          res.status(403).json({ error: 'You cannot assign or remove a role at or above your highest role.' });
          return;
        }
        if (requestedSet.has(roleId) && !hasAllPermissions(ctx.perms, role.permissions)) {
          res.status(403).json({ error: 'You cannot assign a role with permissions you do not have.' });
          return;
        }
      }
    }

    targetMember.roleIds = requestedIds;
  }
  if (req.body?.nickname === null || typeof req.body?.nickname === 'string') {
    if (targetId !== actorId && !ctx.perms.manageServer) {
      res.status(403).json({ error: 'Cannot edit another member nickname.' });
      return;
    }
    if (!isOwner && targetId !== actorId && !canManageMember(actorId, ctx.server, ctx.roles, ctx.member, targetMember)) {
      res.status(403).json({ error: 'You cannot edit the nickname of a member with an equal or higher role.' });
      return;
    }
    targetMember.nickname = req.body.nickname ? req.body.nickname.trim().slice(0, 32) : null;
  }
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

// ========================
// ROLES & INVITES
// ========================
app.post('/api/servers/:serverId/roles', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const actorId = req.user!.id;
  const ctx = store.getServerPermissions(serverId, actorId);
  if (!ctx || !ctx.perms.manageRoles) {
    res.status(403).json({ error: 'You need Manage Roles permission.' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : '';
  const color = typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : '#dc2626';
  if (!name) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const isOwner = ctx.server.ownerId === actorId;
  const permissions = sanitizeRolePermissions(req.body?.permissions || {});
  if (!isOwner) {
    const forbidden = getForbiddenPermissionGrants(ctx.perms, permissions);
    if (forbidden.length > 0) {
      res.status(403).json({ error: 'You cannot grant permissions you do not have.' });
      return;
    }
  }

  let position: number;
  if (isOwner) {
    const maxPos = ctx.roles.reduce((m, r) => Math.max(m, r.position), 0);
    position = maxPos + 1;
  } else {
    const actorPos = getMemberHighestPosition(actorId, ctx.server, ctx.roles, ctx.member);
    if (actorPos <= 0) {
      res.status(403).json({ error: 'Your role position is too low to create roles.' });
      return;
    }
    const maxBelow = ctx.roles
      .filter((r) => r.position < actorPos)
      .reduce((m, r) => Math.max(m, r.position), 0);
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

  const role: Role = {
    id: createId('role'),
    serverId,
    name,
    color,
    position,
    isDefault: false,
    permissions,
  };
  store.db.roles.push(role);
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.status(201).json({ role });
});

app.patch('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const actorId = req.user!.id;
  const ctx = store.getServerPermissions(serverId, actorId);
  if (!ctx || !ctx.perms.manageRoles) {
    res.status(403).json({ error: 'You need Manage Roles permission.' });
    return;
  }
  const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
  if (!role) {
    res.status(404).json({ error: 'Role not found.' });
    return;
  }
  const isOwner = ctx.server.ownerId === actorId;
  if (!isOwner && !canManageRole(actorId, ctx.server, ctx.roles, ctx.member, role)) {
    res.status(403).json({ error: 'You cannot edit a role at or above your highest role.' });
    return;
  }
  if (req.body?.permissions && typeof req.body.permissions === 'object') {
    const nextPermissions = sanitizeRolePermissions(req.body.permissions);
    if (!isOwner) {
      const forbidden = getForbiddenPermissionGrants(ctx.perms, nextPermissions, role.permissions);
      if (forbidden.length > 0) {
        res.status(403).json({ error: 'You cannot modify or grant permissions you do not have.' });
        return;
      }
    }
    role.permissions = nextPermissions;
  }
  if (typeof req.body?.name === 'string' && !role.isDefault) role.name = req.body.name.trim().slice(0, 32) || role.name;
  if (typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) role.color = req.body.color;
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ role });
});

app.delete('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const actorId = req.user!.id;
  const ctx = store.getServerPermissions(serverId, actorId);
  if (!ctx || !ctx.perms.manageRoles) {
    res.status(403).json({ error: 'You need Manage Roles permission.' });
    return;
  }
  const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
  if (!role || role.isDefault) {
    res.status(400).json({ error: 'Default role cannot be deleted.' });
    return;
  }
  if (!canManageRole(actorId, ctx.server, ctx.roles, ctx.member, role)) {
    res.status(403).json({ error: 'You cannot delete a role at or above your highest role.' });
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

app.post('/api/servers/:serverId/invites', requireAuth, inviteCreateLimit, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.createInvites) {
    res.status(403).json({ error: 'You do not have permission to create invites.' });
    return;
  }
  const maxUses = typeof req.body?.maxUses === 'number' && req.body.maxUses > 0 ? Math.floor(req.body.maxUses) : null;
  const expiresInHours = typeof req.body?.expiresInHours === 'number' && req.body.expiresInHours > 0 ? req.body.expiresInHours : null;
  const invite = {
    code: createInviteCode(),
    serverId,
    createdBy: req.user!.id,
    expiresAt: expiresInHours ? new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString() : null,
    maxUses,
    uses: 0,
    createdAt: new Date().toISOString(),
  };
  store.db.invites.push(invite);
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.status(201).json({ invite });
});

app.post('/api/invites/:code/join', requireAuth, inviteJoinLimit, (req: AuthedRequest, res) => {
  const rawCode = String(req.params.code || '').trim();
  const code = rawCode.includes('/') ? rawCode.split('/').filter(Boolean).pop() || rawCode : rawCode;
  const invite = store.db.invites.find((i) => i.code.toLowerCase() === code.toLowerCase());
  if (!invite) {
    res.status(404).json({ error: 'Invite code not found.' });
    return;
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= Date.now()) {
    res.status(410).json({ error: 'This invite has expired.' });
    return;
  }
  if (invite.maxUses !== null && invite.uses >= invite.maxUses) {
    res.status(410).json({ error: 'This invite has reached its usage limit.' });
    return;
  }
  const server = store.db.servers.find((s) => s.id === invite.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server no longer exists.' });
    return;
  }
  if (!store.getServerMember(server.id, req.user!.id)) {
    store.db.members.push({
      userId: req.user!.id,
      serverId: server.id,
      roleIds: [],
      nickname: null,
      joinedAt: new Date().toISOString(),
    });
    invite.uses += 1;
    const notif = store.addNotification({
      userId: server.ownerId,
      category: 'community',
      kind: 'server_join',
      title: `New member in ${server.name}`,
      body: `${req.user!.displayName} (@${req.user!.username}) joined via invite link.`,
      scopeType: 'server',
      scopeId: server.id,
      serverId: server.id,
    });
    if (notif) broadcastToUsers([server.ownerId], 'notification:created', notif);
    store.scheduleSave();
  }
  broadcastServerSnapshot(server.id);
  res.json(store.buildServerSnapshot(server.id, req.user!.id));
});

// ========================
// CATEGORIES, CHANNELS & SMART ROOMS
// ========================
app.post('/api/servers/:serverId/categories', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
  if (!name) {
    res.status(400).json({ error: 'Category name is required.' });
    return;
  }
  const category: Category = {
    id: createId('cat'),
    serverId,
    name,
    position: store.db.categories.filter((c) => c.serverId === serverId).length,
  };
  store.db.categories.push(category);
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.status(201).json({ category });
});

app.delete('/api/servers/:serverId/categories/:categoryId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const categoryId = String(req.params.categoryId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  store.db.categories = store.db.categories.filter((c) => !(c.id === categoryId && c.serverId === serverId));
  for (const ch of store.db.channels) if (ch.serverId === serverId && ch.categoryId === categoryId) ch.categoryId = null;
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/channels', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  const kind: ChannelKind =
    req.body?.kind === 'voice' ? 'voice' : req.body?.kind === 'announcement' ? 'announcement' : 'text';
  const rawName = String(req.body?.name || '').trim();
  const name = kind === 'voice' ? rawName.slice(0, 48) : normalizeChannelName(rawName);
  if (name.length < 1) {
    res.status(400).json({ error: 'Channel name is required.' });
    return;
  }
  const smartMode: SmartRoomMode = ['gaming', 'event', 'lfg', 'discussion'].includes(req.body?.smartMode)
    ? req.body.smartMode
    : 'none';
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 180) : '';
  const categoryId = typeof req.body?.categoryId === 'string' && req.body.categoryId ? req.body.categoryId : null;
  if (categoryId && !store.db.categories.some((c) => c.id === categoryId && c.serverId === serverId)) {
    res.status(400).json({ error: 'Category does not belong to this server.' });
    return;
  }
  const isPrivate = Boolean(req.body?.isPrivate);
  const validRoleIds = new Set(ctx.roles.map((r) => r.id));
  const allowedRoleIds = Array.isArray(req.body?.allowedRoleIds)
    ? req.body.allowedRoleIds.filter((id: unknown) => typeof id === 'string' && validRoleIds.has(id))
    : [];

  const channel: Channel = {
    id: createId('ch'),
    serverId,
    categoryId,
    name,
    topic,
    kind,
    smartMode,
    smartMeta: typeof req.body?.smartMeta === 'string' ? req.body.smartMeta.trim().slice(0, 60) : undefined,
    isPrivate,
    allowedRoleIds,
    overrides: [],
    position: store.db.channels.filter((c) => c.serverId === serverId && c.categoryId === categoryId).length,
    lastMessageAt: null,
    createdAt: new Date().toISOString(),
  };

  store.db.channels.push(channel);
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.status(201).json({ channel });
});

// One-click SMART ROOM launcher (creates linked text + voice room organized under Smart Rooms category)
app.post('/api/servers/:serverId/smart-room', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const serverId = String(req.params.serverId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 40) : '';
  const smartMode: SmartRoomMode = ['gaming', 'event', 'lfg', 'discussion'].includes(req.body?.mode)
    ? req.body.mode
    : 'gaming';
  const createVoice = Boolean(req.body?.createVoice ?? true);
  if (!title) {
    res.status(400).json({ error: 'Provide a room title.' });
    return;
  }

  let smartCat = store.db.categories.find((c) => c.serverId === serverId && c.name.toLowerCase() === 'smart rooms');
  if (!smartCat) {
    smartCat = {
      id: createId('cat'),
      serverId,
      name: 'Smart Rooms',
      position: store.db.categories.filter((c) => c.serverId === serverId).length,
    };
    store.db.categories.push(smartCat);
  }

  const now = new Date().toISOString();
  const textChannel: Channel = {
    id: createId('ch'),
    serverId,
    categoryId: smartCat.id,
    name: normalizeChannelName(title) || 'session',
    topic: `Smart Room (${smartMode}) created by ${me.displayName}`,
    kind: 'text',
    smartMode,
    smartMeta: title,
    isPrivate: false,
    allowedRoleIds: [],
    overrides: [],
    position: store.db.channels.filter((c) => c.serverId === serverId && c.categoryId === smartCat!.id).length,
    lastMessageAt: null,
    createdAt: now,
  };
  store.db.channels.push(textChannel);

  let voiceChannel: Channel | null = null;
  if (createVoice) {
    voiceChannel = {
      id: createId('ch'),
      serverId,
      categoryId: smartCat.id,
      name: `${title} Voice`,
      topic: `Voice comms for ${title}`,
      kind: 'voice',
      smartMode,
      smartMeta: title,
      isPrivate: false,
      allowedRoleIds: [],
      overrides: [],
      position: textChannel.position + 1,
      lastMessageAt: null,
      createdAt: now,
    };
    store.db.channels.push(voiceChannel);
  }

  const pulse = store.addPulse({
    kind: 'smart_room',
    title: `${me.displayName} spun up Smart Room “${title}”`,
    body: `${ctx.server.name} · ${smartMode}`,
    userId: me.id,
    serverId,
    channelId: textChannel.id,
  });

  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  broadcastPulse(pulse);
  res.status(201).json({ textChannel, voiceChannel });
});

app.patch('/api/servers/:serverId/channels/:channelId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const channelId = String(req.params.channelId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  const channel = store.db.channels.find((c) => c.id === channelId && c.serverId === serverId);
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  if (typeof req.body?.name === 'string') {
    const n = channel.kind === 'voice' ? req.body.name.trim().slice(0, 48) : normalizeChannelName(req.body.name);
    if (n) channel.name = n;
  }
  if (typeof req.body?.topic === 'string') channel.topic = req.body.topic.trim().slice(0, 180);
  if (typeof req.body?.isPrivate === 'boolean') channel.isPrivate = req.body.isPrivate;
  if (req.body?.categoryId === null || typeof req.body?.categoryId === 'string') {
    const nextCategoryId = req.body.categoryId || null;
    if (nextCategoryId && !store.db.categories.some((c) => c.id === nextCategoryId && c.serverId === serverId)) {
      res.status(400).json({ error: 'Category does not belong to this server.' });
      return;
    }
    channel.categoryId = nextCategoryId;
  }
  if (['none', 'gaming', 'event', 'lfg', 'discussion'].includes(req.body?.smartMode)) {
    channel.smartMode = req.body.smartMode;
  }
  if (Array.isArray(req.body?.allowedRoleIds)) {
    const validRoleIds = new Set(ctx.roles.map((r) => r.id));
    channel.allowedRoleIds = req.body.allowedRoleIds.filter((id: unknown) => typeof id === 'string' && validRoleIds.has(id));
  }
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ channel });
});

app.delete('/api/servers/:serverId/channels/:channelId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const channelId = String(req.params.channelId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageChannels) {
    res.status(403).json({ error: 'You need Manage Channels permission.' });
    return;
  }
  store.voiceRooms.delete(channelId);
  store.db.channels = store.db.channels.filter((c) => !(c.id === channelId && c.serverId === serverId));
  store.db.messages = store.db.messages.filter((m) => !(m.scopeType === 'channel' && m.scopeId === channelId));
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ ok: true });
});

// ========================
// MESSAGES, PINS & SEARCH
// ========================
app.get('/api/messages/:scopeType(channel|dm)/:scopeId', requireAuth, (req: AuthedRequest, res) => {
  const scopeType = req.params.scopeType === 'dm' ? 'dm' : 'channel';
  const scopeId = String(req.params.scopeId);
  if (!canReadScope(req.user!.id, scopeType, scopeId)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const pinnedOnly = req.query.pinned === 'true';
  const parsedLimit = Number(req.query.limit);
  const limitNum = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 200) : 80;

  let list = store.db.messages.filter((m) => m.scopeType === scopeType && m.scopeId === scopeId && !m.deleted);
  if (pinnedOnly) list = list.filter((m) => m.pinned);
  if (q) list = list.filter((m) => m.content.toLowerCase().includes(q));
  res.json({ messages: list.slice(-limitNum).map((m) => store.enrichMessage(m, req.user!.id)) });
});

app.post('/api/messages/:scopeType(channel|dm)/:scopeId', requireAuth, messageSendLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const scopeType = req.params.scopeType === 'dm' ? 'dm' : 'channel';
  const scopeId = String(req.params.scopeId);

  const check = store.checkMessageSendPermission(me.id, scopeType, scopeId);
  if (!check.allowed) {
    res.status(check.status).json({ error: check.error || 'Forbidden.' });
    return;
  }

  const content = typeof req.body?.content === 'string' ? req.body.content.trim().slice(0, 4000) : '';
  const attachments: MessageAttachment[] = Array.isArray(req.body?.attachments)
    ? req.body.attachments
        .slice(0, 6)
        .filter((a: unknown): a is MessageAttachment => Boolean(a && typeof a === 'object' && typeof (a as MessageAttachment).url === 'string' && isValidSafeUrl((a as MessageAttachment).url)))
        .map((a: MessageAttachment) => ({
          id: typeof a.id === 'string' ? a.id : createId('att'),
          url: a.url,
          name: String(a.name || 'file').slice(0, 80),
          mimeType: String(a.mimeType || 'application/octet-stream'),
          size: Number(a.size || 0),
          isImage: Boolean(a.isImage),
          isAudio: Boolean(a.isAudio),
          durationSec: typeof a.durationSec === 'number' ? a.durationSec : undefined,
        }))
    : [];

  if (attachments.length > 0 && scopeType === 'channel') {
    const ch = store.db.channels.find((c) => c.id === scopeId);
    const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
    if (ctx && !ctx.perms.uploadFiles) {
      res.status(403).json({ error: 'You do not have permission to attach files in this channel.' });
      return;
    }
  }
  for (const att of attachments) {
    if (!canReferenceUrl(me.id, att.url)) {
      res.status(403).json({ error: 'You do not have permission to attach one or more referenced files.' });
      return;
    }
  }
  if (!content && attachments.length === 0) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  let replyToId: string | null = null;
  let replyPreview: Message['replyPreview'] = null;
  if (typeof req.body?.replyToId === 'string' && req.body.replyToId) {
    const target = store.db.messages.find((m) => m.id === req.body.replyToId && m.scopeType === scopeType && m.scopeId === scopeId);
    if (target) {
      const targetAuthor = store.getUserById(target.authorId);
      replyToId = target.id;
      replyPreview = {
        id: target.id,
        authorId: target.authorId,
        authorName: targetAuthor?.displayName || 'Unknown',
        content: target.deleted ? 'Message deleted' : target.content.slice(0, 120) || 'Attachment',
      };
    }
  }

  const now = new Date().toISOString();
  const msg: Message = {
    id: createId('msg'),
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
    createdAt: now,
  };

  store.db.messages.push(msg);
  store.markScopeRead(me.id, scopeId);

  if (scopeType === 'channel') {
    const ch = store.db.channels.find((c) => c.id === scopeId);
    if (ch) {
      ch.lastMessageAt = now;
      if (ch.kind === 'announcement') {
        const srv = store.db.servers.find((s) => s.id === ch.serverId);
        const pulse = store.addPulse({
          kind: 'announcement',
          title: `Announcement in ${srv?.name || 'Community'}`,
          body: content.slice(0, 120) || 'New announcement posted',
          userId: me.id,
          serverId: ch.serverId,
          channelId: ch.id,
        });
        broadcastPulse(pulse);
      }

      const mentionedHandles = new Set<string>();
      for (const match of content.matchAll(/@([a-zA-Z0-9_.-]{3,24})/g)) {
        if (match[1]) mentionedHandles.add(match[1].toLowerCase());
      }
      for (const uid of check.recipients) {
        if (uid === me.id) continue;
        const recipient = store.getUserById(uid);
        if (!recipient) continue;
        const isMentioned = mentionedHandles.has(recipient.username);
        const isReply = replyPreview?.authorId === uid;
        if (isMentioned || isReply || ch.kind === 'announcement') {
          const notif = store.addNotification({
            userId: uid,
            category: ch.kind === 'announcement' && !isMentioned && !isReply ? 'community' : 'direct',
            kind: isReply ? 'reply' : isMentioned ? 'mention' : 'announcement',
            title: isReply ? `${me.displayName} replied to you` : isMentioned ? `${me.displayName} mentioned you` : `Announcement in #${ch.name}`,
            body: content.slice(0, 90) || 'Voice or file attachment',
            scopeType: 'channel',
            scopeId: ch.id,
            serverId: ch.serverId,
          });
          if (notif) broadcastToUsers([uid], 'notification:created', notif);
        }
      }
    }
  } else {
    const conv = store.db.conversations.find((c) => c.id === scopeId);
    if (conv) {
      conv.lastMessageAt = now;
      const hasAudio = attachments.some((a) => a.isAudio);
      const preview = content ? content.slice(0, 80) : hasAudio ? 'Voice message' : `Sent ${attachments.length} attachment(s)`;
      conv.lastMessagePreview = preview;
      for (const uid of conv.participantIds) {
        if (uid === me.id) continue;
        const recipient = store.getUserById(uid);
        if (!recipient || recipient.settings.notifications.mentionsOnly) continue;
        const notif = store.addNotification({
          userId: uid,
          category: 'direct',
          kind: 'dm',
          title: conv.isGroup ? conv.name || 'Group conversation' : me.displayName,
          body: preview,
          scopeType: 'dm',
          scopeId: conv.id,
        });
        if (notif) broadcastToUsers([uid], 'notification:created', notif);
      }
    }
  }

  store.scheduleSave();
  const enriched = store.enrichMessage(msg, me.id);
  broadcastToUsers(check.recipients, 'message:created', enriched);
  res.status(201).json({ message: enriched });
});

app.post('/api/messages/:messageId/pin', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
  if (!msg || msg.deleted) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!canReadScope(me.id, msg.scopeType, msg.scopeId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (msg.scopeType === 'channel') {
    const ch = store.db.channels.find((c) => c.id === msg.scopeId);
    const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
    if (!ctx || (!ctx.perms.pinMessages && !ctx.perms.manageMessages && !ctx.perms.administrator)) {
      res.status(403).json({ error: 'You need Pin Messages permission.' });
      return;
    }
  }
  msg.pinned = !msg.pinned;
  msg.pinnedAt = msg.pinned ? new Date().toISOString() : null;
  msg.pinnedBy = msg.pinned ? me.id : null;
  store.scheduleSave();

  const recipients =
    msg.scopeType === 'channel'
      ? store.getChannelViewerIds(msg.scopeId)
      : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
  const enriched = store.enrichMessage(msg, me.id);
  broadcastToUsers(recipients, 'message:updated', enriched);
  res.json({ message: enriched });
});

app.patch('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
  if (!msg || msg.deleted) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (msg.authorId !== me.id) {
    res.status(403).json({ error: 'You can only edit your own messages.' });
    return;
  }
  const content = typeof req.body?.content === 'string' ? req.body.content.trim().slice(0, 4000) : '';
  if (!content) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }
  msg.content = content;
  msg.editedAt = new Date().toISOString();
  store.scheduleSave();

  const recipients =
    msg.scopeType === 'channel'
      ? store.getChannelViewerIds(msg.scopeId)
      : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
  const enriched = store.enrichMessage(msg, me.id);
  broadcastToUsers(recipients, 'message:updated', enriched);
  res.json({ message: enriched });
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
  if (!msg || msg.deleted) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  let canDelete = msg.authorId === me.id;
  if (!canDelete && msg.scopeType === 'channel') {
    const ch = store.db.channels.find((c) => c.id === msg.scopeId);
    const ctx = ch ? store.getServerPermissions(ch.serverId, me.id) : null;
    if (ctx && (ctx.perms.manageMessages || ctx.perms.administrator)) canDelete = true;
  }
  if (!canDelete) {
    res.status(403).json({ error: 'You do not have permission to delete this message.' });
    return;
  }
  msg.deleted = true;
  msg.content = '';
  msg.attachments = [];
  msg.pinned = false;
  store.scheduleSave();

  const recipients =
    msg.scopeType === 'channel'
      ? store.getChannelViewerIds(msg.scopeId)
      : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
  broadcastToUsers(recipients, 'message:deleted', { id: msg.id, scopeType: msg.scopeType, scopeId: msg.scopeId });
  res.json({ ok: true });
});

app.post('/api/messages/:messageId/reactions', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const msg = store.db.messages.find((m) => m.id === String(req.params.messageId));
  if (!msg || msg.deleted) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!canReadScope(me.id, msg.scopeType, msg.scopeId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 12) : '';
  if (!emoji) {
    res.status(400).json({ error: 'Emoji is required.' });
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

  const recipients =
    msg.scopeType === 'channel'
      ? store.getChannelViewerIds(msg.scopeId)
      : store.db.conversations.find((c) => c.id === msg.scopeId)?.participantIds || [me.id];
  broadcastToUsers(recipients, 'reaction:updated', {
    messageId: msg.id,
    scopeType: msg.scopeType,
    scopeId: msg.scopeId,
    reactions: msg.reactions,
  });
  res.json({ reactions: msg.reactions });
});

app.post('/api/read/:scopeId', requireAuth, (req: AuthedRequest, res) => {
  const scopeId = String(req.params.scopeId);
  const isChannel = store.db.channels.some((c) => c.id === scopeId);
  const isDm = !isChannel && store.db.conversations.some((c) => c.id === scopeId);
  if (!isChannel && !isDm) {
    res.status(404).json({ error: 'Channel or conversation not found.' });
    return;
  }
  const scopeType = isChannel ? 'channel' : 'dm';
  if (!canReadScope(req.user!.id, scopeType, scopeId)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  res.json({ scopeId, readAt: store.markScopeRead(req.user!.id, scopeId) });
});

// ========================
// FRIENDS & DIRECT MESSAGES
// ========================
app.post('/api/friends/request', requireAuth, friendRequestLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const username = typeof req.body?.username === 'string' ? normalizeUsername(req.body.username) : '';
  const target = username
    ? store.getUserByUsername(username)
    : typeof req.body?.userId === 'string'
      ? store.getUserById(req.body.userId)
      : undefined;
  if (!target) {
    res.status(404).json({ error: 'No user found with that username.' });
    return;
  }
  if (target.id === me.id) {
    res.status(400).json({ error: 'You cannot send a friend request to yourself.' });
    return;
  }
  if (store.isBlockedEitherWay(me.id, target.id)) {
    res.status(403).json({ error: 'Cannot send a friend request to this user.' });
    return;
  }
  if (!target.settings.privacy.allowFriendRequests) {
    res.status(403).json({ error: 'This user is not accepting friend requests.' });
    return;
  }
  const existing = store.db.friendships.find(
    (f) => (f.requesterId === me.id && f.recipientId === target.id) || (f.requesterId === target.id && f.recipientId === me.id)
  );
  if (existing) {
    if (existing.status === 'accepted') {
      res.status(409).json({ error: 'You are already friends.' });
      return;
    }
    if (existing.requesterId === target.id) {
      existing.status = 'accepted';
      existing.updatedAt = new Date().toISOString();
      store.scheduleSave();
      broadcastToUsers([me.id, target.id], 'friendship:sync', {});
      res.json({ friendship: store.buildFriendship(existing, me.id) });
      return;
    }
    res.status(409).json({ error: 'Friend request already sent.' });
    return;
  }
  const now = new Date().toISOString();
  const friendship = { id: createId('fr'), requesterId: me.id, recipientId: target.id, status: 'pending' as const, createdAt: now, updatedAt: now };
  store.db.friendships.push(friendship);
  const notif = store.addNotification({
    userId: target.id,
    category: 'direct',
    kind: 'friend_request',
    title: 'New friend request',
    body: `${me.displayName} (@${me.username}) wants to connect.`,
    scopeType: 'friends',
  });
  store.scheduleSave();
  broadcastToUsers([me.id, target.id], 'friendship:sync', {});
  if (notif) broadcastToUsers([target.id], 'notification:created', notif);
  res.status(201).json({ friendship: store.buildFriendship(friendship, me.id) });
});

app.post('/api/friends/:friendshipId/accept', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const f = store.db.friendships.find((item) => item.id === String(req.params.friendshipId));
  if (!f || f.recipientId !== me.id) {
    res.status(404).json({ error: 'Friend request not found.' });
    return;
  }
  f.status = 'accepted';
  f.updatedAt = new Date().toISOString();
  const notif = store.addNotification({
    userId: f.requesterId,
    category: 'direct',
    kind: 'friend_accepted',
    title: 'Friend request accepted',
    body: `${me.displayName} accepted your friend request.`,
    scopeType: 'friends',
  });
  store.scheduleSave();
  broadcastToUsers([f.requesterId, f.recipientId], 'friendship:sync', {});
  if (notif) broadcastToUsers([f.requesterId], 'notification:created', notif);
  res.json({ friendship: store.buildFriendship(f, me.id) });
});

app.delete('/api/friends/:friendshipId', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  const f = store.db.friendships.find((item) => item.id === String(req.params.friendshipId));
  if (!f || (f.requesterId !== me.id && f.recipientId !== me.id)) {
    res.status(404).json({ error: 'Friendship not found.' });
    return;
  }
  store.db.friendships = store.db.friendships.filter((item) => item.id !== f.id);
  store.scheduleSave();
  broadcastToUsers([f.requesterId, f.recipientId], 'friendship:sync', {});
  res.json({ ok: true });
});

app.get('/api/friends', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  res.json({
    friendships: store.db.friendships
      .filter((f) => f.requesterId === me.id || f.recipientId === me.id)
      .map((f) => store.buildFriendship(f, me.id)),
  });
});

app.post('/api/conversations', requireAuth, conversationCreateLimit, (req: AuthedRequest, res) => {
  const me = req.user!;
  const participantIdsRaw: string[] = Array.isArray(req.body?.participantIds)
    ? req.body.participantIds.filter((id: unknown): id is string => typeof id === 'string')
    : [];
  const uniqueOthers = Array.from(new Set(participantIdsRaw.filter((id) => id !== me.id)));
  if (uniqueOthers.length === 0) {
    res.status(400).json({ error: 'Select at least one person to message.' });
    return;
  }
  for (const oid of uniqueOthers) {
    const other = store.getUserById(oid);
    if (!other) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (store.isBlockedEitherWay(me.id, oid)) {
      res.status(403).json({ error: 'Cannot start a conversation with a blocked user.' });
      return;
    }
    const isFriend = store.db.friendships.some(
      (f) => f.status === 'accepted' && ((f.requesterId === me.id && f.recipientId === oid) || (f.requesterId === oid && f.recipientId === me.id))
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
  const conv: DirectConversation = {
    id: createId('dm'),
    isGroup,
    name: isGroup
      ? (typeof req.body?.name === 'string' && req.body.name.trim().slice(0, 60)) ||
        allParticipants.map((id) => store.getUserById(id)?.displayName).filter(Boolean).slice(0, 3).join(', ')
      : null,
    iconUrl: null,
    ownerId: me.id,
    participantIds: allParticipants,
    lastMessageAt: null,
    lastMessagePreview: null,
    createdAt: new Date().toISOString(),
  };
  store.db.conversations.push(conv);
  store.scheduleSave();
  for (const pid of allParticipants) broadcastToUsers([pid], 'conversation:sync', store.buildConversation(conv, pid));
  res.status(201).json({ conversation: store.buildConversation(conv, me.id) });
});

app.get('/api/conversations', requireAuth, (req: AuthedRequest, res) => {
  const me = req.user!;
  res.json({
    conversations: store.db.conversations
      .filter((c) => c.participantIds.includes(me.id))
      .sort((a, b) => {
        const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
        const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
        return tb - ta;
      })
      .map((c) => store.buildConversation(c, me.id)),
  });
});

// ========================
// NOTIFICATIONS
// ========================
app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const category = typeof req.body?.category === 'string' ? req.body.category : null;
  for (const n of store.db.notifications) {
    if (n.userId === req.user!.id && (!category || n.category === category)) n.read = true;
  }
  store.scheduleSave();
  res.json({ ok: true });
});

app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const n = store.db.notifications.find((item) => item.id === String(req.params.id) && item.userId === req.user!.id);
  if (n) {
    n.read = true;
    store.scheduleSave();
  }
  res.json({ ok: true });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// ========================
// HTTP + WEBSOCKET + WEBRTC SIGNALING
// ========================
const httpServer = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });

if (options.enableWebSockets !== false) {
  httpServer.on('upgrade', (req, socket, head) => {
  if (shuttingDown) {
    socket.write(
      'HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nServer shutting down'
    );
    socket.destroy();
    return;
  }
  let pathname = '';
  try {
    pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname !== '/ws') {
    const wsProto = req.headers['sec-websocket-protocol'];
    const isViteDevUpgrade =
      process.env.NODE_ENV !== 'production' &&
      process.env.DISABLE_HMR !== 'true' &&
      pathname === '/__vite_hmr' &&
      (wsProto === 'vite-hmr' || wsProto === 'vite-ping');
    if (isViteDevUpgrade) return;
    socket.destroy();
    return;
  }
  if (!isAllowedWsOrigin(req)) {
    socket.write(
      'HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nForbidden origin'
    );
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});
  }

let socketIdSeq = 0;

const heartbeatTimer = options.enableWebSockets === false ? null : setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const meta = socketMeta.get(client);
    if (meta && !store.isSessionHashValid(meta.tokenHash)) {
      revokeSocket(client, 'Session expired or revoked');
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
heartbeatTimer?.unref?.();

wss.on('connection', (ws, req) => {
  const socketId = `sock_${++socketIdSeq}`;
  let boundUserId: string | null = null;
  let boundTokenHash: string | null = null;
  let authAttempts = 0;
  let authTimer: ReturnType<typeof setTimeout> | null = null;

  aliveSockets.set(ws, true);
  ws.on('pong', () => {
    aliveSockets.set(ws, true);
  });

  const notifyThrottled = (eventName: string) => {
    if (wsErrorNoticeLimiter.check(`err:${socketId}`).allowed) {
      sendWs(ws, 'error', { error: `Rate limit exceeded for "${eventName}". Please slow down.` });
    }
  };

  const bindUser = (user: StoredUser, tokenHash: string) => {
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
      userSet = new Set();
      socketsByUser.set(user.id, userSet);
    }
    userSet.add(ws);
    let sessionSet = socketsBySessionHash.get(tokenHash);
    if (!sessionSet) {
      sessionSet = new Set();
      socketsBySessionHash.set(tokenHash, sessionSet);
    }
    sessionSet.add(ws);
    const becameOnline = store.markSocketConnected(user.id);
    sendWs(ws, 'ready', { userId: user.id });
    if (becameOnline) broadcastPresence(user);
  };

  const { token } = extractToken(req);
  if (token) {
    const user = store.resolveSession(token);
    if (user) bindUser(user, sha256(token));
  }
  if (!boundUserId) {
    authTimer = setTimeout(() => {
      if (!boundUserId) ws.close(4001, 'Unauthorized');
    }, 5000);
    authTimer.unref?.();
  }

  ws.on('message', (raw) => {
    if (revokedSockets.has(ws)) return;
    const hardCap = wsSocketHardCapLimiter.check(`hard:${socketId}`);
    if (!hardCap.allowed) {
      ws.close(1008, 'Rate limit exceeded');
      return;
    }
    if (!wsSocketFrameLimiter.check(`frame:${socketId}`).allowed) {
      notifyThrottled('messages');
      return;
    }

    try {
      const data = JSON.parse(String(raw)) as { event?: string; payload?: Record<string, unknown> };
      if (data.event === 'auth' && !boundUserId) {
        authAttempts += 1;
        if (authAttempts > WS_MAX_AUTH_ATTEMPTS) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        const rawAuthToken = typeof data.payload?.token === 'string' ? data.payload.token : '';
        const user = store.resolveSession(rawAuthToken);
        if (!user) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        bindUser(user, sha256(rawAuthToken));
        return;
      }
      if (!boundUserId || !boundTokenHash) return;
      if (!store.isSessionHashValid(boundTokenHash)) {
        revokeSocket(ws, 'Session expired or revoked');
        return;
      }
      const user = store.getUserById(boundUserId);
      if (!user) {
        revokeSocket(ws, 'Session expired or revoked');
        return;
      }

      if (data.event === 'typing') {
        if (!wsTypingLimiter.check(`typing:${user.id}`).allowed) {
          notifyThrottled('typing');
          return;
        }
        const scopeType = data.payload?.scopeType === 'dm' ? 'dm' : 'channel';
        const scopeId = typeof data.payload?.scopeId === 'string' ? data.payload.scopeId : '';
        const active = Boolean(data.payload?.active);
        if (!scopeId || !canReadScope(user.id, scopeType, scopeId)) return;
        if (active) {
          const cooldownKey = `${user.id}:${scopeId}`;
          const now = Date.now();
          const lastAt = wsTypingActiveCooldown.get(cooldownKey) || 0;
          if (now - lastAt < 1000) return;
          if (wsTypingActiveCooldown.size > 10_000) wsTypingActiveCooldown.clear();
          wsTypingActiveCooldown.set(cooldownKey, now);
        } else {
          wsTypingActiveCooldown.delete(`${user.id}:${scopeId}`);
        }
        const recipients =
          scopeType === 'channel'
            ? store.getChannelViewerIds(scopeId)
            : store.db.conversations.find((c) => c.id === scopeId)?.participantIds || [];
        broadcastToUsers(
          recipients.filter((id) => id !== user.id),
          'typing',
          { scopeType, scopeId, userId: user.id, displayName: user.displayName, active }
        );
      }

      // Real WebRTC voice room join / leave / state / SDP+ICE signaling
      if (data.event === 'voice:join') {
        if (!wsVoiceJoinLimiter.check(`vjoin:${user.id}`).allowed) {
          notifyThrottled('voice:join');
          return;
        }
        const channelId = typeof data.payload?.channelId === 'string' ? data.payload.channelId : '';
        const ch = store.db.channels.find((c) => c.id === channelId && c.kind === 'voice');
        if (!ch) return;
        const ctx = store.getServerPermissions(ch.serverId, user.id);
        if (!ctx || !ctx.member || !canViewChannel(user.id, ctx.server, ch, ctx.roles, ctx.member) || !ctx.perms.connectVoice) {
          sendWs(ws, 'voice:error', { error: 'You do not have permission to join this voice room.' });
          return;
        }
        const prevLeft = store.leaveAllVoiceRooms(user.id);
        for (const oldCid of prevLeft) broadcastVoiceChannel(oldCid);

        const joined = store.joinVoiceRoom(user, channelId, ch.serverId);
        broadcastVoiceChannel(channelId);
        const existingPeers = store.getVoiceParticipants(channelId).filter((p) => p.userId !== user.id);
        // Tell joining user about existing peers so it can initiate WebRTC offers
        sendWs(ws, 'voice:peers', { channelId, peers: existingPeers });
        const pulse = store.addPulse({
          kind: 'voice',
          title: `${user.displayName} joined voice in ${ctx.server.name}`,
          body: ch.name,
          userId: user.id,
          serverId: ch.serverId,
          channelId: ch.id,
        });
        broadcastPulse(pulse);
        void joined;
      }

      if (data.event === 'voice:leave') {
        if (!wsVoiceLeaveLimiter.check(`vleave:${user.id}`).allowed) {
          notifyThrottled('voice:leave');
          return;
        }
        const left = store.leaveAllVoiceRooms(user.id);
        for (const cid of left) broadcastVoiceChannel(cid);
      }

      if (data.event === 'voice:state') {
        if (!wsVoiceStateLimiter.check(`vstate:${user.id}`).allowed) {
          notifyThrottled('voice:state');
          return;
        }
        const channelId = typeof data.payload?.channelId === 'string' ? data.payload.channelId : '';
        if (!channelId) return;
        const room = store.voiceRooms.get(channelId);
        if (!room || !room.has(user.id)) return;
        const ch = store.db.channels.find((c) => c.id === channelId && c.kind === 'voice');
        if (!ch) return;

        let nextSharingScreen =
          typeof data.payload?.sharingScreen === 'boolean' ? data.payload.sharingScreen : undefined;
        if (nextSharingScreen === true) {
          const ctx = store.getServerPermissions(ch.serverId, user.id);
          if (
            !ctx ||
            !ctx.member ||
            !canViewChannel(user.id, ctx.server, ch, ctx.roles, ctx.member) ||
            !ctx.perms.shareScreen
          ) {
            sendWs(ws, 'voice:error', {
              code: 'share_screen_forbidden',
              channelId,
              error: 'You do not have permission to share your screen in this voice room.',
            });
            nextSharingScreen = false;
          }
        }

        const updated = store.updateVoiceParticipant(user.id, channelId, {
          muted: typeof data.payload?.muted === 'boolean' ? data.payload.muted : undefined,
          deafened: typeof data.payload?.deafened === 'boolean' ? data.payload.deafened : undefined,
          sharingScreen: nextSharingScreen,
          speaking: typeof data.payload?.speaking === 'boolean' ? data.payload.speaking : undefined,
        });
        if (updated) broadcastVoiceChannel(channelId);
      }

      if (data.event === 'voice:signal') {
        if (!wsVoiceSignalLimiter.check(`vsig:${user.id}`).allowed) {
          notifyThrottled('voice:signal');
          return;
        }
        const channelId = typeof data.payload?.channelId === 'string' ? data.payload.channelId : '';
        const targetUserId = typeof data.payload?.targetUserId === 'string' ? data.payload.targetUserId : '';
        const signal = data.payload?.signal;
        if (!channelId || !targetUserId || !signal || typeof signal !== 'object') return;
        if (JSON.stringify(signal).length > WS_MAX_SIGNAL_BYTES) return;
        const room = store.voiceRooms.get(channelId);
        if (!room || !room.has(user.id) || !room.has(targetUserId)) return;
        broadcastToUsers([targetUserId], 'voice:signal', {
          channelId,
          fromUserId: user.id,
          signal,
        });
      }

      if (data.event === 'ping') {
        if (!wsPingLimiter.check(`ping:${socketId}`).allowed) {
          notifyThrottled('ping');
          return;
        }
        sendWs(ws, 'pong', { t: Date.now() });
      }
    } catch {
      // ignore malformed frame
    }
  });

  ws.on('error', (err) => {
    const code = (err as { code?: string } | undefined)?.code;
    if (code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') return;
    try {
      ws.terminate();
    } catch {
      // ignore teardown errors
    }
  });

  ws.on('close', () => {
    if (authTimer) clearTimeout(authTimer);
    wsSocketFrameLimiter.delete(`frame:${socketId}`);
    wsSocketHardCapLimiter.delete(`hard:${socketId}`);
    wsPingLimiter.delete(`ping:${socketId}`);
    wsErrorNoticeLimiter.delete(`err:${socketId}`);
    detachSocket(ws);
  });
});

  const close = (closeOptions: { flush?: boolean; graceMs?: number } = {}): Promise<void> => {
    if (closePromise) return closePromise;
    shuttingDown = true;
    const graceMs = Math.max(0, closeOptions.graceMs ?? shutdownGraceMs);
    const shouldFlush = closeOptions.flush !== false;

    closePromise = (async () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      for (const timer of revokeTimers) clearTimeout(timer);
      revokeTimers.clear();
      limiters.disposeAll();
      wsTypingActiveCooldown.clear();

      // Stop accepting new HTTP connections right away.
      const httpClosed = new Promise<void>((resolve) => {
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

      // Notify connected WebSocket clients cleanly before terminating stragglers.
      const openClients = Array.from(wss.clients);
      if (openClients.length > 0) {
        const wsDrain = Promise.all(
          openClients.map(
            (client) =>
              new Promise<void>((resolve) => {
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
                      // ignore terminate error
                    }
                  }
                  resolve();
                }, graceMs);
                timer.unref?.();
                client.once('close', finish);
                try {
                  client.close(1001, 'Server shutting down');
                } catch {
                  try {
                    client.terminate();
                  } catch {
                    // ignore terminate error
                  }
                  finish();
                }
              })
          )
        );
        await wsDrain;
      }

      await new Promise<void>((resolve) => wss.close(() => resolve()));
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
    wasLastFlushOk: () => lastFlushOk,
  };
}

async function start(): Promise<void> {
  const { app, httpServer, store, close, wasLastFlushOk } = createEmberServer();
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const enableHmr = process.env.DISABLE_HMR !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? { server: httpServer, path: '/__vite_hmr' } : false,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result?.code) {
            next();
            return;
          }
          // Vite 8 still calls wsTransport.connect() (default port 24678) even when hmr/ws are false.
          const patched = result.code.replace(
            'await wsTransport.connect(handlers);',
            'return;'
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  }

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, '0.0.0.0', () => {
      httpServer.off('error', reject);
      console.log(`EMBER server listening on http://localhost:${PORT}`);
      resolve();
    });
  });

  let shutdownStarted = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    console.log(`[EMBER server] Received ${signal}. Starting graceful shutdown...`);
    const forcedExit = setTimeout(() => {
      console.error('[EMBER server] Graceful shutdown timed out; forcing exit.');
      if (store.hasPendingChanges()) store.flushSync();
      process.exit(1);
    }, 10_000);
    forcedExit.unref?.();

    close({ flush: true })
      .then(() => {
        clearTimeout(forcedExit);
        let exitCode = wasLastFlushOk() ? 0 : 1;
        if (store.hasPendingChanges()) {
          const finalFlush = store.flushSync();
          if (!finalFlush.ok) exitCode = 1;
        }
        console.log(`[EMBER server] Graceful shutdown complete (exit ${exitCode}).`);
        process.exit(exitCode);
      })
      .catch((err) => {
        clearTimeout(forcedExit);
        console.error('[EMBER server] Error during graceful shutdown:', err instanceof Error ? err.message : 'Unknown error');
        if (store.hasPendingChanges()) store.flushSync();
        process.exit(1);
      });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule && process.env.EMBER_NO_AUTOSTART !== '1') {
  start().catch((err) => {
    if (err instanceof StoreLoadError) {
      console.error(`[EMBER server] Startup aborted: ${err.message}`);
    } else {
      console.error('Failed to start EMBER server:', err instanceof Error ? err.message : err);
    }
    process.exit(1);
  });
}
