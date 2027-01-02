import http from 'node:http';
import crypto from 'node:crypto';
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
  type StoredBusinessIntegration,
  type StoredBusinessSubscription,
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
import { createPayPalAccessTokenProvider } from './server/paypalAuth.ts';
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
import { previewSalesCsv, calculateCommerceMetrics, generateWeeklyActions, buildBusinessAICommerceContext } from './src/business/commerce.ts';
import { runDueBusinessAutomations } from './server/businessAutomations.ts';
import { normalizeStoreUrl, encryptStoreCredentials, decryptStoreCredentials, testStoreConnection, syncStoreOrders, type StoreProvider, type StoreCredentials } from './server/businessIntegrations.ts';
import { Pool } from 'pg';
import { createSnapshotSync, loadUpload, restoreSnapshot, saveUpload, type Queryable } from './server/pgPersistence.ts';
import { generateWebsiteCopy } from './server/websiteAi.ts';
import { generateBusinessAdCopy } from './server/businessMarketing.ts';
import { diagnoseGeminiConnection, hasGeminiApiKey, replyAsBusinessAI, replyAsStoreSupportAI } from './server/businessAi.ts';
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
}

const MAX_RESET_ATTEMPTS = 5;
const RESET_EXPIRY_MINUTES = 15;
const WS_MAX_PAYLOAD_BYTES = 64 * 1024;
const WS_MAX_SIGNAL_BYTES = 32 * 1024;
const WS_MAX_AUTH_ATTEMPTS = 3;
const WS_DEFAULT_HEARTBEAT_MS = 30_000;
const WS_DEFAULT_REVOKE_GRACE_MS = 500;
const WS_DEFAULT_SHUTDOWN_GRACE_MS = 500;

type PayPalSubscriptionSnapshot = {
  id?: string;
  status?: string;
  plan_id?: string;
  custom_id?: string;
  subscriber?: { payer_id?: string };
};

function getPayPalEnvironment(): 'sandbox' | 'live' {
  return process.env.PAYPAL_ENV?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

function getPayPalApiBase(): string {
  return getPayPalEnvironment() === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

function getPayPalCredentials(): { clientId: string; clientSecret: string; proPlanId: string; businessPlanId: string } | null {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
  const proPlanId = process.env.PAYPAL_PRO_PLAN_ID?.trim() || '';
  const businessPlanId = process.env.PAYPAL_BUSINESS_PLAN_ID?.trim() || '';
  return clientId && clientSecret && proPlanId && businessPlanId
    ? { clientId, clientSecret, proPlanId, businessPlanId }
    : null;
}

const getPayPalAccessToken = createPayPalAccessTokenProvider({
  getCredentials: () => {
    const credentials = getPayPalCredentials();
    return credentials ? { clientId: credentials.clientId, clientSecret: credentials.clientSecret } : null;
  },
  getApiBase: getPayPalApiBase,
  onAuthFailure: (failure) => {
    // PayPal diagnostics are safe to log; credentials and access tokens are never included.
    console.error('[EMBER PayPal] OAuth token request rejected:', JSON.stringify({
      ...failure,
      environment: getPayPalEnvironment(),
    }));
  },
});
async function cancelPayPalSubscription(subscriptionId: string, accessToken: string): Promise<void> {
  const response = await fetch(`${getPayPalApiBase()}/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ reason: 'Subscription cancelled by the EMBER workspace owner.' }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok && response.status !== 204) {
    throw new Error('PayPal could not cancel this subscription.');
  }
}

async function getPayPalSubscription(subscriptionId: string, accessToken: string): Promise<PayPalSubscriptionSnapshot> {
  const response = await fetch(`${getPayPalApiBase()}/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => ({})) as PayPalSubscriptionSnapshot;
  if (!response.ok) throw new Error('PayPal could not verify this subscription.');
  return payload;
}

async function verifyPayPalWebhook(req: Request): Promise<boolean> {
  const credentials = getPayPalCredentials();
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
  if (!credentials || !webhookId) return false;

  const header = (name: string) => {
    const value = req.header(name);
    return typeof value === 'string' ? value : '';
  };
  const transmissionId = header('paypal-transmission-id');
  const transmissionTime = header('paypal-transmission-time');
  const certUrl = header('paypal-cert-url');
  const authAlgo = header('paypal-auth-algo');
  const transmissionSig = header('paypal-transmission-sig');
  if (![transmissionId, transmissionTime, certUrl, authAlgo, transmissionSig].every(Boolean)) return false;

  const accessToken = await getPayPalAccessToken();
  const response = await fetch(`${getPayPalApiBase()}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: webhookId,
      webhook_event: req.body,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json().catch(() => ({})) as { verification_status?: string };
  return response.ok && result.verification_status === 'SUCCESS';
}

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
  const automationSchedulerTimer = setInterval(() => {
    try {
      runDueBusinessAutomations(store);
    } catch (error) {
      console.error('[EMBER automations] Scheduled run failed:', error instanceof Error ? error.message : 'Unknown error');
    }
  }, 60_000);
  automationSchedulerTimer.unref?.();

  let integrationAutoSyncRunning = false;
  const integrationAutoSyncRetryAfter = new Map<string, number>();
  const integrationAutoSyncTimer = setInterval(async () => {
    if (integrationAutoSyncRunning || shuttingDown) return;
    integrationAutoSyncRunning = true;
    try {
      const now = Date.now();
      for (const integration of store.db.businessIntegrations) {
        const syncKey = [integration.workspaceId, integration.projectId || 'legacy', integration.provider].join(':');
        const lastSync = integration.lastSyncedAt ? Date.parse(integration.lastSyncedAt) : 0;
        if ((Number.isFinite(lastSync) && lastSync > 0 && now - lastSync < 15 * 60_000) ||
            (integrationAutoSyncRetryAfter.get(syncKey) || 0) > now) continue;
        try {
          await syncStoredBusinessIntegration(store, integration);
          integrationAutoSyncRetryAfter.delete(syncKey);
        } catch (error) {
          console.error('[EMBER integrations] Scheduled sync failed:', integration.provider, error instanceof Error ? error.message : 'Unknown error');
          integrationAutoSyncRetryAfter.set(syncKey, now + 15 * 60_000);
        }
      }
    } finally {
      integrationAutoSyncRunning = false;
    }
  }, 60_000);
  integrationAutoSyncTimer.unref?.();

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
  const businessIntegrationLimiter = limiters.create({ max: 8, windowMs: 60_000 });
  const serverCreateLimiter = limiters.create({ max: 10, windowMs: 15 * 60_000 });
  const inviteCreateLimiter = limiters.create({ max: 15, windowMs: 60_000 });
  const inviteJoinLimiter = limiters.create({ max: 15, windowMs: 60_000 });
  const serverJoinLimiter = limiters.create({ max: 20, windowMs: 60_000 });
  const conversationCreateLimiter = limiters.create({ max: 20, windowMs: 60_000 });
  const userSearchLimiter = limiters.create({ max: 30, windowMs: 60_000 });
  const publicOrderLimiter = limiters.create({ max: 8, windowMs: 15 * 60_000 });
  const publicStoreSupportLimiter = limiters.create({ max: 10, windowMs: 60_000 });
  const websitePublishLimiter = limiters.create({ max: 6, windowMs: 15 * 60_000 });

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
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const expectedProtocol = forwardedProto === 'https' ? 'https:' : 'http:';
  try {
    const parsedOrigin = new URL(normalized);
    return Boolean(expectedHost && parsedOrigin.host === expectedHost && parsedOrigin.protocol === expectedProtocol);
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
    const key = pair.slice(0, idx).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(pair.slice(idx + 1).trim());
    } catch {
      // Ignore malformed cookie values instead of allowing a URIError to become a 500.
    }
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
    const parsedOrigin = new URL(origin);
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const expectedProtocol = req.secure || forwardedProto === 'https' ? 'https:' : 'http:';
    return Boolean(expectedHost && parsedOrigin.host === expectedHost && parsedOrigin.protocol === expectedProtocol);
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
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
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
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), display-capture=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Content-Security-Policy', "base-uri 'self'; object-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');
  if (req.secure || req.get('x-forwarded-proto')?.split(',')[0].trim() === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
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

// ========================
// EMBER BUSINESS WORKSPACES
// ========================
function hasFounderBusinessAccess(user: StoredUser): boolean {
  const founderEmail = process.env.EMBER_FOUNDER_EMAIL?.trim().toLowerCase();
  return Boolean(founderEmail && user.email.trim().toLowerCase() === founderEmail);
}

function getOrCreateBusinessWorkspace(user: StoredUser) {
  const memberships = store.db.businessWorkspaceMembers.filter((m) => m.userId === user.id);
  const preferred = user.activeBusinessWorkspaceId ? memberships.find((membership) => membership.workspaceId === user.activeBusinessWorkspaceId) : undefined;
  const existing = (preferred ? [preferred] : memberships).map((membership) => ({ membership, workspace: store.db.businessWorkspaces.find((w) => w.id === membership.workspaceId) })).find((entry) => Boolean(entry.workspace));
  if (existing?.workspace) return { workspace: existing.workspace, membership: existing.membership };
  const now = new Date().toISOString();
  const workspace = { id: createId('bws'), name: (user.displayName || user.username || 'My business').trim().slice(0, 60) || 'My business', ownerId: user.id, createdAt: now, updatedAt: now, onboardingCompletedAt: null as string | null };
  const membership = { workspaceId: workspace.id, userId: user.id, role: 'owner' as const, joinedAt: now };
  store.db.businessWorkspaces.push(workspace);
  store.db.businessWorkspaceMembers.push(membership);
  user.activeBusinessWorkspaceId = workspace.id;
  store.scheduleSave();
  return { workspace, membership };
}

app.get('/api/business/workspace', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getOrCreateBusinessWorkspace(req.user!);
  res.json({ workspace, membership });
});

app.post('/api/billing/paypal/cancel', requireAuth, async (req: AuthedRequest, res: Response) => {
  const credentials = getPayPalCredentials();
  if (!credentials) {
    res.status(503).json({ error: 'Os pagamentos PayPal ainda não estão configurados.' });
    return;
  }
  const { workspace, membership } = getOrCreateBusinessWorkspace(req.user!);
  if (membership.role !== 'owner') {
    res.status(403).json({ error: 'Só o proprietário do espaço de trabalho pode cancelar a subscrição.' });
    return;
  }
  const active = store.db.businessSubscriptions.find((item) =>
    item.workspaceId === workspace.id && item.status === 'ACTIVE'
  );
  if (!active) {
    res.status(404).json({ error: 'Não existe uma subscrição ativa para cancelar.' });
    return;
  }

  try {
    const accessToken = await getPayPalAccessToken();
    const remote = await getPayPalSubscription(active.paypalSubscriptionId, accessToken);
    if (remote.id !== active.paypalSubscriptionId ||
        remote.custom_id !== `${workspace.id}:${req.user!.id}`) {
      res.status(403).json({ error: 'Não foi possível confirmar a titularidade desta subscrição.' });
      return;
    }
    if (remote.status === 'ACTIVE' || remote.status === 'SUSPENDED') {
      await cancelPayPalSubscription(active.paypalSubscriptionId, accessToken);
    } else if (remote.status !== 'CANCELLED' && remote.status !== 'EXPIRED') {
      res.status(409).json({ error: 'O estado atual da subscrição não permite cancelamento.' });
      return;
    }
    active.status = 'CANCELLED';
    active.updatedAt = new Date().toISOString();
    store.scheduleSave();
    res.json({ ok: true, status: 'CANCELLED' });
  } catch (error) {
    console.error('[EMBER PayPal] Subscription cancellation failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(502).json({ error: 'Não foi possível cancelar a subscrição no PayPal. Tenta novamente.' });
  }
});

app.post('/api/billing/paypal/webhook', async (req: Request, res: Response) => {
  try {
    const verified = await verifyPayPalWebhook(req);
    if (!verified) {
      res.status(401).json({ error: 'Assinatura do webhook PayPal inválida.' });
      return;
    }

    const event = req.body as { id?: string; event_type?: string; resource?: { id?: string } };
    const subscriptionId = typeof event?.resource?.id === 'string' ? event.resource.id : '';
    const supportedEvents = new Set([
      'BILLING.SUBSCRIPTION.ACTIVATED',
      'BILLING.SUBSCRIPTION.UPDATED',
      'BILLING.SUBSCRIPTION.CANCELLED',
      'BILLING.SUBSCRIPTION.SUSPENDED',
      'BILLING.SUBSCRIPTION.EXPIRED',
    ]);
    if (!subscriptionId || !supportedEvents.has(String(event?.event_type || ''))) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    const stored = store.db.businessSubscriptions.find((item) => item.paypalSubscriptionId === subscriptionId);
    if (!stored) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    const accessToken = await getPayPalAccessToken();
    const remote = await getPayPalSubscription(subscriptionId, accessToken);
    const credentials = getPayPalCredentials();
    if (!credentials || remote.id !== subscriptionId ||
        remote.custom_id !== `${stored.workspaceId}:${stored.userId}`) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    const plan = remote.plan_id === credentials.proPlanId ? 'pro'
      : remote.plan_id === credentials.businessPlanId ? 'business'
      : null;
    const validStatuses: StoredBusinessSubscription['status'][] = [
      'ACTIVE', 'SUSPENDED', 'CANCELLED', 'EXPIRED', 'APPROVAL_PENDING', 'SUPERSEDED',
    ];
    if (!plan || !validStatuses.includes(remote.status as StoredBusinessSubscription['status'])) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    stored.plan = plan;
    stored.status = remote.status as StoredBusinessSubscription['status'];
    stored.payerId = remote.subscriber?.payer_id || stored.payerId;
    stored.updatedAt = new Date().toISOString();
    store.scheduleSave();
    res.status(200).json({ received: true });
  } catch (error) {
    console.error('[EMBER PayPal] Webhook processing failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({ error: 'Não foi possível processar o webhook PayPal.' });
  }
});

app.get('/api/billing/paypal/config', requireAuth, async (req: AuthedRequest, res) => {
  const credentials = getPayPalCredentials();
  const { workspace } = getOrCreateBusinessWorkspace(req.user!);
  const founderAccess = hasFounderBusinessAccess(req.user!);
  const stored = store.db.businessSubscriptions.find((item) =>
    item.workspaceId === workspace.id && item.status === 'ACTIVE'
  );
  if (!founderAccess && stored && credentials) {
    try {
      const token = await getPayPalAccessToken();
      const remote = await getPayPalSubscription(stored.paypalSubscriptionId, token);
      const nextStatus = ['ACTIVE', 'SUSPENDED', 'CANCELLED', 'EXPIRED', 'APPROVAL_PENDING'].includes(remote.status || '')
        ? remote.status as StoredBusinessSubscription['status']
        : stored.status;
      if (nextStatus !== stored.status) {
        stored.status = nextStatus;
        stored.updatedAt = new Date().toISOString();
        store.scheduleSave();
      }
    } catch (error) {
      console.warn('[EMBER PayPal] Subscription status refresh failed:', error instanceof Error ? error.message : 'Unknown error');
    }
  }
  const active = store.db.businessSubscriptions.find((item) =>
    item.workspaceId === workspace.id && item.status === 'ACTIVE'
  );
  res.json({
    enabled: Boolean(credentials),
    clientId: credentials?.clientId || null,
    workspaceId: workspace.id,
    userId: req.user!.id,
    canManageBilling: store.db.businessWorkspaceMembers.some((item) => item.workspaceId === workspace.id && item.userId === req.user!.id && item.role === 'owner'),
    environment: getPayPalEnvironment(),
    proPlanId: credentials?.proPlanId || null,
    businessPlanId: credentials?.businessPlanId || null,
    currentPlan: founderAccess ? 'business' : active?.plan || 'free',
    subscriptionStatus: founderAccess && !active ? 'FOUNDER' : active?.status || null,
    founderAccess,
  });
});

app.post('/api/billing/paypal/create', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (hasFounderBusinessAccess(req.user!)) {
    res.status(409).json({ error: 'Esta conta já tem acesso permanente ao EMBER Business.' });
    return;
  }
  const credentials = getPayPalCredentials();
  if (!credentials) { res.status(503).json({ error: 'Os pagamentos PayPal ainda não estão configurados.' }); return; }
  const plan = req.body?.plan === 'pro' || req.body?.plan === 'business' ? req.body.plan : null;
  if (!plan) { res.status(400).json({ error: 'Seleciona um plano válido.' }); return; }
  const { workspace, membership } = getOrCreateBusinessWorkspace(req.user!);
  if (membership.role !== 'owner') { res.status(403).json({ error: 'Só o proprietário do espaço de trabalho pode alterar o plano.' }); return; }
  const active = store.db.businessSubscriptions.find((item) => item.workspaceId === workspace.id && item.status === 'ACTIVE');
  if (active) { res.status(409).json({ error: 'Este espaço já tem uma subscrição ativa. Cancela-a antes de iniciar outra.' }); return; }
  try {
    const accessToken = await getPayPalAccessToken();
    const appUrl = (process.env.PUBLIC_APP_URL?.trim() || 'https://ember-business-app.onrender.com').replace(/\/+$/, '');
    const expectedPlanId = plan === 'pro' ? credentials.proPlanId : credentials.businessPlanId;
    const response = await fetch(`${getPayPalApiBase()}/v1/billing/subscriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json', Prefer: 'return=representation', 'PayPal-Request-Id': createId('ember-sub') },
      body: JSON.stringify({
        plan_id: expectedPlanId,
        custom_id: `${workspace.id}:${req.user!.id}`,
        application_context: {
          brand_name: 'EMBER Business', locale: 'pt-PT', user_action: 'SUBSCRIBE_NOW',
          return_url: `${appUrl}/?paypal=return&plan=${plan}`,
          cancel_url: `${appUrl}/?paypal=cancelled`,
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => ({})) as {
      id?: string;
      links?: Array<{ href?: string; rel?: string }>;
      name?: string;
      message?: string;
      debug_id?: string;
      details?: Array<{ issue?: string; description?: string }>;
    };
    if (!response.ok) {
      // PayPal error payloads contain useful API diagnostics. Log only non-secret fields.
      console.error('[EMBER PayPal] Subscription creation rejected:', JSON.stringify({
        status: response.status,
        name: payload.name || 'unknown_error',
        message: (payload.message || '').slice(0, 240),
        details: (payload.details || []).slice(0, 5).map((detail) => ({
          issue: (detail.issue || '').slice(0, 100),
          description: (detail.description || '').slice(0, 240),
        })),
        debugId: payload.debug_id || null,
        environment: getPayPalEnvironment(),
        plan: plan,
      }));
      res.status(502).json({ error: 'O PayPal não conseguiu iniciar a subscrição. Confirma os planos e as permissões da aplicação Sandbox.' }); return;
    }
    const approvalUrl = payload.links?.find((link) => link.rel === 'approve')?.href;
    if (!payload.id || !approvalUrl) {
      console.error('[EMBER PayPal] Subscription creation returned no approval link.');
      res.status(502).json({ error: 'O PayPal não devolveu o endereço de aprovação. Tenta novamente.' }); return;
    }
    const approval = new URL(approvalUrl);
    if (approval.protocol !== 'https:' || !(approval.hostname === 'paypal.com' || approval.hostname.endsWith('.paypal.com'))) {
      res.status(502).json({ error: 'O PayPal devolveu um endereço de aprovação inválido.' }); return;
    }
    res.json({ subscriptionId: payload.id, approvalUrl: approval.toString() });
  } catch (error) {
    console.error('[EMBER PayPal] Subscription creation failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(502).json({ error: 'Não foi possível iniciar o checkout PayPal. Tenta novamente.' });
  }
});

app.post('/api/billing/paypal/activate', requireAuth, async (req: AuthedRequest, res) => {
  if (hasFounderBusinessAccess(req.user!)) {
    res.status(409).json({ error: 'Esta conta já tem acesso permanente ao EMBER Business.' });
    return;
  }
  const credentials = getPayPalCredentials();
  if (!credentials) {
    res.status(503).json({ error: 'Os pagamentos PayPal ainda não estão configurados.' });
    return;
  }
  const subscriptionId = typeof req.body?.subscriptionId === 'string' ? req.body.subscriptionId.trim() : '';
  const plan = req.body?.plan === 'pro' || req.body?.plan === 'business' ? req.body.plan : null;
  if (!plan || !/^[A-Z0-9-]{8,80}$/i.test(subscriptionId)) {
    res.status(400).json({ error: 'Subscrição ou plano inválido.' });
    return;
  }
  const { workspace, membership } = getOrCreateBusinessWorkspace(req.user!);
  if (membership.role !== 'owner') {
    res.status(403).json({ error: 'Só o proprietário do espaço de trabalho pode alterar o plano.' });
    return;
  }
  const existing = store.db.businessSubscriptions.find((item) =>
    item.workspaceId === workspace.id && item.status === 'ACTIVE'
  );
  if (existing && existing.paypalSubscriptionId !== subscriptionId) {
    res.status(409).json({ error: 'Este espaço já tem uma subscrição ativa. Cancela-a antes de iniciar outra.' });
    return;
  }
  try {
    const accessToken = await getPayPalAccessToken();
    const remote = await getPayPalSubscription(subscriptionId, accessToken);
    const expectedPlanId = plan === 'pro' ? credentials.proPlanId : credentials.businessPlanId;
    if (remote.id !== subscriptionId || remote.status !== 'ACTIVE' || remote.plan_id !== expectedPlanId ||
        remote.custom_id !== `${workspace.id}:${req.user!.id}`) {
      res.status(403).json({ error: 'O PayPal não confirmou uma subscrição ativa válida para este espaço.' });
      return;
    }
    const now = new Date().toISOString();
    const previous = store.db.businessSubscriptions.find((item) =>
      item.workspaceId === workspace.id && item.paypalSubscriptionId === subscriptionId
    );
    if (previous) {
      previous.plan = plan;
      previous.status = 'ACTIVE';
      previous.payerId = remote.subscriber?.payer_id;
      previous.updatedAt = now;
    } else {
      const record: StoredBusinessSubscription = {
        workspaceId: workspace.id,
        userId: req.user!.id,
        paypalSubscriptionId: subscriptionId,
        plan,
        status: 'ACTIVE',
        payerId: remote.subscriber?.payer_id,
        createdAt: now,
        updatedAt: now,
      };
      store.db.businessSubscriptions.push(record);
    }
    store.scheduleSave();
    res.json({ ok: true, plan, status: 'ACTIVE' });
  } catch (error) {
    console.error('[EMBER PayPal] Subscription verification failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(502).json({ error: 'Não foi possível confirmar a subscrição no PayPal. Tenta novamente.' });
  }
});

app.patch('/api/business/workspace', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getOrCreateBusinessWorkspace(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to edit this workspace.' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (name.length < 2 || name.length > 60) {
    res.status(400).json({ error: 'Workspace name must contain 2–60 characters.' });
    return;
  }
  workspace.name = name;
  workspace.updatedAt = new Date().toISOString();
  store.scheduleSave();
  res.json({ workspace, membership });
});

app.get('/api/business/workspaces', requireAuth, (req: AuthedRequest, res) => {
  const memberships = store.db.businessWorkspaceMembers.filter((item) => item.userId === req.user!.id);
  const workspaces = memberships.map((membership) => {
    const workspace = store.db.businessWorkspaces.find((item) => item.id === membership.workspaceId);
    return workspace ? { workspace, membership, active: req.user!.activeBusinessWorkspaceId === workspace.id } : null;
  }).filter(Boolean);
  res.json({ workspaces });
});
app.post('/api/business/workspaces/active', requireAuth, (req: AuthedRequest, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const membership = store.db.businessWorkspaceMembers.find((item) => item.userId === req.user!.id && item.workspaceId === workspaceId);
  if (!membership) return res.status(403).json({ error: 'You do not have access to this workspace.' });
  const workspace = store.db.businessWorkspaces.find((item) => item.id === workspaceId);
  if (!workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  req.user!.activeBusinessWorkspaceId = workspace.id;
  store.scheduleSave();
  res.json({ workspace, membership });
});

// ========================
// EMBER BUSINESS TEAM
// ========================
function getWorkspaceMembers(workspaceId: string) {
  return store.db.businessWorkspaceMembers.filter((member) => member.workspaceId === workspaceId).map((member) => {
    const user = store.getUserById(member.userId);
    return user ? { userId: user.id, username: user.username, displayName: user.displayName, email: user.email, role: member.role, joinedAt: member.joinedAt } : null;
  }).filter(Boolean);
}
app.get('/api/business/workspace/members', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') return res.status(403).json({ error: 'Only workspace owners and admins can view the team.' });
  const invites = store.db.businessWorkspaceInvites.filter((invite) => invite.workspaceId === workspace.id && !invite.acceptedAt && Date.parse(invite.expiresAt) > Date.now()).map(({ tokenHash: _tokenHash, ...invite }) => invite);
  res.json({ members: getWorkspaceMembers(workspace.id), invites });
});
app.post('/api/business/workspace/invites', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') return res.status(403).json({ error: 'Only workspace owners and admins can invite members.' });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const role: 'admin' | 'member' | null = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) return res.status(400).json({ error: 'Provide a valid email address and role.' });
  if (membership.role !== 'owner' && role === 'admin') return res.status(403).json({ error: 'Only the workspace owner can invite administrators.' });
  const existingUser = store.getUserByEmail(email);
  if (existingUser && store.db.businessWorkspaceMembers.some((item) => item.workspaceId === workspace.id && item.userId === existingUser.id)) return res.status(409).json({ error: 'This account is already a workspace member.' });
  const now = new Date();
  for (const old of store.db.businessWorkspaceInvites) if (old.workspaceId === workspace.id && old.email === email && !old.acceptedAt) old.expiresAt = now.toISOString();
  const token = crypto.randomBytes(32).toString('base64url');
  const invite = { id: createId('bwi'), workspaceId: workspace.id, email, role, tokenHash: sha256(token), invitedBy: req.user!.id, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 7 * 86400000).toISOString(), acceptedAt: null };
  store.db.businessWorkspaceInvites.push(invite); store.scheduleSave();
  res.status(201).json({ invite: { id: invite.id, email, role, expiresAt: invite.expiresAt }, token });
});
app.post('/api/business/workspace/invites/accept', requireAuth, (req: AuthedRequest, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token.length < 32 || token.length > 128) return res.status(400).json({ error: 'Invalid invitation token.' });
  const invite = store.db.businessWorkspaceInvites.find((item) => item.tokenHash === sha256(token));
  if (!invite || invite.acceptedAt || Date.parse(invite.expiresAt) <= Date.now()) return res.status(404).json({ error: 'Invitation is invalid, expired or already used.' });
  if (req.user!.email.toLowerCase() !== invite.email) return res.status(403).json({ error: 'Sign in with the email address that received this invitation.' });
  if (!store.db.businessWorkspaces.some((item) => item.id === invite.workspaceId)) return res.status(404).json({ error: 'Business workspace no longer exists.' });
  if (store.db.businessWorkspaceMembers.some((item) => item.workspaceId === invite.workspaceId && item.userId === req.user!.id)) return res.status(409).json({ error: 'This account is already a workspace member.' });
  const member = { workspaceId: invite.workspaceId, userId: req.user!.id, role: invite.role, joinedAt: new Date().toISOString() };
  store.db.businessWorkspaceMembers.push(member); invite.acceptedAt = new Date().toISOString(); req.user!.activeBusinessWorkspaceId = invite.workspaceId; store.scheduleSave();
  const workspace = store.db.businessWorkspaces.find((item) => item.id === invite.workspaceId)!;
  res.status(201).json({ workspace, membership: member });
});
app.patch('/api/business/workspace/members/:userId', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner') return res.status(403).json({ error: 'Only the workspace owner can change member roles.' });
  const target = store.db.businessWorkspaceMembers.find((item) => item.workspaceId === workspace.id && item.userId === req.params.userId);
  if (!target || target.role === 'owner') return res.status(404).json({ error: 'Workspace member not found.' });
  if (req.body?.role !== 'admin' && req.body?.role !== 'member') return res.status(400).json({ error: 'Role must be admin or member.' });
  target.role = req.body.role; store.scheduleSave();
  res.json({ member: getWorkspaceMembers(workspace.id).find((item) => item?.userId === target.userId) });
});
app.delete('/api/business/workspace/members/:userId', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  const target = store.db.businessWorkspaceMembers.find((item) => item.workspaceId === workspace.id && item.userId === req.params.userId);
  if (!target || target.role === 'owner') return res.status(404).json({ error: 'Workspace member not found.' });
  if (membership.role !== 'owner' && (membership.role !== 'admin' || target.role !== 'member')) return res.status(403).json({ error: 'You do not have permission to remove this member.' });
  store.db.businessWorkspaceMembers = store.db.businessWorkspaceMembers.filter((item) => !(item.workspaceId === workspace.id && item.userId === target.userId));
  store.scheduleSave(); res.json({ ok: true });
});

// ========================
 // EMBER BUSINESS PROJECTS & FIRST-RUN ONBOARDING
 // ========================
app.get('/api/business/onboarding', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const projects = store.db.businessProjects
    .filter((project) => project.workspaceId === workspace.id)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const projectIds = new Set(projects.map((project) => project.id));
  const goals = store.db.businessGoals
    .filter((goal) => goal.workspaceId === workspace.id && projectIds.has(goal.projectId))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  res.json({ completed: Boolean(workspace.onboardingCompletedAt) || projects.length > 0, completedAt: workspace.onboardingCompletedAt ?? null, projects, goals });
});

app.post('/api/business/onboarding', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (!membership || !['owner', 'admin', 'member'].includes(membership.role)) {
    return res.status(403).json({ error: 'You do not have access to this workspace.' });
  }
  const name = typeof req.body?.projectName === 'string' ? req.body.projectName.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const type = typeof req.body?.projectType === 'string' ? req.body.projectType.trim() : '';
  const title = typeof req.body?.goalTitle === 'string' ? req.body.goalTitle.trim() : '';
  const target = Number(req.body?.goalTarget);
  const rawDueDate = typeof req.body?.dueDate === 'string' ? req.body.dueDate.trim() : '';
  const allowedTypes = new Set(['Loja online', 'Marca', 'Serviço', 'Website', 'Outro']);
  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: 'O nome do projeto deve ter entre 2 e 60 caracteres.' });
  if (description.length > 180) return res.status(400).json({ error: 'A descrição não pode exceder 180 caracteres.' });
  if (!allowedTypes.has(type)) return res.status(400).json({ error: 'Tipo de projeto inválido.' });
  if (title.length < 2 || title.length > 80) return res.status(400).json({ error: 'A meta deve ter entre 2 e 80 caracteres.' });
  if (!Number.isFinite(target) || target <= 0 || target > 1_000_000_000) return res.status(400).json({ error: 'Define uma meta válida superior a zero.' });
  const dueDateTimestamp = rawDueDate ? Date.parse(rawDueDate + 'T00:00:00.000Z') : Number.NaN;
  const dueDateIsValid = !rawDueDate || (/^\d{4}-\d{2}-\d{2}$/.test(rawDueDate) && Number.isFinite(dueDateTimestamp) && new Date(dueDateTimestamp).toISOString().slice(0, 10) === rawDueDate);
  if (!dueDateIsValid) {
    return res.status(400).json({ error: 'A data limite é inválida.' });
  }

  const now = new Date().toISOString();
  const project = {
    id: createId('bpr'),
    workspaceId: workspace.id,
    createdBy: req.user!.id,
    name,
    description,
    type,
    status: 'active' as const,
    createdAt: now,
    updatedAt: now,
  };
  const goal = {
    id: createId('bgo'),
    workspaceId: workspace.id,
    projectId: project.id,
    createdBy: req.user!.id,
    title,
    target,
    currency: 'EUR',
    dueDate: rawDueDate || null,
    createdAt: now,
    updatedAt: now,
  };
  store.db.businessProjects.push(project);
  store.db.businessGoals.push(goal);
  workspace.onboardingCompletedAt = workspace.onboardingCompletedAt ?? now;
  workspace.updatedAt = now;
  store.scheduleSave();
  const projects = store.db.businessProjects.filter((item) => item.workspaceId === workspace.id).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const projectIds = new Set(projects.map((item) => item.id));
  const goals = store.db.businessGoals.filter((item) => item.workspaceId === workspace.id && projectIds.has(item.projectId)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  res.status(201).json({ completed: true, completedAt: workspace.onboardingCompletedAt ?? now, projects, goals });
});


app.patch('/api/business/projects/:projectId/status', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (!membership || !['owner', 'admin', 'member'].includes(membership.role)) {
    return res.status(403).json({ error: 'You do not have access to this workspace.' });
  }
  const status = req.body?.status;
  if (status !== 'active' && status !== 'paused' && status !== 'completed') {
    return res.status(400).json({ error: 'Estado de projeto inválido.' });
  }
  const projectId = String(req.params.projectId || '').trim();
  const project = store.db.businessProjects.find((item) => item.id === projectId && item.workspaceId === workspace.id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
  project.status = status;
  project.updatedAt = new Date().toISOString();
  store.scheduleSave();
  return res.json({ project });
});

// ========================
// EMBER BUSINESS SALES IMPORT
// ========================
function getBusinessWorkspaceForUser(user: StoredUser) {
  return getOrCreateBusinessWorkspace(user);
}

function resolveBusinessProject(workspaceId: string, requestedProjectId: unknown) {
 const projects=store.db.businessProjects.filter(x=>x.workspaceId===workspaceId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
 if(requestedProjectId===undefined||requestedProjectId===null||requestedProjectId==='')return {project:projects[0]??null,invalid:false};
 const project=projects.find(x=>x.id===requestedProjectId)??null;return {project,invalid:!project};
}
function getProjectSales(workspaceId:string,projectId:string|null){
 const primary=store.db.businessProjects.filter(x=>x.workspaceId===workspaceId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id??null;
 const records=store.db.businessSales.filter(x=>x.workspaceId===workspaceId);
 return records.find(x=>x.projectId===projectId&&Boolean(x.projectId)) ?? (primary===projectId ? records.find(x=>!x.projectId) : undefined) ?? null;
}
function getProjectAutomation(workspaceId:string,projectId:string|null){
 const primary=store.db.businessProjects.filter(x=>x.workspaceId===workspaceId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id??null;
 const records=store.db.businessAutomations.filter(x=>x.workspaceId===workspaceId);
 return records.find(x=>x.projectId===projectId&&Boolean(x.projectId)) ?? (primary===projectId ? records.find(x=>!x.projectId) : undefined);
}
function getProjectWebsiteDraft(workspaceId:string,projectId:string|null){
 const primary=store.db.businessProjects.filter(x=>x.workspaceId===workspaceId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id??null;
 const records=store.db.businessWebsiteDrafts.filter(x=>x.workspaceId===workspaceId);
 return records.find(x=>Boolean(x.projectId)&&x.projectId===projectId)
   ?? (projectId===primary ? records.find(x=>!x.projectId) : undefined)
   ?? (projectId===null ? records.find(x=>!x.projectId) : undefined);
}

function getProjectStoreIntegration(workspaceId: string, projectId: string | null, provider: StoreProvider) {
  const primaryProjectId = store.db.businessProjects
    .filter(item => item.workspaceId === workspaceId)
    .sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id ?? null;
  const records = store.db.businessIntegrations.filter(item => item.workspaceId === workspaceId && item.provider === provider);
  return records.find(item => Boolean(item.projectId) && item.projectId === projectId)
    ?? (projectId === primaryProjectId ? records.find(item => !item.projectId) : undefined);
}

async function syncStoredBusinessIntegration(targetStore: EmberStore, integration: StoredBusinessIntegration, importedBy = 'system') {
  const credentials = decryptStoreCredentials(integration.encryptedCredentials);
  const rows = await syncStoreOrders(integration.provider, integration.storeUrl, credentials);
  const now = new Date().toISOString();
  const projects = targetStore.db.businessProjects.filter(item => item.workspaceId === integration.workspaceId)
    .sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt));
  const targetProjectId = integration.projectId ?? projects[0]?.id ?? null;
  if (rows.length > 0) {
    const dataset = {
      workspaceId: integration.workspaceId,
      ...(targetProjectId ? { projectId: targetProjectId } : {}),
      importedBy,
      filename: integration.provider + '-sync.csv',
      importedAt: now,
      rows,
    };
    const existingIndex = targetStore.db.businessSales.findIndex(item =>
      item.workspaceId === integration.workspaceId &&
      (item.projectId === targetProjectId || (!item.projectId && targetProjectId === projects[0]?.id))
    );
    if (existingIndex >= 0) targetStore.db.businessSales[existingIndex] = dataset;
    else targetStore.db.businessSales.push(dataset);
    const automation = targetStore.db.businessAutomations.find(item =>
      item.workspaceId === integration.workspaceId &&
      (item.projectId === targetProjectId || (!item.projectId && targetProjectId === projects[0]?.id))
    );
    if (automation) { automation.actionDecisions = {}; automation.lastRun = null; automation.updatedAt = now; }
  }
  integration.lastSyncedAt = now;
  integration.lastSyncCount = rows.length;
  targetStore.scheduleSave();
  return { imported: rows.length, importedAt: now, source: integration.provider, preservedPreviousDataset: rows.length === 0 };
}

function getStoreProvider(value: unknown): StoreProvider | null {
  return value === 'shopify' || value === 'woocommerce' ? value : null;
}

function publicStoreIntegration(item: import('./server/store.ts').StoredBusinessIntegration) {
  return {
    provider: item.provider,
    projectId: item.projectId ?? null,
    storeUrl: item.storeUrl,
    connectedAt: item.connectedAt,
    lastTestedAt: item.lastTestedAt,
    lastSyncedAt: item.lastSyncedAt,
    lastSyncCount: item.lastSyncCount,
  };
}

app.get('/api/business/integrations', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const resolved = resolveBusinessProject(workspace.id, req.query.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const primaryProjectId = store.db.businessProjects.filter(item => item.workspaceId === workspace.id)
    .sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id ?? null;
  const integrations = store.db.businessIntegrations
    .filter(item => item.workspaceId === workspace.id &&
      (item.projectId === (resolved.project?.id ?? null) ||
       (!item.projectId && (resolved.project?.id ?? null) === primaryProjectId)))
    .map(publicStoreIntegration);
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ integrations, encryptionConfigured: /^[a-f0-9]{64}$/i.test(process.env.EMBER_INTEGRATION_ENCRYPTION_KEY || '') });
});

app.post('/api/business/integrations/:provider/connect', requireAuth, makeRateLimitMiddleware(businessIntegrationLimiter, (req) => req.user!.id + ':' + req.params.provider), async (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') return res.status(403).json({ error: 'Só o proprietário ou um administrador pode ligar uma loja.' });
  const provider = getStoreProvider(req.params.provider);
  if (!provider) return res.status(404).json({ error: 'Fornecedor de loja não suportado.' });
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const projectId = resolved.project?.id ?? null;
  try {
    const storeUrl = normalizeStoreUrl(provider, req.body?.storeUrl);
    const credentials: StoreCredentials = provider === 'shopify'
      ? { accessToken: typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '' }
      : {
          consumerKey: typeof req.body?.consumerKey === 'string' ? req.body.consumerKey.trim() : '',
          consumerSecret: typeof req.body?.consumerSecret === 'string' ? req.body.consumerSecret.trim() : '',
        };
    const encryptedCredentials = encryptStoreCredentials(credentials);
    await testStoreConnection(provider, storeUrl, credentials);
    const connectedAt = new Date().toISOString();
    const existing = getProjectStoreIntegration(workspace.id, projectId, provider);
    const record: StoredBusinessIntegration = {
      workspaceId: workspace.id, ...(projectId ? { projectId } : {}), provider, storeUrl, encryptedCredentials, connectedAt,
      lastTestedAt: connectedAt, lastSyncedAt: existing?.lastSyncedAt ?? null, lastSyncCount: existing?.lastSyncCount ?? 0,
    };
    if (existing) Object.assign(existing, record);
    else store.db.businessIntegrations.push(record);
    store.scheduleSave();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ integration: publicStoreIntegration(record) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível ligar a loja.';
    const status = message.includes('not configured') ? 503 : 400;
    return res.status(status).json({ error: status === 503 ? 'A integração ainda não está configurada no servidor. É necessária uma chave de encriptação.' : message });
  }
});

app.delete('/api/business/integrations/:provider', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') return res.status(403).json({ error: 'Só o proprietário ou um administrador pode desligar uma loja.' });
  const provider = getStoreProvider(req.params.provider);
  if (!provider) return res.status(404).json({ error: 'Fornecedor de loja não suportado.' });
  const resolved = resolveBusinessProject(workspace.id, req.query.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const projectId = resolved.project?.id ?? null;
  const primaryProjectId = store.db.businessProjects.filter(item => item.workspaceId === workspace.id)
    .sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt))[0]?.id ?? null;
  store.db.businessIntegrations = store.db.businessIntegrations.filter(item =>
    !(item.workspaceId === workspace.id && item.provider === provider &&
      (item.projectId === projectId || (!item.projectId && projectId === primaryProjectId)))
  );
  store.scheduleSave();
  return res.json({ ok: true });
});

app.post('/api/business/integrations/:provider/sync', requireAuth, makeRateLimitMiddleware(businessIntegrationLimiter, (req) => req.user!.id + ':' + req.params.provider), async (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (membership.role !== 'owner' && membership.role !== 'admin') return res.status(403).json({ error: 'Só o proprietário ou um administrador pode sincronizar a loja.' });
  const provider = getStoreProvider(req.params.provider);
  if (!provider) return res.status(404).json({ error: 'Fornecedor de loja não suportado.' });
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const integration = getProjectStoreIntegration(workspace.id, resolved.project?.id ?? null, provider);
  if (!integration) return res.status(404).json({ error: 'Esta loja ainda não está ligada a este projeto.' });
  try {
    const result = await syncStoredBusinessIntegration(store, integration, req.user!.id);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível sincronizar a loja.';
    const status = message.includes('not configured') ? 503 : 502;
    return res.status(status).json({ error: status === 503 ? 'A chave de encriptação da integração não está configurada no servidor.' : message });
  }
});


app.get('/api/business/backup', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access) return res.status(404).json({ error: 'Business workspace not found.' });
  if (access.membership.role !== 'owner' && access.membership.role !== 'admin') {
    return res.status(403).json({ error: 'Only workspace owners and admins can export a backup.' });
  }

  const workspaceId = access.workspace.id;
  const backup = {
    format: 'ember-business-workspace-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: access.workspace,
    members: store.db.businessWorkspaceMembers.filter((item) => item.workspaceId === workspaceId),
    projects: store.db.businessProjects.filter((item) => item.workspaceId === workspaceId),
    goals: store.db.businessGoals.filter((item) => item.workspaceId === workspaceId),
    sales: store.db.businessSales.filter((item) => item.workspaceId === workspaceId),
    automations: store.db.businessAutomations.filter((item) => item.workspaceId === workspaceId),
    websiteDrafts: store.db.businessWebsiteDrafts.filter((item) => item.workspaceId === workspaceId),
    marketingDrafts: store.db.businessMarketingDrafts.filter((item) => item.workspaceId === workspaceId),
    aiConversations: store.db.businessAiConversations.filter((item) => item.workspaceId === workspaceId),
    orders: store.db.businessOrders.filter((item) => item.workspaceId === workspaceId),
    integrations: store.db.businessIntegrations.filter((item) => item.workspaceId === workspaceId).map(({ encryptedCredentials: _secret, ...integration }) => integration),
    limitations: [
      'This export excludes passwords, sessions, reset tokens, invite tokens and encrypted integration credentials.',
      'Uploaded binary files are not included; download and preserve those separately.',
      'This file is a workspace data export, not a complete server/database image or a verified restore package.',
    ],
  };

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', 'attachment; filename="ember-workspace-backup.json"');
  return res.json(backup);
});

app.get('/api/business/sales', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access) {
    res.status(404).json({ error: 'Business workspace not found.' });
    return;
  }
  const resolved = resolveBusinessProject(access.workspace.id, req.query.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const dataset = getProjectSales(access.workspace.id, resolved.project?.id ?? null);
  res.json({ dataset });
});

app.post('/api/business/sales/import', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access) {
    res.status(404).json({ error: 'Business workspace not found.' });
    return;
  }
  const resolved = resolveBusinessProject(access.workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
  const filenameRaw = typeof req.body?.filename === 'string' ? req.body.filename : 'sales.csv';
  const filename = filenameRaw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'sales.csv';
  if (!filename.toLowerCase().endsWith('.csv')) {
    res.status(400).json({ error: 'Only CSV files are supported.' });
    return;
  }
  if (!csv || Buffer.byteLength(csv, 'utf8') > 5 * 1024 * 1024) {
    res.status(400).json({ error: 'CSV is empty or exceeds the 5 MB limit.' });
    return;
  }
  let preview;
  try {
    preview = previewSalesCsv(csv);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid CSV file.' });
    return;
  }
  if (preview.issues.length || preview.duplicates.length) {
    res.status(400).json({
      error: 'The CSV contains invalid rows or duplicate order IDs. Correct the file and try again.',
      issues: preview.issues.slice(0, 100),
      duplicates: preview.duplicates.slice(0, 100),
    });
    return;
  }
  if (preview.rows.length > 50_000) {
    res.status(400).json({ error: 'A maximum of 50,000 orders can be imported at once.' });
    return;
  }
  let metrics;
  try {
    metrics = calculateCommerceMetrics(preview.rows);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid sales data.' });
    return;
  }
  const dataset = {
    workspaceId: access.workspace.id,
    ...(resolved.project ? { projectId: resolved.project.id } : {}),
    importedBy: req.user!.id,
    filename,
    importedAt: new Date().toISOString(),
    rows: preview.rows,
  };
  const primaryProjectId = store.db.businessProjects.filter((item) => item.workspaceId === access.workspace.id).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0]?.id ?? null;
  const targetProjectId = resolved.project?.id ?? null;
  const existingIndex = store.db.businessSales.findIndex((item) => item.workspaceId === access.workspace.id && (item.projectId === targetProjectId || (!item.projectId && targetProjectId === primaryProjectId)));
  if (existingIndex >= 0) store.db.businessSales[existingIndex] = dataset;
  else store.db.businessSales.push(dataset);
  // Decisions and reports describe a specific imported dataset; never carry them into a replacement import.
  const automation = getProjectAutomation(access.workspace.id, resolved.project?.id ?? null);
  if (automation) {
    automation.actionDecisions = {};
    automation.lastRun = null;
    automation.updatedAt = dataset.importedAt;
  }
  store.scheduleSave();
  res.status(201).json({ dataset, metrics });
});


// ========================
// EMBER GEMINI CONNECTION DIAGNOSTICS
// ========================
const geminiDiagnosticsLimiter = limiters.create({ max: 3, windowMs: 60_000 });
app.post('/api/business/ai/diagnostics', requireAuth, async (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const limit = geminiDiagnosticsLimiter.check('gemini-diagnostics:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ ok: false, code: 'DIAGNOSTICS_RATE_LIMITED', error: 'Aguarda um minuto antes de repetir o diagnóstico.' });

  if (!hasGeminiApiKey()) {
    return res.status(503).json({ ok: false, configured: false, code: 'AI_NOT_CONFIGURED', error: 'O servidor não recebeu GEMINI_API_KEY neste serviço/deploy.' });
  }

  try {
    const result = await diagnoseGeminiConnection();
    return res.json({ ok: true, configured: true, provider: 'Google Gemini', model: result.model, message: 'A autenticação e a chamada de teste ao Gemini funcionaram.' });
  } catch (error: unknown) {
    const record = error && typeof error === 'object'
      ? error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; message?: unknown; status?: unknown } }
      : {};
    const nested = record.error && typeof record.error === 'object' ? record.error : {};
    const status = Number(record.status ?? record.code ?? nested.code ?? nested.status ?? 0) || 0;
    const raw = String(nested.message ?? record.message ?? 'Falha desconhecida no pedido ao Gemini')
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
      .replace(/AQ\.[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
      .slice(0, 300);
    const invalidKey = /API_KEY_INVALID|API key not valid|invalid api key/i.test(raw);
    const code = invalidKey || status === 401 || status === 403 ? 'GEMINI_AUTH_REJECTED'
       : status === 429 ? 'GEMINI_QUOTA_OR_RATE_LIMIT'
      : status === 503 ? 'GEMINI_TEMPORARILY_UNAVAILABLE'
      : status === 404 ? 'GEMINI_MODEL_UNAVAILABLE'
      : 'GEMINI_REQUEST_FAILED';
    console.error('[EMBER AI] Gemini diagnostics failed', { code, status, message: raw });
    return res.status(502).json({
      ok: false, configured: true, provider: 'Google Gemini', code, providerStatus: status || null,
      error: invalidKey || status === 401 || status === 403
        ? 'O Google está a rejeitar a chave configurada: API_KEY_INVALID. A variável existe, mas o valor não é uma chave Gemini válida.'
         : status === 429
          ? 'A autenticação chegou ao Gemini, mas a quota ou limite de pedidos foi atingido.'
          : status === 503
            ? 'O Gemini está temporariamente sobrecarregado. A EMBER já tentou novamente; aguarda um pouco e tenta outra vez.'
            : status === 404
            ? 'A chave foi aceite pelo serviço, mas o modelo/API pedido não está disponível.'
            : 'O servidor tentou contactar o Gemini, mas o pedido falhou.',
      detail: raw,
    });
  }
});

// ========================
// EMBER BUSINESS CONVERSATIONAL AI
// ========================
// Conversation history is stored per workspace and project, so the assistant can
// retain decisions across devices without mixing separate businesses.
app.get('/api/business/ai/history', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const workspaceId = access.workspace.id;
  const projects = store.db.businessProjects.filter((item) => item.workspaceId === workspaceId);
  const requestedProjectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
  if (requestedProjectId && !projects.some((item) => item.id === requestedProjectId)) {
    return res.status(404).json({ error: 'Business project not found.' });
  }
  const projectId = requestedProjectId || projects[projects.length - 1]?.id || null;
  const conversation = store.db.businessAiConversations.find((item) =>
    item.workspaceId === workspaceId && (item.projectId ?? null) === projectId
  );
  return res.json({ messages: conversation?.messages.slice(-40) ?? [] });
});

app.delete('/api/business/ai/history', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const workspaceId = access.workspace.id;
  const projects = store.db.businessProjects.filter((item) => item.workspaceId === workspaceId);
  const requestedProjectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
  if (requestedProjectId && !projects.some((item) => item.id === requestedProjectId)) {
    return res.status(404).json({ error: 'Business project not found.' });
  }
  const projectId = requestedProjectId || projects[projects.length - 1]?.id || null;
  const index = store.db.businessAiConversations.findIndex((item) =>
    item.workspaceId === workspaceId && (item.projectId ?? null) === projectId
  );
  if (index >= 0) {
    store.db.businessAiConversations.splice(index, 1);
    store.scheduleSave();
  }
  return res.json({ ok: true });
});

const businessNextStepLimiter = limiters.create({ max: 6, windowMs: 10 * 60_000 });
app.post('/api/business/ai/next-step', requireAuth, async (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const limit = businessNextStepLimiter.check('business-next-step:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'A EMBER já atualizou a prioridade recentemente. Aguarda alguns minutos.' });

  const workspace = access.workspace;
  const projects = store.db.businessProjects.filter((item) => item.workspaceId === workspace.id);
  const requestedProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
  if (requestedProjectId && !projects.some((item) => item.id === requestedProjectId)) {
    return res.status(404).json({ error: 'Business project not found.' });
  }
  const project = requestedProjectId
    ? projects.find((item) => item.id === requestedProjectId)
    : projects[projects.length - 1];
  const projectId = project?.id ?? null;
  const goal = project
    ? store.db.businessGoals.find((item) => item.workspaceId === workspace.id && item.projectId === project.id)
    : undefined;
  const dataset = getProjectSales(workspace.id, projectId);
  const rows = dataset?.rows ?? [];
  const websiteRecord = getProjectWebsiteDraft(workspace.id, projectId);
  const websiteDraft = websiteRecord?.draft ?? {};
  const websiteOrders = store.db.businessOrders.filter((order) =>
    order.workspaceId === workspace.id && (!websiteRecord?.publishedSlug || order.siteSlug === websiteRecord.publishedSlug)
  );
  const salesContext = buildBusinessAICommerceContext(
    rows.map((row) => ({
      orderId: row.orderId,
      date: row.date,
      total: Number(row.total || 0),
      currency: row.currency || 'EUR',
      product: row.product,
      cost: row.cost,
      expenses: row.expenses,
    })),
    websiteOrders.map((order) => order.status)
  );
  const readText = (value: unknown, max = 180): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';
  const websiteProducts = Array.isArray(websiteDraft.products)
    ? websiteDraft.products.slice(0, 30).map((raw) => {
        const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        return {
          name: readText(item.name ?? item.title, 100),
          description: readText(item.description, 240),
          price: readText(item.price ?? item.priceLabel, 40),
          category: readText(item.category, 80),
        };
      }).filter((item) => item.name)
    : [];

  try {
    const recommendation = await replyAsBusinessAI({
      messages: [{
        role: 'user',
        content: [
          'Analisa o estado atual deste projeto e escolhe o próximo passo mais importante que devo executar agora.',
          'Responde em português europeu e de forma curta, específica e útil.',
          'Usa exatamente esta estrutura: “PRIORIDADE AGORA”, “PORQUÊ”, “FAZ AGORA” (até 3 passos numerados) e “COMO MEDIR”.',
          'Se o website ainda não estiver pronto ou publicado, dá prioridade ao que falta para o tornar credível e pronto a receber clientes.',
          'Se o website estiver publicado mas não houver vendas reais, escolhe um teste pequeno para conseguir as primeiras visitas ou vendas.',
          'Se houver vendas, usa os dados para escolher uma oportunidade concreta de conversão, retenção ou rentabilidade.',
          'Se faltarem dados, diz claramente o que falta e escolhe uma ação que possa ser feita sem inventar resultados.',
          'Não afirmes que executaste qualquer ação. Não recomendes anúncios pagos sem orçamento confirmado.',
        ].join('\n'),
      }],
      business: {
        name: workspace.name,
        projectName: project?.name || '',
        projectType: project?.type || '',
        description: project?.description || '',
        goal: goal ? goal.title + ' — ' + goal.target + ' ' + goal.currency : '',
      },
      website: {
        draftExists: Boolean(websiteRecord?.draft),
        published: Boolean(websiteRecord?.publishedHtml),
        headline: readText(websiteDraft.headline, 100),
        productCount: websiteProducts.length,
        products: websiteProducts,
        customerSupportEnabled: websiteDraft.supportEnabled !== false,
      },
      sales: salesContext,
      recommendations: generateWeeklyActions(rows),
      workspaceContext: {
        project: { name: project?.name || '', type: project?.type || '', description: project?.description || '' },
        websiteOrders: { total: websiteOrders.length, statuses: websiteOrders.reduce<Record<string, number>>((counts, order) => {
          counts[order.status] = (counts[order.status] || 0) + 1;
          return counts;
        }, {}) },
      },
    });
    return res.json({ recommendation, provider: 'gemini', generatedAt: new Date().toISOString() });
  } catch (error: unknown) {
    const code = error instanceof Error ? error.message : '';
    const record = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown } : {};
    const status = Number(record.status ?? record.code ?? 0) || 0;
    console.error('[EMBER AI] Next-step recommendation failed', { code: code.slice(0, 80), status });
    if (code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: 'A EMBER AI ainda não está configurada neste servidor.' });
    if (code === 'AI_INVALID_RESPONSE') return res.status(502).json({ error: 'A EMBER AI devolveu uma recomendação inválida. Tenta novamente.' });
    if (status === 429) return res.status(503).json({ error: 'O Gemini atingiu o limite de utilização. Tenta novamente mais tarde.' });
    return res.status(502).json({ error: 'Não foi possível gerar a recomendação da EMBER agora. Podes tentar novamente.' });
  }
});

const businessChatLimiter = limiters.create({ max: 20, windowMs: 60_000 });
app.post('/api/business/ai/chat', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const limit = businessChatLimiter.check('business-chat:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'Atingiste o limite de mensagens. Espera um minuto e tenta novamente.' });

  const rawMessages = req.body?.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length < 1 || rawMessages.length > 40) {
    return res.status(400).json({ error: 'A conversa deve incluir entre 1 e 40 mensagens.' });
  }
  const messages = rawMessages.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const message = item as Record<string, unknown>;
    if ((message.role !== 'user' && message.role !== 'model') || typeof message.content !== 'string') return null;
    const content = message.content.trim();
    if (!content || content.length > 3000) return null;
    return { role: message.role, content };
  });
  if (messages.some((message) => message === null) || messages[messages.length - 1]?.role !== 'user') {
    return res.status(400).json({ error: 'Uma ou mais mensagens são inválidas.' });
  }

  const workspace = access.workspace;
  const projects = store.db.businessProjects.filter((item) => item.workspaceId === workspace.id);
  const requestedProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
  if (requestedProjectId && !projects.some((item) => item.id === requestedProjectId)) {
    return res.status(404).json({ error: 'Business project not found.' });
  }
  const project = requestedProjectId
    ? projects.find((item) => item.id === requestedProjectId)
    : projects[projects.length - 1];
  const projectId = project?.id ?? null;
  const goal = project
    ? store.db.businessGoals.find((item) => item.workspaceId === workspace.id && item.projectId === project.id)
    : undefined;
  const dataset = getProjectSales(workspace.id, projectId);
  const rows = dataset?.rows ?? [];
  const websiteRecord = getProjectWebsiteDraft(workspace.id, projectId);
  const websiteDraft = websiteRecord?.draft ?? {};
  const websiteOrders = store.db.businessOrders.filter((order) =>
    order.workspaceId === workspace.id && (!websiteRecord?.publishedSlug || order.siteSlug === websiteRecord.publishedSlug)
  );
  const commerceContext = buildBusinessAICommerceContext(
    rows.map((row) => ({ orderId: row.orderId, date: row.date, total: Number(row.total || 0), currency: row.currency || 'EUR', product: row.product, cost: row.cost, expenses: row.expenses })),
    websiteOrders.map((order) => order.status)
  );
  const readDraftText = (value: unknown, max = 180): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';
  const websiteProducts = Array.isArray(websiteDraft.products)
    ? websiteDraft.products.slice(0, 30).map((raw) => {
        const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        return {
          name: readDraftText(item.name ?? item.title, 100),
          description: readDraftText(item.description, 240),
          price: readDraftText(item.price ?? item.priceLabel, 40),
          category: readDraftText(item.category, 80),
        };
      }).filter((item) => item.name)
    : [];
  const websiteOrderProducts = new Map<string, number>();
  for (const order of websiteOrders) {
    if (order.status === 'cancelled') continue;
    for (const item of order.items) {
      const name = String(item.productName || '').trim().slice(0, 100);
      if (name) websiteOrderProducts.set(name, (websiteOrderProducts.get(name) || 0) + Math.max(0, Number(item.quantity) || 0));
    }
  }
  const automation = getProjectAutomation(workspace.id, projectId);
  const integrationContext = store.db.businessIntegrations
    .filter((item) => item.workspaceId === workspace.id && (!item.projectId || item.projectId === projectId))
    .map((item) => ({
      provider: item.provider,
      connected: true,
      lastTestedAt: item.lastTestedAt,
      lastSyncedAt: item.lastSyncedAt,
      lastSyncCount: item.lastSyncCount,
    }));
  const workspaceContext = {
    projects: projects.slice(-10).map((item) => ({
      name: item.name, type: item.type, description: item.description, status: item.status,
    })),
    goals: store.db.businessGoals
      .filter((item) => item.workspaceId === workspace.id && (!projectId || item.projectId === projectId))
      .slice(-10)
      .map((item) => ({ title: item.title, target: item.target, currency: item.currency, dueDate: item.dueDate })),
    websiteProducts,
    websiteOrders: {
      total: websiteOrders.length,
      byStatus: commerceContext.websiteOrders.byStatus,
      productsByQuantity: [...websiteOrderProducts.entries()]
        .sort((a, b) => b[1] - a[1]).slice(0, 10)
        .map(([name, quantity]) => ({ name, quantity })),
    },
    integrations: integrationContext,
    automation: automation ? {
      weeklySummaryEnabled: automation.weeklySummaryEnabled,
      actionDecisions: Object.entries(automation.actionDecisions || {}).slice(-12)
        .map(([id, decision]) => ({ id, status: decision.status, decidedAt: decision.decidedAt })),
      lastRun: automation.lastRun ? {
        ranAt: automation.lastRun.ranAt,
        periodStart: automation.lastRun.periodStart,
        periodEnd: automation.lastRun.periodEnd,
        revenue: automation.lastRun.revenue,
        orders: automation.lastRun.orders,
        currency: automation.lastRun.currency,
      } : null,
    } : null,
  };
  const cleanMessages = messages as Array<{ role: 'user' | 'model'; content: string }>;
  const conversationMemory = cleanMessages.slice(0, -16).slice(-20)
    .map((message) => (message.role === 'user' ? 'Utilizador: ' : 'EMBER AI: ') + message.content.slice(0, 600))
    .join('\n')
    .slice(-12_000);

  void replyAsBusinessAI({
    messages: cleanMessages,
    conversationMemory,
    business: {
      name: workspace.name,
      projectName: project?.name || '',
      projectType: project?.type || '',
      description: project?.description || '',
      goal: goal ? goal.title + ' — ' + goal.target + ' ' + goal.currency : '',
    },
    website: {
      draftExists: Boolean(websiteRecord?.draft),
      published: Boolean(websiteRecord?.publishedHtml),
      headline: typeof websiteDraft.headline === 'string' ? websiteDraft.headline.slice(0, 100) : '',
      productCount: websiteProducts.length,
      products: websiteProducts,
      customerSupportEnabled: websiteDraft.supportEnabled !== false,
    },
    sales: commerceContext,
    recommendations: generateWeeklyActions(rows),
    workspaceContext,
  }).then((reply) => {
    const savedMessages = [...cleanMessages, { role: 'model' as const, content: reply }].slice(-40);
    const existingIndex = store.db.businessAiConversations.findIndex((item) =>
      item.workspaceId === workspace.id && (item.projectId ?? null) === projectId
    );
    const conversation = { workspaceId: workspace.id, projectId, messages: savedMessages, updatedAt: new Date().toISOString() };
    if (existingIndex >= 0) store.db.businessAiConversations[existingIndex] = conversation;
    else store.db.businessAiConversations.push(conversation);
    store.scheduleSave();
    return res.json({ reply, provider: 'gemini' });
  }).catch((error: unknown) => {
    const code = error instanceof Error ? error.message : '';
    const errorRecord = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown; message?: unknown; name?: unknown } : {};
    const safeMessage = String(errorRecord.message ?? code ?? 'Unknown Gemini error')
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
      .slice(0, 400);
    const providerStatus = Number(errorRecord.status ?? errorRecord.code ?? 0)
      || Number(safeMessage.match(/(?:\"code\"|\"status\"|code|status)[\\\"':= ]+(429|500|502|503|504)/i)?.[1] ?? 0);
    console.error('[EMBER AI] Gemini request failed', {
      name: String(errorRecord.name ?? 'Error').slice(0, 80),
      status: providerStatus,
      message: safeMessage,
    });
    if (code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: 'A EMBER AI ainda não está configurada. Define GEMINI_API_KEY nas variáveis de ambiente do servidor.' });
    if (code === 'AI_INVALID_RESPONSE') return res.status(502).json({ error: 'A EMBER AI devolveu uma resposta inválida. Tenta novamente.' });
    if (providerStatus === 401 || providerStatus === 403 || /API_KEY_INVALID|API key not valid|invalid api key/i.test(safeMessage)) return res.status(502).json({ error: 'O Google Gemini está a rejeitar todas as chaves configuradas no servidor. É necessário validar a chave Gemini nas variáveis do Render.' });
    if (providerStatus === 429) return res.status(503).json({ error: 'A EMBER AI atingiu o limite de utilização do Gemini. Verifica a quota e tenta novamente mais tarde.' });
    if (providerStatus === 503 || /UNAVAILABLE|high demand|temporarily unavailable/i.test(safeMessage)) return res.status(503).json({ error: 'O Gemini está temporariamente sobrecarregado. A EMBER tentou novamente automaticamente; espera um pouco e volta a enviar a mensagem.' });
    if (providerStatus === 404) return res.status(502).json({ error: 'O modelo Gemini configurado não está disponível para esta chave ou API.' });
    return res.status(502).json({ error: 'Não foi possível contactar a EMBER AI agora. Consulta os registos do servidor para identificar a causa.' });
  });
});

// EMBER BUSINESS WEBSITE AI
// ========================
const websiteAiLimiter = limiters.create({ max: 8, windowMs: 60_000 });
app.post('/api/business/website/generate', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access) return res.status(404).json({ error: 'Business workspace not found.' });
  const limit = websiteAiLimiter.check(`website-ai:${req.user!.id}`);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'Atingiste o limite de gerações. Tenta novamente dentro de um minuto.' });
  const brief = req.body?.brief;
  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) {
    return res.status(400).json({ error: 'Indica os dados do negócio para gerar o conteúdo.' });
  }
  const bounded = {
    brand: typeof brief.brand === 'string' ? brief.brand.trim().slice(0, 50) : '',
    category: typeof brief.category === 'string' ? brief.category.trim().slice(0, 70) : '',
    audience: typeof brief.audience === 'string' ? brief.audience.trim().slice(0, 160) : '',
    offer: typeof brief.offer === 'string' ? brief.offer.trim().slice(0, 180) : '',
    currentHeadline: typeof brief.currentHeadline === 'string' ? brief.currentHeadline.trim().slice(0, 100) : '',
    currentDescription: typeof brief.currentDescription === 'string' ? brief.currentDescription.trim().slice(0, 350) : '',
    editInstruction: typeof brief.editInstruction === 'string' ? brief.editInstruction.trim().slice(0, 1200) : '',
    userPrompt: typeof brief.userPrompt === 'string' ? brief.userPrompt.trim().slice(0, 1500) : '',
    conversationHistory: Array.isArray(brief.conversationHistory) ? brief.conversationHistory.slice(-12).flatMap((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const message = item as Record<string, unknown>;
      if ((message.role !== 'user' && message.role !== 'assistant') || typeof message.content !== 'string') return [];
      const content = message.content.trim().slice(0, 900);
      return content ? [{ role: message.role, content }] : [];
    }) : [],
    currentDraft: (() => {
      const raw = brief.currentDraft && typeof brief.currentDraft === 'object' && !Array.isArray(brief.currentDraft)
        ? brief.currentDraft as Record<string, unknown>
        : {};
      const result: Record<string, unknown> = {};
      const limits: Record<string, number> = {
        brand: 50, category: 70, audience: 160, offer: 180, headline: 100, description: 350,
        cta: 35, aboutHeadline: 70, aboutDescription: 240, productSectionHeadline: 60,
        valueHeadline: 65, valueDescription: 220, closingHeadline: 70, closingDescription: 180,
        heroLayout: 20, heroImagePosition: 20, accent: 7, animation: 20, seoTitle: 60, seoDescription: 160,
      };
      for (const [field, max] of Object.entries(limits)) {
        if (typeof raw[field] === 'string') result[field] = (raw[field] as string).trim().slice(0, max);
      }
      for (const field of ['showAbout', 'showContact']) {
        if (typeof raw[field] === 'boolean') result[field] = raw[field];
      }
      if (Array.isArray(raw.products)) {
        result.products = raw.products.slice(0, 8).flatMap((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
          const product = item as Record<string, unknown>;
          return [{
            name: typeof product.name === 'string' ? product.name.trim().slice(0, 100) : '',
            description: typeof product.description === 'string' ? product.description.trim().slice(0, 160) : '',
          }];
        });
      }
      if (Array.isArray(raw.generatedSections)) {
        result.generatedSections = raw.generatedSections.slice(0, 2).flatMap((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
          const section = item as Record<string, unknown>;
          return [{
            eyebrow: typeof section.eyebrow === 'string' ? section.eyebrow.trim().slice(0, 24) : '',
            title: typeof section.title === 'string' ? section.title.trim().slice(0, 70) : '',
            body: typeof section.body === 'string' ? section.body.trim().slice(0, 260) : '',
            style: typeof section.style === 'string' ? section.style.slice(0, 20) : '',
          }];
        });
      }
      return result;
    })(),
  };
  if (!bounded.brand || !bounded.category || !bounded.offer) {
    return res.status(400).json({ error: 'Preenche a marca, o tipo de negócio e a oferta antes de gerar.' });
  }
  void generateWebsiteCopy(bounded).then((copy) => {
    res.json({ copy, provider: 'gemini' });
  }).catch((error: unknown) => {
    const code = error instanceof Error ? error.message : '';
    if (code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: 'A geração por IA ainda não está configurada neste servidor. Define GEMINI_API_KEY nas variáveis de ambiente.' });
    if (code === 'AI_INVALID_RESPONSE') return res.status(502).json({ error: 'A IA devolveu uma resposta inválida. Tenta novamente.' });
    return res.status(502).json({ error: 'Não foi possível gerar o conteúdo agora. Tenta novamente mais tarde.' });
  });
});

// ========================
// EMBER BUSINESS MARKETING
// ========================
const businessAdCopyLimiter = limiters.create({ max: 12, windowMs: 60_000 });
app.post('/api/business/ads/copy/generate', requireAuth, async (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  if (!access.membership || !['owner', 'admin'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Só o proprietário ou um administrador pode criar campanhas.' });
  }
  const limit = businessAdCopyLimiter.check('business-ad-copy:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'Atingiste o limite de textos publicitários. Aguarda um minuto.' });
  const raw = req.body?.brief;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return res.status(400).json({ error: 'Indica o briefing da campanha.' });
  const goal = raw.goal;
  if (!['sales', 'traffic', 'awareness'].includes(String(goal))) return res.status(400).json({ error: 'Objetivo de campanha inválido.' });
  const brief = {
    businessName: typeof raw.businessName === 'string' ? raw.businessName.trim().slice(0, 80) : access.workspace.name,
    product: typeof raw.product === 'string' ? raw.product.trim().slice(0, 140) : '',
    audience: typeof raw.audience === 'string' ? raw.audience.trim().slice(0, 180) : '',
    offer: typeof raw.offer === 'string' ? raw.offer.trim().slice(0, 180) : '',
    goal: goal as 'sales' | 'traffic' | 'awareness',
    platform: typeof raw.platform === 'string' ? raw.platform.trim().slice(0, 80) : 'Instagram e Facebook',
    tone: typeof raw.tone === 'string' ? raw.tone.trim().slice(0, 80) : 'Premium e direto',
  };
  if (!brief.product) return res.status(400).json({ error: 'Indica o produto ou serviço que queres promover.' });
  try {
    const copy = await generateBusinessAdCopy(brief);
    return res.json({ copy, provider: 'gemini' });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: 'A geração de texto por IA não está configurada neste servidor.' });
    if (code === 'AI_INVALID_RESPONSE') return res.status(502).json({ error: 'A IA devolveu um anúncio inválido. Tenta novamente.' });
    const details = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown; message?: unknown } : {};
    const status = Number(details.status ?? details.code ?? 0);
    if (status === 429) return res.status(503).json({ error: 'O Gemini atingiu o limite de utilização. Tenta novamente mais tarde.' });
    return res.status(502).json({ error: 'Não foi possível gerar o anúncio neste momento. Tenta novamente.' });
  }
});

app.get('/api/business/marketing/draft', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  const resolved = resolveBusinessProject(access.workspace.id, req.query.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const projectId = resolved.project?.id ?? null;
  const saved = store.db.businessMarketingDrafts.find((item) =>
    item.workspaceId === access.workspace!.id && (item.projectId ?? null) === projectId
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ draft: saved?.draft ?? null, updatedAt: saved?.updatedAt ?? null });
});

app.put('/api/business/marketing/draft', requireAuth, (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  if (!access.membership || !['owner', 'admin'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Só o proprietário ou um administrador pode guardar campanhas.' });
  }
  const resolved = resolveBusinessProject(access.workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const raw = req.body?.draft;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Buffer.byteLength(JSON.stringify(raw), 'utf8') > 30_000) {
    return res.status(400).json({ error: 'O rascunho da campanha é inválido ou demasiado grande.' });
  }
  const campaign = raw.campaign && typeof raw.campaign === 'object' && !Array.isArray(raw.campaign)
    ? raw.campaign as Record<string, unknown> : null;
  const draft = {
    product: typeof raw.product === 'string' ? raw.product.trim().slice(0, 140) : '',
    audience: typeof raw.audience === 'string' ? raw.audience.trim().slice(0, 180) : '',
    offer: typeof raw.offer === 'string' ? raw.offer.trim().slice(0, 180) : '',
    goal: ['sales', 'traffic', 'awareness'].includes(String(raw.goal)) ? raw.goal : 'sales',
    platform: typeof raw.platform === 'string' ? raw.platform.trim().slice(0, 80) : 'Instagram e Facebook',
    tone: typeof raw.tone === 'string' ? raw.tone.trim().slice(0, 80) : 'Premium e direto',
    campaign: campaign ? {
      headline: typeof campaign.headline === 'string' ? campaign.headline.trim().slice(0, 70) : '',
      body: typeof campaign.body === 'string' ? campaign.body.trim().slice(0, 280) : '',
      cta: typeof campaign.cta === 'string' ? campaign.cta.trim().slice(0, 24) : '',
      hashtags: Array.isArray(campaign.hashtags) ? campaign.hashtags.slice(0, 8).filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.slice(0, 32)) : [],
      creativeDirection: typeof campaign.creativeDirection === 'string' ? campaign.creativeDirection.trim().slice(0, 200) : '',
    } : null,
    videoBrief: raw.videoBrief && typeof raw.videoBrief === 'object' && !Array.isArray(raw.videoBrief) ? (() => {
      const video = raw.videoBrief as Record<string, unknown>;
      return {
        title: typeof video.title === 'string' ? video.title.trim().slice(0, 120) : '',
        prompt: typeof video.prompt === 'string' ? video.prompt.trim().slice(0, 4000) : '',
        scenes: Array.isArray(video.scenes) ? video.scenes.slice(0, 8).map((scene) => {
          const item = scene && typeof scene === 'object' && !Array.isArray(scene) ? scene as Record<string, unknown> : {};
          return { time: typeof item.time === 'string' ? item.time.slice(0, 40) : '', visual: typeof item.visual === 'string' ? item.visual.slice(0, 300) : '', voice: typeof item.voice === 'string' ? item.voice.slice(0, 240) : '' };
        }) : [],
      };
    })() : null,
  };
  const projectId = resolved.project?.id ?? null;
  const existing = store.db.businessMarketingDrafts.find((item) =>
    item.workspaceId === access.workspace!.id && (item.projectId ?? null) === projectId
  );
  const record = { workspaceId: access.workspace.id, projectId, updatedBy: req.user!.id, updatedAt: new Date().toISOString(), draft };
  if (existing) Object.assign(existing, record);
  else store.db.businessMarketingDrafts.push(record);
  store.scheduleSave();
  return res.json({ ok: true, updatedAt: record.updatedAt });
});

// EMBER BUSINESS AI VIDEO ADS
// ========================
const businessVideoAdLimiter = limiters.create({ max: 2, windowMs: 10 * 60_000 });

app.post('/api/business/ads/video/generate', requireAuth, async (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  if (req.body?.confirmCost !== true) return res.status(400).json({ error: 'Confirma primeiro que aceitas uma eventual cobrança da Google.' });
  const limit = businessVideoAdLimiter.check('business-video:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'Já pediste vídeos recentemente. Aguarda alguns minutos antes de gerar outro.' });

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 4000) : '';
  const inspirationUrl = typeof req.body?.inspirationUrl === 'string' ? req.body.inspirationUrl.trim().slice(0, 2048) : '';
  let safeInspirationUrl = '';
  if (inspirationUrl) {
    try {
      const parsed = new URL(inspirationUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hostname === 'localhost' || parsed.hostname.endsWith('.localhost') || parsed.hostname.endsWith('.local') || /^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname) || parsed.hostname.includes(':')) {
        return res.status(400).json({ error: 'O link de inspiração tem de ser um URL HTTPS público, sem credenciais nem endereço IP.' });
      }
      safeInspirationUrl = parsed.href;
    } catch {
      return res.status(400).json({ error: 'O link de inspiração não é válido. Usa um endereço HTTPS completo.' });
    }
  }

  const duration = Number(req.body?.duration);
  const aspectRatio = req.body?.aspectRatio;
  if (!prompt || prompt.length < 20) return res.status(400).json({ error: 'O briefing do vídeo é demasiado curto.' });
  if (![5, 8, 10, 15].includes(duration)) return res.status(400).json({ error: 'Duração de vídeo inválida.' });
  if (aspectRatio !== '9:16' && aspectRatio !== '16:9') return res.status(400).json({ error: 'Formato de vídeo inválido.' });

  const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
  let imageInput: { type: 'image'; data: string; mime_type: string } | null = null;
  if (imageDataUrl) {
    const match = imageDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || match[2].length > 2_100_000) return res.status(400).json({ error: 'A imagem de referência é inválida ou demasiado grande (máximo 1,5 MB).' });
    imageInput = { type: 'image', data: match[2], mime_type: match[1] };
  }

  // Reuse the same Gemini API key already used by EMBER Business AI chat.
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.Gemini_API_Key_2?.trim();
  if (!apiKey) return res.status(503).json({ error: 'A ligação Gemini da EMBER não está configurada no servidor.' });

  try {
    const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(165_000),
      body: JSON.stringify({
        model: 'gemini-omni-1.2-flash',
        input: imageInput ? [imageInput, { type: 'text', text: prompt + (safeInspirationUrl ? '\n\nUse this public page as brand and visual inspiration: ' + safeInspirationUrl + '. Extract style and product details; do not copy protected creative assets.' : '') }] : prompt + (safeInspirationUrl ? '\n\nUse this public page as brand and visual inspiration: ' + safeInspirationUrl + '. Extract style and product details; do not copy protected creative assets.' : ''),
        store: false,
        ...(safeInspirationUrl ? { tools: [{ type: 'url_context' }] } : {}),
        response_format: {
          type: 'video',
          duration: duration + 's',
          resolution: '720p',
          aspect_ratio: aspectRatio,
        },
      }),
    });
    const payload = await upstream.json().catch(() => ({})) as {
      error?: { message?: string; status?: string; code?: number };
      steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
      status?: string;
    };
    if (!upstream.ok) {
      const providerMessage = String(payload.error?.message || payload.error?.status || 'Unknown provider error').slice(0, 300);
      console.error('[EMBER video ads] Gemini request failed', { status: upstream.status, message: providerMessage });
      if (upstream.status === 401 || upstream.status === 403) return res.status(502).json({ error: 'A Google rejeitou a chave Gemini configurada na EMBER. Confirma se é uma chave de um projeto com acesso ao Gemini Omni.' });
      if (upstream.status === 402 || upstream.status === 429) return res.status(503).json({ error: 'A geração não foi aceite pela Google: verifica o plano, saldo e quota do projeto Gemini.' });
      if (upstream.status === 404) return res.status(502).json({ error: 'O modelo Gemini Omni não está disponível para esta chave ou projeto.' });
      return res.status(502).json({ error: 'A Google não conseguiu gerar o vídeo. Tenta novamente mais tarde.' });
    }
    const videoPart = (payload.steps || []).flatMap((step) => step.type === 'model_output' ? (step.content || []) : []).find((part) => part.type === 'video' && typeof part.data === 'string');
    if (!videoPart?.data || videoPart.data.length > 30_000_000) {
      console.error('[EMBER video ads] Gemini returned no usable inline video', { status: payload.status || 'unknown' });
      return res.status(502).json({ error: 'A Google terminou o pedido sem devolver um ficheiro de vídeo utilizável.' });
    }
    return res.json({ videoData: videoPart.data, mimeType: 'video/mp4', model: 'gemini-omni-1.2-flash' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[EMBER video ads] Generation request failed', { message: message.slice(0, 240) });
    if (/timeout|aborted/i.test(message)) return res.status(504).json({ error: 'A geração demorou demasiado tempo. Não repitas imediatamente; confirma primeiro se a Google concluiu o pedido.' });
    return res.status(502).json({ error: 'Não foi possível contactar o serviço de vídeo da Google.' });
  }
});

// ========================
// EMBER BUSINESS AI IMAGE ADS
// ========================
const businessImageAdLimiter = limiters.create({ max: 3, windowMs: 10 * 60_000 });

app.post('/api/business/ads/image/generate', requireAuth, async (req: AuthedRequest, res) => {
  const access = getBusinessWorkspaceForUser(req.user!);
  if (!access?.workspace) return res.status(404).json({ error: 'Business workspace not found.' });
  if (req.body?.confirmCost !== true) return res.status(400).json({ error: 'Confirma primeiro que aceitas uma eventual cobrança da Google.' });
  const limit = businessImageAdLimiter.check('business-image:' + req.user!.id);
  setRateLimitHeaders(res, limit);
  if (!limit.allowed) return res.status(429).json({ error: 'Já geraste imagens recentemente. Aguarda alguns minutos antes de tentar novamente.' });

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 4000) : '';
  const inspirationUrl = typeof req.body?.inspirationUrl === 'string' ? req.body.inspirationUrl.trim().slice(0, 2048) : '';
  let safeInspirationUrl = '';
  if (inspirationUrl) {
    try {
      const parsed = new URL(inspirationUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hostname === 'localhost' || parsed.hostname.endsWith('.localhost') || parsed.hostname.endsWith('.local') || /^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname) || parsed.hostname.includes(':')) {
        return res.status(400).json({ error: 'O link de inspiração tem de ser um URL HTTPS público, sem credenciais nem endereço IP.' });
      }
      safeInspirationUrl = parsed.href;
    } catch {
      return res.status(400).json({ error: 'O link de inspiração não é válido. Usa um endereço HTTPS completo.' });
    }
  }

  const aspectRatio = req.body?.aspectRatio;
  if (!prompt || prompt.length < 20) return res.status(400).json({ error: 'A descrição da imagem é demasiado curta.' });
  if (!['1:1', '4:5', '9:16', '16:9'].includes(aspectRatio)) return res.status(400).json({ error: 'Formato de imagem inválido.' });
  const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
  const parts: Array<Record<string, unknown>> = [];
  if (imageDataUrl) {
    const match = imageDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || match[2].length > 2_100_000) return res.status(400).json({ error: 'A imagem de referência é inválida ou demasiado grande (máximo 1,5 MB).' });
    parts.push({ type: 'image', data: match[2], mime_type: match[1] });
  }
  parts.push({ type: 'text', text: prompt });
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.Gemini_API_Key_2?.trim();
  if (!apiKey) return res.status(503).json({ error: 'A ligação Gemini da EMBER não está configurada no servidor.' });
  try {
    const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        model: 'gemini-3.1-flash-image',
        input: parts.length === 1 ? prompt + (safeInspirationUrl ? '\n\nUse this public page as brand and visual inspiration: ' + safeInspirationUrl + '. Extract style and product details; do not copy protected creative assets.' : '') : [...parts.slice(0, -1), { type: 'text', text: prompt + (safeInspirationUrl ? '\n\nUse this public page as brand and visual inspiration: ' + safeInspirationUrl + '. Extract style and product details; do not copy protected creative assets.' : '') }],
        store: false,
        ...(safeInspirationUrl ? { tools: [{ type: 'url_context' }] } : {}),
        response_format: { type: 'image', aspect_ratio: aspectRatio },
      }),
    });
    const payload = await upstream.json().catch(() => ({})) as {
      error?: { message?: string; status?: string };
      steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
    };
    if (!upstream.ok) {
      const providerMessage = String(payload.error?.message || payload.error?.status || 'Unknown provider error').slice(0, 240);
      console.error('[EMBER image ads] Gemini request failed', { status: upstream.status, message: providerMessage });
      if (upstream.status === 401 || upstream.status === 403) return res.status(502).json({ error: 'A Google rejeitou a chave Gemini configurada na EMBER. Confirma o acesso ao modelo de imagens.' });
      if (upstream.status === 402 || upstream.status === 429) return res.status(503).json({ error: 'A Google não aceitou a geração: verifica os créditos, faturação e quota do projeto Gemini.' });
      if (upstream.status === 404) return res.status(502).json({ error: 'O modelo de geração de imagens não está disponível para esta chave ou projeto.' });
      return res.status(502).json({ error: 'A Google não conseguiu gerar a imagem. Tenta novamente mais tarde.' });
    }
    const imagePart = (payload.steps || []).flatMap(step => step.type === 'model_output' ? (step.content || []) : []).find(part => part.type === 'image' && typeof part.data === 'string');
    if (!imagePart?.data || imagePart.data.length > 18_000_000) {
      console.error('[EMBER image ads] Gemini returned no usable image');
      return res.status(502).json({ error: 'A Google terminou o pedido sem devolver uma imagem utilizável.' });
    }
    return res.json({ imageDataUrl: 'data:' + (imagePart.mime_type || 'image/png') + ';base64,' + imagePart.data, mimeType: imagePart.mime_type || 'image/png', model: 'gemini-3.1-flash-image' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[EMBER image ads] Generation request failed', { message: message.slice(0, 200) });
    if (/timeout|aborted/i.test(message)) return res.status(504).json({ error: 'A geração da imagem demorou demasiado tempo. Tenta novamente mais tarde.' });
    return res.status(502).json({ error: 'Não foi possível contactar o serviço de geração de imagens da Google.' });
  }
});

// ========================
// EMBER BUSINESS WEBSITE PUBLISHING
// ========================
function websiteEscape(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
function collectPublishedUploadFilenames(value: unknown, found = new Set<string>(), depth = 0): Set<string> {
  if (depth > 20 || found.size >= 100) return found;
  if (typeof value === 'string') {
    const filename = extractUploadFilename(value);
    if (filename) found.add(filename);
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 500)) collectPublishedUploadFilenames(item, found, depth + 1);
    return found;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>).slice(0, 500)) collectPublishedUploadFilenames(item, found, depth + 1);
  }
  return found;
}
function getPublicAppOrigin(): string {
  const configured = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'https://ember-business-app.onrender.com';
  try { const parsed = new URL(configured); return parsed.protocol === 'https:' ? parsed.origin : 'https://ember-business-app.onrender.com'; }
  catch { return 'https://ember-business-app.onrender.com'; }
}
function renderPublishedBusinessWebsite(draft: Record<string, unknown>, siteSlug = '', publicOrigin = getPublicAppOrigin()): string {
  const brand = websiteEscape(draft.brand || 'O meu negócio');
  const category = websiteEscape(draft.category);
  const headline = websiteEscape(draft.headline);
  const description = websiteEscape(draft.description);
  const seoTitle = websiteEscape(String(draft.seoTitle || draft.brand || 'O meu negócio').trim().slice(0, 60));
  const seoDescription = websiteEscape(String(draft.seoDescription || draft.description || '').trim().slice(0, 160));
  const cta = websiteEscape(draft.cta || 'Saber mais');
  const email = websiteEscape(draft.email);
  const offer = websiteEscape(draft.offer);
  const aboutHeadline = websiteEscape(draft.aboutHeadline || 'Feito para fazer parte do teu dia.');
  const aboutDescription = websiteEscape(draft.aboutDescription || draft.offer);
  const productSectionHeadline = websiteEscape(draft.productSectionHeadline || 'Escolhas com intenção.');
  const valueHeadline = websiteEscape(draft.valueHeadline || 'Pensado para ti.');
  const valueDescription = websiteEscape(draft.valueDescription || draft.offer || 'Uma experiência simples, com atenção ao que realmente importa.');
  const closingHeadline = websiteEscape(draft.closingHeadline || 'Vamos começar?');
  const closingDescription = websiteEscape(draft.closingDescription || 'Descobre o que preparámos para ti.');
  const safeImageUrl = (value: unknown): string => {
    if (typeof value !== 'string' || value.length > 500) return '';
    const uploadFilename = extractUploadFilename(value);
    if (uploadFilename && siteSlug) return `/site/${encodeURIComponent(siteSlug)}/assets/${encodeURIComponent(uploadFilename)}`;
    try { const parsed = new URL(value); return parsed.protocol === 'https:' ? parsed.href : ''; } catch { return ''; }
  };
  const heroImage = safeImageUrl(draft.heroImageUrl);
  const canonicalUrl = siteSlug ? publicOrigin + '/site/' + encodeURIComponent(siteSlug) : publicOrigin + '/';
  const socialImageUrl = new URL(heroImage || 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1400&q=85', publicOrigin).href;
  const heroLayout = ['split', 'centered', 'image-first'].includes(String(draft.heroLayout)) ? String(draft.heroLayout) : 'split';
  const heroImagePosition = ['center', 'top', 'bottom'].includes(String(draft.heroImagePosition)) ? String(draft.heroImagePosition) : 'center';
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(draft.accent || '')) ? String(draft.accent) : '#287b59';
  const animation = ['none', 'fade', 'float', 'stagger'].includes(String(draft.animation)) ? String(draft.animation) : 'none';
  const animationCss = animation === 'float' ? '@keyframes emberFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}.visual{animation:emberFloat 5s ease-in-out infinite}' : animation === 'stagger' ? '@keyframes emberRise{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:translateY(0)}}.hero>div:first-child,.hero>.visual,.section{animation:emberRise .8s both}.hero>.visual{animation-delay:.12s}.section{animation-delay:.2s}.product{animation:emberRise .7s both}.product:nth-child(2){animation-delay:.12s}.product:nth-child(3){animation-delay:.24s}' : animation === 'fade' ? '@keyframes emberFade{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}main>section{animation:emberFade .75s ease-out both}main>section:nth-child(2){animation-delay:.15s}main>section:nth-child(3){animation-delay:.25s}' : '';
  const motionSafety = '@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;scroll-behavior:auto!important}}';
  const imageUrls = [
    'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1400&q=85',
    'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=900&q=85',
    'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=900&q=85',
  ];
  const products = Array.isArray(draft.products) ? draft.products.filter((raw) => raw && typeof raw === 'object' && String((raw as Record<string, unknown>).name || '').trim()).slice(0, 8).map((raw, index) => {
    const p = raw as Record<string, unknown>;
    const image = safeImageUrl(p.imageUrl) || imageUrls[index % imageUrls.length];
    let productUrl = ''; try { const parsed = new URL(String(p.productUrl || '')); if (parsed.protocol === 'https:') productUrl = parsed.href; } catch { /* Ignore invalid product links. */ }
    const stock = typeof p.stock === 'number' && Number.isInteger(p.stock) && p.stock >= 0 ? p.stock : null;
    const stockLabel = stock === null ? '' : '<small class="stock">' + (stock === 0 ? 'Esgotado' : stock + ' em stock') + '</small>';
    const addButton = stock === 0 ? '<button class="add-cart" type="button" disabled>Esgotado</button>' : '<button class="add-cart" type="button" data-add-cart>Adicionar ao carrinho</button>';
    return '<article class="product" data-product-index="' + index + '"' + (stock === null ? '' : ' data-stock="' + stock + '"') + '><div class="product-image" role="img" aria-label="Imagem ilustrativa de ' + websiteEscape(p.name) + '" style="background-image:linear-gradient(145deg,rgba(20,18,15,.03),rgba(20,18,15,.14)),url(&quot;' + websiteEscape(image) + '&quot;)"></div><h3>' + websiteEscape(p.name) + '</h3><p>' + websiteEscape(p.description) + '</p><strong>' + websiteEscape(p.price) + '</strong>' + stockLabel + addButton + (productUrl ? '<a class="buy-link" href="' + websiteEscape(productUrl) + '" target="_blank" rel="noopener noreferrer">Ver produto ↗</a>' : '') + '</article>';
  }).join('') : '';
  const generatedSections = Array.isArray(draft.generatedSections) ? draft.generatedSections.slice(0, 2).map((raw, index) => { const section = raw as Record<string, unknown>; return '<section class="section generated-section style-' + (["editorial","highlight","minimal"].includes(String(section.style)) ? String(section.style) : "minimal") + '" id="destaque-' + (index + 1) + '"><small>' + websiteEscape(section.eyebrow) + '</small><h2>' + websiteEscape(section.title) + '</h2><p>' + websiteEscape(section.body) + '</p></section>'; }).join('') : '';
  const about = draft.showAbout === false ? '' : '<section class="section" id="sobre"><small>SOBRE O NEGÓCIO</small><h2>' + aboutHeadline + '</h2><p>' + aboutDescription + '</p></section>';
  const contact = draft.showContact === false ? '' : '<section class="section" id="contacto"><small>CONTACTOS</small><h2>Estamos por aqui.</h2><p><a href="mailto:' + email + '">' + email + '</a></p></section>';
  const ctaTarget = products ? '#colecao' : draft.showContact === false ? (draft.showAbout === false ? '#topo' : '#sobre') : '#contacto';

  const supportWidget = draft.supportEnabled === false || !siteSlug ? '' : `
<style>
#ember-support-launcher{position:fixed;z-index:9998;right:22px;bottom:22px;display:flex;align-items:center;gap:10px;padding:13px 17px;border:1px solid rgba(255,255,255,.16);border-radius:999px;background:#151b17;color:#fff;font:600 12px Inter,Arial,sans-serif;box-shadow:0 12px 38px rgba(0,0,0,.24);cursor:pointer}
#ember-support-launcher span{width:8px;height:8px;border-radius:50%;background:#83b88d;box-shadow:0 0 0 4px rgba(131,184,141,.13)}
#ember-support-panel{position:fixed;z-index:9999;right:22px;bottom:82px;width:min(370px,calc(100vw - 28px));height:min(520px,calc(100dvh - 112px));display:flex;flex-direction:column;overflow:hidden;border:1px solid #dcded9;border-radius:18px;background:#fbfcfa;color:#172019;font:13px Inter,Arial,sans-serif;box-shadow:0 22px 75px rgba(0,0,0,.28)}
#ember-support-panel[hidden]{display:none}
#ember-support-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px;background:#172019;color:#fff}
#ember-support-head strong{display:block;font-size:13px;font-weight:600}
#ember-support-head small{display:block;margin-top:4px;color:#c1cdc2;font-size:10px;letter-spacing:0}
#ember-support-close{width:30px;height:30px;border:1px solid rgba(255,255,255,.2);border-radius:8px;background:transparent;color:#fff;font-size:18px;cursor:pointer}
#ember-support-messages{flex:1;min-height:0;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
.ember-support-message{max-width:88%;padding:10px 12px;border-radius:13px;background:#edf1ed;color:#202820;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.ember-support-message.user{align-self:flex-end;background:#263f2d;color:#fff}
#ember-support-form{display:flex;gap:8px;padding:12px;border-top:1px solid #e6e9e4}
#ember-support-input{min-width:0;flex:1;padding:11px 12px;border:1px solid #d8ded8;border-radius:10px;background:#fff;color:#172019;font:inherit;outline:none}
#ember-support-input:focus{border-color:#72977a;box-shadow:0 0 0 3px rgba(114,151,122,.13)}
#ember-support-send{padding:0 14px;border:0;border-radius:10px;background:#263f2d;color:#fff;font:600 11px Inter,Arial,sans-serif;cursor:pointer}
#ember-support-send:disabled{opacity:.5;cursor:wait}
#ember-support-note{margin:0;padding:0 14px 12px;color:#79847a;font-size:9px;line-height:1.45}
@media(max-width:480px){#ember-support-launcher{right:14px;bottom:14px}#ember-support-panel{right:14px;bottom:72px;width:calc(100vw - 28px);height:min(500px,calc(100dvh - 94px))}}
</style>
<button id="ember-support-launcher" type="button" aria-controls="ember-support-panel" aria-expanded="false"><span></span> Falar com a loja</button>
<section id="ember-support-panel" role="dialog" aria-label="Assistente de apoio ao cliente" aria-modal="false" hidden>
 <div id="ember-support-head"><div><strong>Assistente de ${websiteEscape(draft.brand || 'loja')}</strong><small>Respostas automáticas · Apoio ao cliente</small></div><button id="ember-support-close" type="button" aria-label="Fechar assistente">×</button></div>
 <div id="ember-support-messages" aria-live="polite"><div class="ember-support-message">Olá! Sou o assistente virtual da loja. Como posso ajudar?</div></div>
 <form id="ember-support-form"><input id="ember-support-input" maxlength="1000" autocomplete="off" placeholder="Escreve a tua pergunta…" aria-label="A tua pergunta" required><button id="ember-support-send" type="submit">Enviar</button></form>
 <p id="ember-support-note">Assistente de IA: pode cometer erros. Não partilhes dados de pagamento ou palavras-passe.</p>
</section>
<script>
(function(){
 const slug=${JSON.stringify(siteSlug)};
 const launcher=document.getElementById('ember-support-launcher');
 const panel=document.getElementById('ember-support-panel');
 const close=document.getElementById('ember-support-close');
 const messagesEl=document.getElementById('ember-support-messages');
 const form=document.getElementById('ember-support-form');
 const input=document.getElementById('ember-support-input');
 const send=document.getElementById('ember-support-send');
 const history=[];
 let busy=false;
 function addMessage(role,text){
  const node=document.createElement('div');
  node.className='ember-support-message'+(role==='user'?' user':'');
  node.textContent=text;
  messagesEl.appendChild(node);
  messagesEl.scrollTop=messagesEl.scrollHeight;
 }
 function toggle(open){
  panel.hidden=!open;
  launcher.setAttribute('aria-expanded',String(open));
  if(open)input.focus();
 }
 launcher.addEventListener('click',()=>toggle(panel.hidden));
 close.addEventListener('click',()=>toggle(false));
 form.addEventListener('submit',async function(event){
  event.preventDefault();
  const content=input.value.trim();
  if(!content||busy)return;
  history.push({role:'user',content});
  addMessage('user',content);
  input.value='';
  busy=true;send.disabled=true;send.textContent='…';
  const typing=document.createElement('div');
  typing.className='ember-support-message';
  typing.textContent='A preparar resposta…';
  messagesEl.appendChild(typing);messagesEl.scrollTop=messagesEl.scrollHeight;
  try{
   const response=await fetch('/api/public/sites/'+encodeURIComponent(slug)+'/support',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:history.slice(-8)})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Não foi possível responder neste momento.');
   const reply=String(data.reply||'Não consegui preparar uma resposta. Contacta diretamente a loja.').slice(0,3000);
   history.push({role:'model',content:reply});
   typing.textContent=reply;
  }catch(error){
   typing.textContent=error instanceof Error?error.message:'O assistente está indisponível. Consulta a secção Contactos do website.';
  }finally{
   busy=false;send.disabled=false;send.textContent='Enviar';input.focus();
  }
 });
})();
</script>`;

  return '<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="' + seoDescription + '"><meta name="theme-color" content="' + accent + '"><link rel="canonical" href="' + websiteEscape(canonicalUrl) + '"><meta property="og:type" content="website"><meta property="og:url" content="' + websiteEscape(canonicalUrl) + '"><meta property="og:site_name" content="' + brand + '"><meta property="og:title" content="' + seoTitle + '"><meta property="og:description" content="' + seoDescription + '"><meta property="og:image" content="' + websiteEscape(socialImageUrl) + '"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + seoTitle + '"><meta name="twitter:description" content="' + seoDescription + '"><title>' + seoTitle + '</title><style>*{box-sizing:border-box}body{margin:0;background:#f4f1eb;color:#171613;font-family:Inter,Arial,sans-serif}header{height:76px;padding:0 7vw;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #dedbd4}header strong{letter-spacing:.18em;font-size:13px}nav{display:flex;gap:26px;font-size:11px;letter-spacing:.12em}nav a{color:#68645d;text-decoration:none}main{max-width:1180px;margin:auto;padding:80px 7vw}.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:8vw;align-items:center;min-height:440px}.hero.layout-centered{grid-template-columns:1fr;text-align:center;gap:30px}.hero.layout-centered .hero-copy{max-width:760px;margin:auto}.hero.layout-centered .hero p{margin-left:auto;margin-right:auto}.hero.layout-centered>.visual{width:min(100%,900px);margin:auto}.hero.layout-image-first{grid-template-columns:.9fr 1.1fr}.hero.layout-image-first>.visual{grid-column:1;grid-row:1}.hero.layout-image-first>.hero-copy{grid-column:2;grid-row:1}.eyebrow,small{font-size:10px;letter-spacing:.28em;color:#777168}.hero h1{font-size:clamp(42px,6vw,76px);line-height:1.02;letter-spacing:-.055em;font-weight:500;max-width:680px;margin:24px 0}.hero p,.section p{color:#68645d;line-height:1.8;max-width:440px}.cta{display:inline-block;margin-top:24px;background:' + accent + ';color:white;padding:16px 25px;text-decoration:none;font-size:11px;letter-spacing:.12em}.visual{background:linear-gradient(145deg,rgba(20,18,15,.08),rgba(20,18,15,.28)),url(&quot;' + websiteEscape(heroImage || imageUrls[0]) + '&quot;) center/cover;min-height:390px;box-shadow:0 25px 70px rgba(0,0,0,.12)}.section{padding:60px 0;border-top:1px solid #dedbd4}.generated-section.style-editorial{padding:76px 5vw;background:#ebe6dc}.generated-section.style-highlight{padding:64px 5vw;background:#171613;color:#fff;border-radius:4px}.generated-section.style-highlight p,.generated-section.style-highlight small{color:#d1c9bb}.generated-section.style-minimal{max-width:760px;margin:0 auto}.section h2{font-size:28px;font-weight:500}.products{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}.product-image{aspect-ratio:4/3;background-position:center;background-size:cover;margin-bottom:18px}.product h3{font-size:15px;font-weight:500}.product p{font-size:12px;line-height:1.6;color:#777}.product strong{font-size:12px}.add-cart{display:block;width:100%;margin-top:14px;padding:12px 14px;border:0;background:'+accent+';color:#fff;font-size:10px;letter-spacing:.08em;cursor:pointer}.cart-panel{display:none;margin-top:30px;padding:24px;background:#fff;border:1px solid #dedbd4}.cart-panel.open{display:block}.cart-row{display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid #eee;font-size:12px}.cart-actions{display:flex;align-items:center;gap:10px;margin-top:18px;flex-wrap:wrap}.cart-actions button{padding:10px 14px;background:#dedbd4;color:#171613;border:0;font-size:10px;cursor:pointer}.order-form{display:grid;gap:12px;margin-top:24px;padding-top:20px;border-top:1px solid #dedbd4}.order-form h3{font-size:14px;font-weight:500}.order-form label{display:grid;gap:6px;font-size:11px;color:#68645d}.order-form input,.order-form textarea{width:100%;padding:12px;border:1px solid #dedbd4;background:#faf9f6;color:#171613;font:inherit;font-size:12px}.order-form textarea{min-height:72px;resize:vertical}.order-form>button{padding:14px 18px;border:0;background:'+accent+';color:#fff;border:0;text-decoration:none;font-size:10px;cursor:pointer}.buy-link{display:inline-block;margin-top:14px;padding:10px 14px;background:'+accent+';color:#fff;text-decoration:none;font-size:10px;letter-spacing:.08em}.order-form>button{color:#fff;cursor:pointer}footer{padding:32px 7vw;border-top:1px solid #dedbd4;color:#777;font-size:11px}@media(max-width:700px){.hero.layout-image-first{grid-template-columns:1fr}.hero.layout-image-first>.visual,.hero.layout-image-first>.hero-copy{grid-column:1;grid-row:auto}header{padding:0 22px}nav{gap:12px;font-size:9px}.hero{grid-template-columns:1fr;padding-top:35px;gap:35px}.products{grid-template-columns:1fr 1fr}main{padding:45px 22px}}@media(max-width:430px){.products{grid-template-columns:1fr}}'+animationCss+motionSafety+'</style></head><body><header><strong>' + brand.toUpperCase() + '</strong><nav>' + (products ? '<a href="#colecao">COLEÇÃO</a>' : '') + (draft.showAbout === false ? '' : '<a href="#sobre">SOBRE</a>') + (draft.showContact === false ? '' : '<a href="#contacto">CONTACTO</a>') + '</nav></header><main id="topo"><section class="hero layout-' + heroLayout + '"><div class="hero-copy"><div class="eyebrow">' + category.toUpperCase() + '</div><h1>' + headline + '</h1><p>' + description + '</p><a class="cta" href="' + ctaTarget + '">' + cta + '</a></div><div class="visual" role="img" aria-label="Imagem editorial da marca"' + (heroImage ? ' style="background-image:url(&quot;' + websiteEscape(heroImage) + '&quot;);background-position:' + heroImagePosition + '"' : '') + '></div></section>' + (products ? '<section class="section" id="colecao"><small>SELEÇÃO</small><h2>' + productSectionHeadline + '</h2><div class="products">' + products + '</div><div class="cart-panel" id="ember-cart" aria-live="polite"><h2>O teu carrinho</h2><p id="cart-empty">Ainda não adicionaste produtos.</p><div id="cart-items"></div><div class="cart-actions"><span id="cart-count">0 artigos</span><button type="button" id="cart-clear">Limpar carrinho</button></div><form id="cart-order" data-order-endpoint="/api/public/sites/' + websiteEscape(siteSlug) + '/orders" class="order-form"><h3>Dados para a encomenda</h3><label>Nome completo<input name="customerName" autocomplete="name" required maxlength="100" placeholder="O teu nome"></label><label>Email<input name="customerEmail" type="email" autocomplete="email" required maxlength="160" placeholder="nome@email.com"></label><label>Telefone (opcional)<input name="customerPhone" type="tel" autocomplete="tel" maxlength="40" placeholder="+351…"></label><label>Morada de entrega<textarea name="customerAddress" autocomplete="street-address" required maxlength="500" placeholder="Rua, código postal e localidade"></textarea></label><label>Observações (opcional)<textarea name="customerNote" maxlength="500" placeholder="Detalhes adicionais"></textarea></label><button type="submit">Enviar encomenda</button><p id="order-feedback" role="status">O pedido ficará registado na loja. O pagamento e a entrega são combinados diretamente com o negócio.</p></form></div></section>' : '') + generatedSections + (draft.valueHeadline || draft.closingHeadline ? '<section class="section" id="experiencia"><small>A EXPERIÊNCIA</small><h2>' + valueHeadline + '</h2><p>' + valueDescription + '</p><div style="margin-top:32px;padding:32px;background:' + accent + ';color:#fff"><h2 style="color:#fff">' + closingHeadline + '</h2><p style="color:rgba(255,255,255,.82)">' + closingDescription + '</p></div></section>' : '') + about + contact + '</main><footer>© ' + new Date().getFullYear() + ' ' + brand + ' · Todos os direitos reservados.</footer>' + (products ? '<script>(function(){const cart={};const panel=document.getElementById("ember-cart"),items=document.getElementById("cart-items"),empty=document.getElementById("cart-empty"),count=document.getElementById("cart-count"),order=document.getElementById("cart-order");function render(){items.textContent="";let total=0;Object.keys(cart).forEach(function(key){const card=document.querySelector("[data-product-index=\\\""+key+"\\\"]");if(!card)return;const row=document.createElement("div");row.className="cart-row";const label=document.createElement("span");label.textContent=card.querySelector("h3").textContent+" × "+cart[key];const remove=document.createElement("button");remove.type="button";remove.textContent="−";remove.setAttribute("aria-label","Remover uma unidade");remove.addEventListener("click",function(){cart[key]--;if(cart[key]<=0)delete cart[key];render();});const add=document.createElement("button");add.type="button";add.textContent="+";add.setAttribute("aria-label","Adicionar uma unidade");add.addEventListener("click",function(){const stockValue=card.getAttribute("data-stock");const stock=stockValue===null?null:Number(stockValue);if(cart[key]>=20||(stock!==null&&cart[key]>=stock)){const feedback=document.getElementById("order-feedback");feedback.textContent=stock!==null?"A quantidade máxima disponível é "+stock+" unidades.":"O limite é de 20 unidades por produto.";return;}cart[key]++;render();});row.append(label,remove,add);items.appendChild(row);total+=cart[key];});empty.hidden=total>0;count.textContent=total+(total===1?" artigo":" artigos");const lines=Object.keys(cart).map(function(key){const card=document.querySelector("[data-product-index=\\\""+key+"\\\"]");return card.querySelector("h3").textContent+" — quantidade: "+cart[key]+" — preço indicado: "+card.querySelector("strong").textContent;});order.dataset.items=lines.join("\\n");panel.classList.toggle("open",total>0);}document.querySelectorAll("[data-add-cart]").forEach(function(button){button.addEventListener("click",function(){const key=button.closest("[data-product-index]").getAttribute("data-product-index");const card=button.closest("[data-product-index]");const stockValue=card.getAttribute("data-stock");const stock=stockValue===null?null:Number(stockValue);if((cart[key]||0)>=20||(stock!==null&&(cart[key]||0)>=stock)){document.getElementById("order-feedback").textContent=stock!==null?"A quantidade máxima disponível é "+stock+" unidades.":"O limite é de 20 unidades por produto.";return;}cart[key]=(cart[key]||0)+1;render();panel.scrollIntoView({behavior:"smooth",block:"nearest"});});});order.addEventListener("submit",async function(event){event.preventDefault();if(!Object.keys(cart).length)return;const data=new FormData(order),button=order.querySelector("button[type=submit]"),feedback=document.getElementById("order-feedback");button.disabled=true;button.textContent="A enviar…";feedback.textContent="A registar a tua encomenda…";try{const response=await fetch(order.dataset.orderEndpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({customer:{name:data.get("customerName"),email:data.get("customerEmail"),phone:data.get("customerPhone"),address:data.get("customerAddress"),note:data.get("customerNote")},items:Object.keys(cart).map(function(key){return {productIndex:Number(key),quantity:cart[key]};})})});const result=await response.json().catch(function(){return {};});if(!response.ok)throw new Error(result.error||"Não foi possível registar a encomenda.");feedback.textContent="Encomenda registada com sucesso. Referência: "+result.reference+". A loja irá tratar do teu pedido.";order.reset();Object.keys(cart).forEach(function(key){delete cart[key];});render();}catch(error){feedback.textContent=error instanceof Error?error.message:"Não foi possível registar a encomenda. Tenta novamente.";}finally{button.disabled=false;button.textContent="Enviar encomenda";}});document.getElementById("cart-clear").addEventListener("click",function(){Object.keys(cart).forEach(function(key){delete cart[key];});render();});})();</script>' : '') + '<div id="ember-public-translate" style="display:none"></div><script>(function(){var supported=["en","es","fr","de","it","nl","pl","sv","da","no","fi","ro","el","tr","uk","ru","ar","hi","ja","ko","zh-CN","id","th","vi","cs","hu","he","hr","sk","bg"];var prefs=navigator.languages||[navigator.language||"pt"];var target="pt";for(var i=0;i<prefs.length;i++){var raw=String(prefs[i]||"").toLowerCase();var code=raw.indexOf("zh")===0?"zh-CN":raw.split("-")[0];if(code==="pt"){target="pt";break;}if(supported.indexOf(code)>=0){target=code;break;}}if(target==="pt")return;document.cookie="googtrans=/pt/"+target+";path=/;max-age=31536000;SameSite=Lax";window.emberPublicTranslateInit=function(){if(window.google&&window.google.translate){new window.google.translate.TranslateElement({pageLanguage:"pt",includedLanguages:supported.join(","),autoDisplay:false}, "ember-public-translate");}};var script=document.createElement("script");script.src="https://translate.google.com/translate_a/element.js?cb=emberPublicTranslateInit";script.async=true;document.head.appendChild(script);})();</script>' + supportWidget + '</body></html>';
}
app.post('/api/business/website/publish', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (!membership || !['owner', 'admin'].includes(membership.role)) return res.status(403).json({ error: 'Só o proprietário ou um administrador pode publicar o website.' });
  const resolvedProject = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolvedProject.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const projectId = resolvedProject.project?.id ?? null;
  const publishLimit = websitePublishLimiter.check('website-publish:' + req.user!.id);
  setRateLimitHeaders(res, publishLimit);
  if (!publishLimit.allowed) return res.status(429).json({ error: 'Atingiste o limite de publicações. Aguarda 15 minutos antes de tentar novamente.' });
  const draft = req.body?.draft;
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return res.status(400).json({ error: 'O rascunho do website é inválido.' });
  if ('supportEnabled' in draft && typeof draft.supportEnabled !== 'boolean') return res.status(400).json({ error: 'Campo inválido: supportEnabled' });
  const brand = typeof draft.brand === 'string' ? draft.brand.trim().slice(0, 50) : '';
  if (brand.length < 2) return res.status(400).json({ error: 'Indica o nome da marca antes de publicar.' });
  const serialized = JSON.stringify(draft);
  if (Buffer.byteLength(serialized, 'utf8') > 50_000) return res.status(413).json({ error: 'O website excede o limite permitido.' });
  for (const filename of collectPublishedUploadFilenames(draft)) {
    const upload = store.db.uploads.find((item) => item.filename === filename);
    const belongsToWorkspace = Boolean(upload && (workspace.ownerId === upload.uploaderId || store.db.businessWorkspaceMembers.some((member) => member.workspaceId === workspace.id && member.userId === upload.uploaderId)));
    if (!upload || !upload.mimeType.startsWith('image/') || !belongsToWorkspace) {
      return res.status(400).json({ error: 'Uma das imagens do website não está disponível neste negócio. Volta a carregar a imagem antes de publicar.' });
    }
  }
  const slugBase = brand.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 35) || 'negocio';
  const existing = getProjectWebsiteDraft(workspace.id, projectId);
  const suffix = (projectId || workspace.id).replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase();
  const slug = existing?.publishedSlug || (slugBase + '-' + suffix);
  const publishedAt = new Date().toISOString();
  const publishedDraft = JSON.parse(serialized) as Record<string, unknown>;
  const record = { workspaceId: workspace.id, ...(projectId ? { projectId } : {}), updatedBy: req.user!.id, updatedAt: publishedAt, draft: publishedDraft, publishedDraft, publishedSlug: slug, publishedHtml: renderPublishedBusinessWebsite(publishedDraft, slug, getPublicAppOrigin()), publishedAt, publishedBy: req.user!.id };
  if (existing) Object.assign(existing, record);
  else store.db.businessWebsiteDrafts.push(record);
  store.scheduleSave();
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: true, slug, url: '/site/' + slug, publishedAt });
});
app.get('/site/:slug/assets/:filename', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9-]{36}\.(?:png|jpg|webp|gif)$/i.test(filename)) return res.status(404).end();
  const published = store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === slug && item.publishedHtml);
  const publishedDraft = published?.publishedDraft;
  if (!published || !publishedDraft || !collectPublishedUploadFilenames(publishedDraft).has(filename)) return res.status(404).end();
  const upload = store.db.uploads.find((item) => item.filename === filename);
  const mime = EXT_TO_MIME[path.extname(filename).toLowerCase()];
  if (!upload || !mime?.startsWith('image/')) return res.status(404).end();
  const workspace = store.db.businessWorkspaces.find((item) => item.id === published.workspaceId);
  const uploaderBelongsToWorkspace = Boolean(workspace && (workspace.ownerId === upload.uploaderId || store.db.businessWorkspaceMembers.some((member) => member.workspaceId === workspace.id && member.userId === upload.uploaderId)));
  if (!uploaderBelongsToWorkspace) return res.status(404).end();
  const resolved = path.resolve(store.uploadsDir, filename);
  if (!resolved.startsWith(store.uploadsDir + path.sep)) return res.status(404).end();
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  if (fs.existsSync(resolved)) return fs.createReadStream(resolved).pipe(res);
  try {
    const stored = await store.loadUploadBlob(filename);
    if (!stored) return res.status(404).end();
    res.setHeader('Content-Length', String(stored.byteLength));
    return res.send(Buffer.from(stored));
  } catch (error) {
    console.error('[EMBER websites] Published image read failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(503).end();
  }
});

app.get('/site/:slug', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const published = store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === slug && item.publishedHtml);
  if (!published?.publishedHtml) return res.status(404).type('text').send('Este website ainda não foi publicado ou não existe.');
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  return res.type('html').send(published.publishedDraft ? renderPublishedBusinessWebsite(published.publishedDraft, slug) : published.publishedHtml);
});
app.post('/api/public/sites/:slug/support', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const rate = publicStoreSupportLimiter.check('public-store-support:' + clientIp(req) + ':' + slug);
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) return res.status(429).json({ error: 'Recebeste demasiadas mensagens. Aguarda um minuto e tenta novamente.' });

  const published = store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === slug && item.publishedHtml);
  const draft = published?.publishedDraft || published?.draft;
  if (!published || !draft || draft.supportEnabled === false) return res.status(404).json({ error: 'O assistente desta loja não está disponível.' });

  const rawMessages = req.body?.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length < 1 || rawMessages.length > 8) {
    return res.status(400).json({ error: 'A conversa deve incluir entre 1 e 8 mensagens recentes.' });
  }
  const messages = rawMessages.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const message = item as Record<string, unknown>;
    if ((message.role !== 'user' && message.role !== 'model') || typeof message.content !== 'string') return null;
    const content = message.content.trim();
    if (!content || content.length > 1000) return null;
    return { role: message.role, content };
  });
  if (messages.some((message) => message === null) || messages[messages.length - 1]?.role !== 'user') {
    return res.status(400).json({ error: 'Uma ou mais mensagens são inválidas.' });
  }

  const rawProducts = Array.isArray(draft.products) ? draft.products.slice(0, 8) : [];
  const products = rawProducts.filter((raw) => raw && typeof raw === 'object' && !Array.isArray(raw)).map((raw) => {
    const product = raw as Record<string, unknown>;
    return {
      name: typeof product.name === 'string' ? product.name.slice(0, 100) : '',
      description: typeof product.description === 'string' ? product.description.slice(0, 240) : '',
      price: typeof product.price === 'string' ? product.price.slice(0, 30) : '',
    };
  }).filter((product) => product.name);

  try {
    const reply = await replyAsStoreSupportAI({
      messages: messages as Array<{ role: 'user' | 'model'; content: string }>,
      store: {
        brand: typeof draft.brand === 'string' ? draft.brand.slice(0, 50) : 'A loja',
        category: typeof draft.category === 'string' ? draft.category.slice(0, 70) : '',
        headline: typeof draft.headline === 'string' ? draft.headline.slice(0, 100) : '',
        description: typeof draft.description === 'string' ? draft.description.slice(0, 350) : '',
        offer: typeof draft.offer === 'string' ? draft.offer.slice(0, 180) : '',
        contactEmail: typeof draft.email === 'string' ? draft.email.slice(0, 120) : '',
        products,
      },
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ reply, provider: 'gemini' });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const errorRecord = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown; message?: unknown; name?: unknown } : {};
    const safeMessage = String(errorRecord.message ?? code ?? 'Unknown Gemini error')
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
      .slice(0, 300);
    const providerStatus = Number(errorRecord.status ?? errorRecord.code ?? 0)
      || Number(safeMessage.match(/(?:\"code\"|status)[\\\"':= ]+(429|500|502|503|504)/i)?.[1] ?? 0);
    console.error('[EMBER store support] Gemini request failed', {
      name: String(errorRecord.name ?? 'Error').slice(0, 80),
      status: providerStatus,
      message: safeMessage,
    });
    if (code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: 'O assistente automático está temporariamente indisponível. Consulta os contactos da loja.' });
    if (code === 'AI_INVALID_RESPONSE') return res.status(502).json({ error: 'Não foi possível preparar uma resposta segura. Tenta novamente ou contacta a loja.' });
    return res.status(503).json({ error: 'O assistente está temporariamente indisponível. Consulta os contactos da loja.' });
  }
});

app.post('/api/public/sites/:slug/orders', (req, res) => {
  const rate = publicOrderLimiter.check('public-order:' + clientIp(req));
  setRateLimitHeaders(res, rate);
  if (!rate.allowed) return res.status(429).json({ error: 'Demasiados pedidos. Tenta novamente mais tarde.' });
  const slug = String(req.params.slug || '').toLowerCase();
  const published = store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === slug && item.publishedHtml);
  if (!published) return res.status(404).json({ error: 'A loja não está disponível.' });
  const customerRaw = req.body?.customer;
  const customer = {
    name: typeof customerRaw?.name === 'string' ? customerRaw.name.trim().slice(0, 100) : '',
    email: typeof customerRaw?.email === 'string' ? customerRaw.email.trim().toLowerCase().slice(0, 160) : '',
    phone: typeof customerRaw?.phone === 'string' ? customerRaw.phone.trim().slice(0, 40) : '',
    address: typeof customerRaw?.address === 'string' ? customerRaw.address.trim().slice(0, 500) : '',
    note: typeof customerRaw?.note === 'string' ? customerRaw.note.trim().slice(0, 500) : '',
  };
  if (customer.name.length < 2 || !validateEmail(customer.email) || customer.address.length < 5) return res.status(400).json({ error: 'Confirma o nome, email e morada de entrega.' });
  // Orders must always use the exact catalogue snapshot the customer saw, never an unpublished editor draft.
  const publishedDraft = published.publishedDraft && typeof published.publishedDraft === 'object'
    ? published.publishedDraft
    : published.draft;
  const rawProducts = Array.isArray(publishedDraft.products)
    ? publishedDraft.products.filter((raw) => raw && typeof raw === 'object' && String((raw as Record<string, unknown>).name || '').trim()).slice(0, 8) as Array<Record<string, unknown>>
    : [];
  const rawItems = req.body?.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 8) return res.status(400).json({ error: 'O carrinho está vazio ou é inválido.' });
  const items: Array<{ productName: string; quantity: number; priceLabel: string }> = [];
  const requested = new Map<number, number>();
  for (const raw of rawItems) {
    const productIndex = Number(raw?.productIndex);
    const quantity = Number(raw?.quantity);
    if (!Number.isInteger(productIndex) || productIndex < 0 || productIndex >= rawProducts.length || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || requested.has(productIndex)) return res.status(400).json({ error: 'Um dos artigos do carrinho é inválido.' });
    requested.set(productIndex, quantity);
    const product = rawProducts[productIndex];
    const stock = product.stock;
    if (stock !== undefined && (!Number.isInteger(stock) || Number(stock) < 0 || Number(stock) > 1000000)) {
      return res.status(409).json({ error: 'O stock deste produto precisa de ser atualizado pela loja antes de aceitar encomendas.' });
    }
    if (typeof stock === 'number' && quantity > stock) {
      return res.status(409).json({ error: 'Stock insuficiente para ' + String(product.name).slice(0, 100) + '. Disponível: ' + stock + '.' });
    }
    items.push({ productName: String(product.name).trim().slice(0, 100), quantity, priceLabel: String(product.price || '').trim().slice(0, 40) });
  }
  const updatedProducts = rawProducts.map((product, index) => {
    const quantity = requested.get(index) || 0;
    return quantity && typeof product.stock === 'number'
      ? { ...product, stock: product.stock - quantity }
      : product;
  });
  const nextPublishedDraft = { ...publishedDraft, products: updatedProducts };
  published.publishedDraft = nextPublishedDraft;
  published.publishedHtml = renderPublishedBusinessWebsite(nextPublishedDraft, slug);
  // Keep the editor's stock values in sync when the corresponding product still exists in the working draft.
  if (Array.isArray(published.draft.products)) {
    const stockByName = new Map(updatedProducts.map((product) => [String(product.name || ''), product.stock]));
    published.draft = {
      ...published.draft,
      products: published.draft.products.map((raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
        const product = raw as Record<string, unknown>;
        const name = String(product.name || '');
        return stockByName.has(name) && typeof stockByName.get(name) === 'number'
          ? { ...product, stock: stockByName.get(name) }
          : product;
      }),
    };
  }
  const now = new Date().toISOString();
  const order = { id: createId('ord'), workspaceId: published.workspaceId, siteSlug: slug, customer, items, status: 'pending' as const, createdAt: now, updatedAt: now };
  store.db.businessOrders.push(order);
  store.scheduleSave();
  return res.status(201).json({ ok: true, orderId: order.id, reference: order.id.slice(-8).toUpperCase() });
});

app.get('/api/business/orders', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const orders = store.db.businessOrders.filter((order) => order.workspaceId === workspace.id).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ orders });
});

app.patch('/api/business/orders/:orderId/status', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (!membership || !['owner', 'admin'].includes(membership.role)) return res.status(403).json({ error: 'Só o proprietário ou um administrador pode atualizar encomendas.' });
  const order = store.db.businessOrders.find((item) => item.id === req.params.orderId && item.workspaceId === workspace.id);
  if (!order) return res.status(404).json({ error: 'Encomenda não encontrada.' });
  const allowed = ['pending', 'confirmed', 'processing', 'shipped', 'completed', 'cancelled'];
  if (!allowed.includes(String(req.body?.status))) return res.status(400).json({ error: 'Estado de encomenda inválido.' });
  order.status = req.body.status;
  order.updatedAt = new Date().toISOString();
  store.scheduleSave();
  return res.json({ order: { id: order.id, status: order.status, updatedAt: order.updatedAt } });
});


app.get('/robots.txt', (_req, res) => {
  const origin = getPublicAppOrigin();
  res.type('text/plain').setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /uploads/\nSitemap: ${origin}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (_req, res) => {
  const origin = getPublicAppOrigin();
  const urls = store.db.businessWebsiteDrafts
    .filter((item) => item.publishedSlug && item.publishedHtml)
    .map((item) => origin + '/site/' + encodeURIComponent(item.publishedSlug!));
  const entries = [origin + '/', ...urls].map((url) => '<url><loc>' + url.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</loc></url>').join('');
  res.type('application/xml').setHeader('Cache-Control', 'public, max-age=300');
  return res.send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + '</urlset>');
});

// ========================
// EMBER BUSINESS WEBSITE DRAFTS
// ========================
app.get('/api/business/website/draft', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const resolvedProject = resolveBusinessProject(workspace.id, req.query.projectId);
  if (resolvedProject.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const saved = getProjectWebsiteDraft(workspace.id, resolvedProject.project?.id ?? null);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    projectId: resolvedProject.project?.id ?? null,
    draft: saved?.draft ?? null,
    updatedAt: saved?.updatedAt ?? null,
    publishedUrl: saved?.publishedSlug ? '/site/' + saved.publishedSlug : null,
    publishedAt: saved?.publishedAt ?? null,
    needsRepublish: Boolean(saved?.publishedHtml && saved.updatedAt && saved.publishedAt && saved.updatedAt > saved.publishedAt),
  });
});

app.put('/api/business/website/draft', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const resolvedProject = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolvedProject.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const projectId = resolvedProject.project?.id ?? null;
  const draft = req.body?.draft;
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return res.status(400).json({ error: 'O rascunho do website é inválido.' });
  }
  const textLimits: Record<string, number> = { brand: 50, category: 70, audience: 160, offer: 180, headline: 100, description: 350, cta: 35, email: 100, accent: 16, heroImageUrl: 500, seoTitle: 60, seoDescription: 160 };
  for (const [field, maxLength] of Object.entries(textLimits)) {
    if (field in draft && (typeof draft[field] !== 'string' || (draft[field] as string).length > maxLength)) return res.status(400).json({ error: 'Campo inválido: ' + field });
  }
  for (const field of ['showAbout', 'showContact', 'supportEnabled']) {
    if (field in draft && typeof draft[field] !== 'boolean') return res.status(400).json({ error: 'Campo inválido: ' + field });
  }
  if ('products' in draft) {
    const products = draft.products;
    const invalid = !Array.isArray(products) || products.length > 8 || products.some((product: unknown) => {
      if (!product || typeof product !== 'object' || Array.isArray(product)) return true;
      const item = product as Record<string, unknown>;
      return typeof item.name !== 'string' || item.name.length > 100 || typeof item.description !== 'string' || item.description.length > 240 || typeof item.price !== 'string' || item.price.length > 30 || (item.stock !== undefined && (!Number.isInteger(item.stock) || Number(item.stock) < 0 || Number(item.stock) > 1000000)) || (item.imageUrl !== undefined && (typeof item.imageUrl !== 'string' || item.imageUrl.length > 500)) || (item.productUrl !== undefined && (typeof item.productUrl !== 'string' || item.productUrl.length > 500));
    });
    if (invalid) return res.status(400).json({ error: 'A lista de produtos do rascunho é inválida.' });
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(draft);
  } catch {
    return res.status(400).json({ error: 'O rascunho do website não pode ser guardado.' });
  }
  if (Buffer.byteLength(serialized, 'utf8') > 64 * 1024) {
    return res.status(413).json({ error: 'O rascunho excede o limite de 64 KB.' });
  }
  const updatedAt = new Date().toISOString();
  const existing = getProjectWebsiteDraft(workspace.id, projectId);
  if (existing) {
    existing.draft = JSON.parse(serialized) as Record<string, unknown>;
    if (projectId) existing.projectId = projectId;
    existing.updatedBy = req.user!.id;
    existing.updatedAt = updatedAt;
  } else {
    store.db.businessWebsiteDrafts.push({
      workspaceId: workspace.id,
      ...(projectId ? { projectId } : {}),
      updatedBy: req.user!.id,
      updatedAt,
      draft: JSON.parse(serialized) as Record<string, unknown>,
    });
  }
  store.scheduleSave();
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: true, updatedAt });
});

app.patch('/api/business/website/products/:productIndex/stock', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    return res.status(403).json({ error: 'Só o proprietário ou um administrador pode atualizar o stock.' });
  }
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const record = getProjectWebsiteDraft(workspace.id, resolved.project?.id ?? null);
  if (!record) return res.status(404).json({ error: 'Ainda não existe um catálogo guardado neste projeto.' });
  const productIndex = Number(req.params.productIndex);
  const stockValue = req.body?.stock;
  if (!Number.isInteger(productIndex) || productIndex < 0 || productIndex > 7) {
    return res.status(400).json({ error: 'Índice de produto inválido.' });
  }
  if (stockValue !== null && (typeof stockValue !== 'number' || !Number.isInteger(stockValue) || stockValue < 0 || stockValue > 1000000)) {
    return res.status(400).json({ error: 'O stock tem de ser um número inteiro entre 0 e 1 000 000, ou vazio para desativar o controlo.' });
  }
  const previousDraft = record.draft;
  const draftProducts = Array.isArray(previousDraft.products) ? previousDraft.products : [];
  if (productIndex >= draftProducts.length) return res.status(404).json({ error: 'Produto não encontrado.' });
  const rawProduct = draftProducts[productIndex];
  if (!rawProduct || typeof rawProduct !== 'object' || Array.isArray(rawProduct)) return res.status(400).json({ error: 'O produto guardado é inválido.' });
  const product = { ...(rawProduct as Record<string, unknown>) };
  const productName = String(product.name || '').trim();
  if (!productName) return res.status(400).json({ error: 'O produto não tem um nome válido.' });
  if (stockValue === null) delete product.stock;
  else product.stock = stockValue;
  const updatedAt = new Date().toISOString();
  record.draft = {
    ...previousDraft,
    products: draftProducts.map((item, index) => index === productIndex ? product : item),
  };
  record.updatedBy = req.user!.id;
  record.updatedAt = updatedAt;

  let publishedStockUpdated = false;
  if (record.publishedSlug && record.publishedHtml) {
    const currentPublishedDraft = record.publishedDraft && typeof record.publishedDraft === 'object'
      ? record.publishedDraft
      : previousDraft;
    const publishedProducts = Array.isArray(currentPublishedDraft.products) ? currentPublishedDraft.products : [];
    const publishedIndex = publishedProducts[productIndex] && typeof publishedProducts[productIndex] === 'object'
      && String((publishedProducts[productIndex] as Record<string, unknown>).name || '').trim() === productName
      ? productIndex
      : publishedProducts.findIndex((item) => item && typeof item === 'object' && !Array.isArray(item)
        && String((item as Record<string, unknown>).name || '').trim() === productName);
    if (publishedIndex >= 0) {
      const publishedProduct = { ...(publishedProducts[publishedIndex] as Record<string, unknown>) };
      if (stockValue === null) delete publishedProduct.stock;
      else publishedProduct.stock = stockValue;
      const nextPublishedDraft = {
        ...currentPublishedDraft,
        products: publishedProducts.map((item, index) => index === publishedIndex ? publishedProduct : item),
      };
      record.publishedDraft = nextPublishedDraft;
      record.publishedHtml = renderPublishedBusinessWebsite(nextPublishedDraft, record.publishedSlug);
      record.publishedAt = updatedAt;
      publishedStockUpdated = true;
    }
  }
  store.scheduleSave();
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ product: { name: productName, stock: stockValue }, updatedAt, publishedStockUpdated });
});

// ========================
// EMBER BUSINESS AUTOMATIONS
// ========================
app.get('/api/business/automations', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const resolved = resolveBusinessProject(workspace.id, req.query.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  let automation = getProjectAutomation(workspace.id, resolved.project?.id ?? null);
  if (!automation) {
    automation = { workspaceId: workspace.id, ...(resolved.project ? { projectId: resolved.project.id } : {}), weeklySummaryEnabled: false, updatedAt: new Date().toISOString(), lastRun: null };
  }
  res.json({ automation });
});

app.patch('/api/business/actions/:actionId/decision', requireAuth, (req: AuthedRequest, res) => {
  const { workspace } = getBusinessWorkspaceForUser(req.user!);
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const actionId = String(req.params.actionId || '').trim();
  const status = req.body?.status;
  if (!/^[a-z0-9-]{1,80}$/i.test(actionId)) return res.status(400).json({ error: 'Identificador de ação inválido.' });
  if (status !== 'approved' && status !== 'dismissed') return res.status(400).json({ error: 'Decisão inválida.' });
  const dataset = getProjectSales(workspace.id, resolved.project?.id ?? null);
  const currencies = [...new Set((dataset?.rows || []).map((row) => String(row.currency || 'EUR').toUpperCase()))];
  const validActionIds = currencies.length > 1 ? ['separate-currencies'] : generateWeeklyActions(dataset?.rows || []).map((action) => action.id);
  if (!validActionIds.includes(actionId)) return res.status(404).json({ error: 'Esta recomendação já não está disponível. Atualiza a análise do negócio.' });
  let automation = getProjectAutomation(workspace.id, resolved.project?.id ?? null);
  if (!automation) {
    automation = { workspaceId: workspace.id, ...(resolved.project ? { projectId: resolved.project.id } : {}), weeklySummaryEnabled: false, updatedAt: new Date().toISOString(), lastRun: null, actionDecisions: {} };
    store.db.businessAutomations.push(automation);
  }
  const decision = { status, decidedBy: req.user!.id, decidedAt: new Date().toISOString() };
  automation.actionDecisions = { ...(automation.actionDecisions || {}), [actionId]: decision };
  automation.updatedAt = decision.decidedAt;
  store.scheduleSave();
  return res.json({ decision });
});

app.patch('/api/business/automations', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to change workspace automations.' });
    return;
  }
  if (typeof req.body?.weeklySummaryEnabled !== 'boolean') {
    res.status(400).json({ error: 'weeklySummaryEnabled must be a boolean.' });
    return;
  }
  let automation = getProjectAutomation(workspace.id, resolved.project?.id ?? null);
  if (!automation) {
    automation = { workspaceId: workspace.id, ...(resolved.project ? { projectId: resolved.project.id } : {}), weeklySummaryEnabled: false, updatedAt: new Date().toISOString(), lastRun: null };
    store.db.businessAutomations.push(automation);
  }
  automation.weeklySummaryEnabled = req.body.weeklySummaryEnabled;
  automation.updatedAt = new Date().toISOString();
  store.scheduleSave();
  res.json({ automation });
});

app.post('/api/business/automations/run', requireAuth, (req: AuthedRequest, res) => {
  const { workspace, membership } = getBusinessWorkspaceForUser(req.user!);
  const resolved = resolveBusinessProject(workspace.id, req.body?.projectId);
  if (resolved.invalid) return res.status(404).json({ error: 'Projeto não encontrado.' });
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to run workspace automations.' });
    return;
  }
  const automation = getProjectAutomation(workspace.id, resolved.project?.id ?? null);
  if (!automation?.weeklySummaryEnabled) {
    res.status(409).json({ error: 'Enable the weekly business summary before running it.' });
    return;
  }
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 6);
  const periodStart = start.toISOString().slice(0, 10);
  const periodEnd = end.toISOString().slice(0, 10);
  const dataset = getProjectSales(workspace.id, resolved.project?.id ?? null);
  const rows = (dataset?.rows || []).filter((row) => { const day = row.date.slice(0, 10); return day >= periodStart && day <= periodEnd; });
  const orderIds = new Set(rows.map((row) => row.orderId));
  const currencies = [...new Set(rows.map((row) => String(row.currency || 'EUR').toUpperCase()))];
  const hasMixedCurrencies = currencies.length > 1;
  const revenue = hasMixedCurrencies ? 0 : rows.reduce((sum, row) => sum + row.total, 0);
  const byProduct = new Map<string, number>();
  if (!hasMixedCurrencies) {
    for (const row of rows) {
      const name = row.product?.trim() || 'Sem produto identificado';
      byProduct.set(name, (byProduct.get(name) || 0) + row.total);
    }
  }
  const top = [...byProduct.entries()].sort((a, b) => b[1] - a[1])[0];
  const currency = hasMixedCurrencies ? 'MIXED' : currencies[0] || dataset?.rows[0]?.currency || 'EUR';
  const ranAt = new Date().toISOString();
  const report = {
    ranAt, periodStart, periodEnd, currency, revenue, orders: orderIds.size,
    averageOrderValue: orderIds.size && !hasMixedCurrencies ? revenue / orderIds.size : 0,
    topProduct: top?.[0] || null, topProductRevenue: top?.[1] || 0,
    actions: hasMixedCurrencies ? [{
      id: 'separate-currencies',
      title: 'Separa as vendas por moeda',
      evidence: 'O período contém vendas em várias moedas.',
      recommendation: 'Separa os dados por moeda e volta a executar o resumo para obter métricas financeiras fiáveis.',
      confidence: 'high' as const,
    }] : generateWeeklyActions(rows).map((action) => ({
      id: action.id, title: action.title, evidence: action.evidence,
      recommendation: action.recommendation, confidence: action.confidence,
    })),
  };
  if (!automation) {
    res.status(409).json({ error: 'Automation settings not found.' });
    return;
  }
  automation.lastRun = report;
  automation.updatedAt = ranAt;
  store.scheduleSave();
  res.json({ report, source: dataset ? 'workspace-sales' : 'no-sales-data' });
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
app.post('/api/upload', requireAuth, uploadWriteIpLimit, uploadWriteUserLimit, async (req: AuthedRequest, res) => {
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
  const validBase64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  if (!stripped || stripped.length % 4 !== 0 || !validBase64.test(stripped)) {
    res.status(400).json({ error: 'Invalid file encoding.' });
    return;
  }
  const buffer = Buffer.from(stripped, 'base64');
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
  try {
    await store.persistUploadBlob(filename, buffer);
  } catch (error) {
    store.forgetUpload(filename);
    fs.rmSync(resolved, { force: true });
    console.error('[EMBER uploads] PostgreSQL blob persistence failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(503).json({ error: 'File storage is temporarily unavailable. Please retry.' });
    return;
  }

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

app.get('/api/uploads/:filename', requireAuth, uploadReadLimit, async (req: AuthedRequest, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const resolved = path.resolve(store.uploadsDir, filename);
  if (!resolved.startsWith(store.uploadsDir + path.sep)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const existsLocally = fs.existsSync(resolved);
  const hasMetadata = store.db.uploads.some((upload) => upload.filename === filename);
  if (!existsLocally && !hasMetadata) {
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
  if (fs.existsSync(resolved)) {
    fs.createReadStream(resolved).pipe(res);
    return;
  }
  try {
    const stored = await store.loadUploadBlob(filename);
    if (!stored) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.setHeader('Content-Length', String(stored.byteLength));
    res.send(Buffer.from(stored));
  } catch (error) {
    console.error('[EMBER uploads] PostgreSQL blob read failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(503).json({ error: 'File storage is temporarily unavailable.' });
  }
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

// Keep unexpected server errors out of client responses and avoid exposing stack traces,
// filesystem paths, database details, or provider responses.
app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error('[EMBER HTTP] Unhandled request error', {
    method: req.method,
    path: req.path,
    message: message.slice(0, 300),
  });
  res.status(500).json({ error: 'Internal server error. Please try again later.' });
});

// ========================
// HTTP + WEBSOCKET + WEBRTC SIGNALING
// ========================
const httpServer = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });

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

let socketIdSeq = 0;

const heartbeatTimer = setInterval(() => {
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
heartbeatTimer.unref?.();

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
      clearInterval(heartbeatTimer);
      clearInterval(automationSchedulerTimer);
      clearInterval(integrationAutoSyncTimer);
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
      try {
        await store.waitForExternalPersistence();
      } catch (error) {
        lastFlushOk = false;
        console.error('[EMBER server] PostgreSQL flush failed during shutdown:', error instanceof Error ? error.message : 'Unknown error');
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
  const databaseUrl = process.env.DATABASE_URL?.trim();
  let pool: Pool | null = null;
  let store: EmberStore;
  if (databaseUrl) {
    pool = new Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 });
    await pool.query('SELECT 1');
    const dataDir = path.resolve(process.env.EMBER_DATA_DIR || path.resolve(process.cwd(), 'data'));
    const snapshotFile = path.resolve(dataDir, 'ember-store.json');
    const revision = await restoreSnapshot(pool as unknown as Queryable, snapshotFile);
    const syncSnapshot = createSnapshotSync(pool as unknown as Queryable, snapshotFile, revision);
    store = new EmberStore(undefined, {
      onFlush: syncSnapshot,
      saveUploadBlob: (filename, content) => saveUpload(pool as unknown as Queryable, filename, content),
      loadUploadBlob: (filename) => loadUpload(pool as unknown as Queryable, filename),
    });
    const initialFlush = store.flushSync();
    if (!initialFlush.ok) throw initialFlush.error ?? new Error('Could not initialize the local persistence snapshot.');
    await store.waitForExternalPersistence();
    console.log('[EMBER persistence] PostgreSQL connected; snapshot revision', revision);
  } else {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_URL is required in production. Refusing to start with ephemeral JSON-only persistence.');
    }
    console.warn('[EMBER persistence] DATABASE_URL is not set; using local JSON storage for development.');
    store = new EmberStore();
  }
  const { app, httpServer, store: activeStore, close, wasLastFlushOk } = createEmberServer({ store });
  store = activeStore;
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, {
      index: false,
      etag: true,
      lastModified: true,
      setHeaders(res, filePath) {
        const fileName = path.basename(filePath);
        // The HTML shell and service worker must be revalidated after every deploy.
        if (fileName === 'index.html' || fileName === 'sw.js' || fileName.startsWith('workbox-')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
          return;
        }

        // Vite's fingerprinted bundles are immutable and safe to cache for a year.
        if (/[.-][a-f0-9]{8,}\\.(?:js|css|woff2?|png|svg|webp)$/i.test(fileName)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }

        // Other public assets can be cached briefly without risking stale app HTML.
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      },
    }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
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
      .then(async () => {
        clearTimeout(forcedExit);
        let exitCode = wasLastFlushOk() ? 0 : 1;
        if (store.hasPendingChanges()) {
          const finalFlush = store.flushSync();
          if (!finalFlush.ok) exitCode = 1;
        }
        try {
          await store.waitForExternalPersistence();
        } catch {
          exitCode = 1;
        }
        if (pool) await pool.end();
        console.log(`[EMBER server] Graceful shutdown complete (exit ${exitCode}).`);
        process.exit(exitCode);
      })
      .catch(async (err) => {
        clearTimeout(forcedExit);
        console.error('[EMBER server] Error during graceful shutdown:', err instanceof Error ? err.message : 'Unknown error');
        if (store.hasPendingChanges()) store.flushSync();
        await store.waitForExternalPersistence().catch(() => undefined);
        if (pool) await pool.end().catch(() => undefined);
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
