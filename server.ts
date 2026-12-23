import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  EmberStore,
  UPLOADS_DIR,
  createId,
  createInviteCode,
  defaultUserSettings,
  ensureDirectories,
  hashPassword,
  isValidSafeUrl,
  normalizeChannelName,
  normalizeUsername,
  sha256,
  verifyPassword,
  type StoredUser,
} from './server/store.ts';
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
import { canViewChannel } from './src/lib/permissions.ts';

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

ensureDirectories();
const store = new EmberStore();
const socketsByUser = new Map<string, Set<WebSocket>>();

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
  if (scopeType === 'channel') {
    const ch = store.db.channels.find((c) => c.id === scopeId);
    if (!ch) return false;
    const ctx = store.getServerPermissions(ch.serverId, userId);
    if (!ctx || !ctx.member) return false;
    return canViewChannel(userId, ctx.server, ch, ctx.roles, ctx.member);
  }
  const conv = store.db.conversations.find((c) => c.id === scopeId);
  return Boolean(conv && conv.participantIds.includes(userId));
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));

app.use('/api', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ========================
// AUTH ROUTES
// ========================
app.post('/api/auth/register', (req, res) => {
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

app.post('/api/auth/login', (req, res) => {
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
  if (req.user) {
    const left = store.leaveAllVoiceRooms(req.user.id);
    for (const cid of left) broadcastVoiceChannel(cid);
  }
  if (req.sessionToken) store.revokeSession(req.sessionToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!validateEmail(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const user = store.getUserByEmail(email);
  if (!user) {
    res.json({ ok: true, message: 'If an account matches that email, a recovery code has been prepared.' });
    return;
  }
  const code = String(crypto.randomInt(100000, 999999));
  store.db.resetTokens = store.db.resetTokens.filter((t) => t.email !== email);
  store.db.resetTokens.push({
    email,
    codeHash: sha256(code),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    used: false,
  });
  store.scheduleSave();
  res.json({ ok: true, message: 'Recovery code generated (valid for 15 minutes).', recoveryCode: code });
});

app.post('/api/auth/reset-password', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!validateEmail(email) || code.length !== 6) {
    res.status(400).json({ error: 'Enter your email and 6-digit recovery code.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }
  const record = store.db.resetTokens.find(
    (t) => t.email === email && !t.used && new Date(t.expiresAt).getTime() > Date.now() && t.codeHash === sha256(code)
  );
  if (!record) {
    res.status(400).json({ error: 'Invalid or expired recovery code.' });
    return;
  }
  const user = store.getUserByEmail(email);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  record.used = true;
  store.revokeAllUserSessions(user.id);
  const token = store.createSession(user.id);
  store.scheduleSave();
  setSessionCookie(res, token);
  res.json({ ok: true, token, user: store.toAuthUser(user) });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ token: req.sessionToken, user: store.toAuthUser(req.user!) });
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
  const maxSize = Math.min(Math.max(Number(req.body?.maxSize || 5), 2), 20);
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
app.post('/api/upload', requireAuth, (req: AuthedRequest, res) => {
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
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid file path.' });
    return;
  }
  fs.writeFileSync(resolved, buffer);
  const safeName = path.basename(nameRaw).replace(/[^\w.\- ()]/g, '_').slice(0, 80) || `attachment${allowed.ext}`;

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

app.get('/api/uploads/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const ext = path.extname(filename).toLowerCase();
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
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

app.post('/api/users/me/change-password', requireAuth, (req: AuthedRequest, res) => {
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
  store.scheduleSave();
  res.json({ ok: true });
});

app.get('/api/users/search', requireAuth, (req: AuthedRequest, res) => {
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

app.post('/api/reports', requireAuth, (req: AuthedRequest, res) => {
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
app.post('/api/servers', requireAuth, (req: AuthedRequest, res) => {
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

app.post('/api/servers/:serverId/join', requireAuth, (req: AuthedRequest, res) => {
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
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.member) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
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
    const validRoleIds = new Set(ctx.roles.filter((r) => !r.isDefault).map((r) => r.id));
    targetMember.roleIds = req.body.roleIds.filter((id: unknown) => typeof id === 'string' && validRoleIds.has(id));
  }
  if (req.body?.nickname === null || typeof req.body?.nickname === 'string') {
    if (targetId !== req.user!.id && !ctx.perms.manageServer) {
      res.status(403).json({ error: 'Cannot edit another member nickname.' });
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
  const ctx = store.getServerPermissions(serverId, req.user!.id);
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
  const maxPos = ctx.roles.reduce((m, r) => Math.max(m, r.position), 0);
  const role: Role = {
    id: createId('role'),
    serverId,
    name,
    color,
    position: maxPos + 1,
    isDefault: false,
    permissions: sanitizeRolePermissions(req.body?.permissions || {}),
  };
  store.db.roles.push(role);
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.status(201).json({ role });
});

app.patch('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageRoles) {
    res.status(403).json({ error: 'You need Manage Roles permission.' });
    return;
  }
  const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
  if (!role) {
    res.status(404).json({ error: 'Role not found.' });
    return;
  }
  if (typeof req.body?.name === 'string' && !role.isDefault) role.name = req.body.name.trim().slice(0, 32) || role.name;
  if (typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) role.color = req.body.color;
  if (req.body?.permissions && typeof req.body.permissions === 'object') {
    role.permissions = sanitizeRolePermissions(req.body.permissions);
  }
  store.scheduleSave();
  broadcastServerSnapshot(serverId);
  res.json({ role });
});

app.delete('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const ctx = store.getServerPermissions(serverId, req.user!.id);
  if (!ctx || !ctx.perms.manageRoles) {
    res.status(403).json({ error: 'You need Manage Roles permission.' });
    return;
  }
  const role = store.db.roles.find((r) => r.id === roleId && r.serverId === serverId);
  if (!role || role.isDefault) {
    res.status(400).json({ error: 'Default role cannot be deleted.' });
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

app.post('/api/servers/:serverId/invites', requireAuth, (req: AuthedRequest, res) => {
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

app.post('/api/invites/:code/join', requireAuth, (req: AuthedRequest, res) => {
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
  if (!ctx || !ctx.member) {
    res.status(403).json({ error: 'Not a member of this server.' });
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
    channel.categoryId = req.body.categoryId || null;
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
app.get('/api/messages/:scopeType/:scopeId', requireAuth, (req: AuthedRequest, res) => {
  const scopeType = req.params.scopeType === 'dm' ? 'dm' : 'channel';
  const scopeId = String(req.params.scopeId);
  if (!canReadScope(req.user!.id, scopeType, scopeId)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const pinnedOnly = req.query.pinned === 'true';
  const limitNum = Math.min(Math.max(Number(req.query.limit || 80), 1), 200);

  let list = store.db.messages.filter((m) => m.scopeType === scopeType && m.scopeId === scopeId && !m.deleted);
  if (pinnedOnly) list = list.filter((m) => m.pinned);
  if (q) list = list.filter((m) => m.content.toLowerCase().includes(q));
  res.json({ messages: list.slice(-limitNum).map((m) => store.enrichMessage(m, req.user!.id)) });
});

app.post('/api/messages/:scopeType/:scopeId', requireAuth, (req: AuthedRequest, res) => {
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
  res.json({ scopeId, readAt: store.markScopeRead(req.user!.id, scopeId) });
});

// ========================
// FRIENDS & DIRECT MESSAGES
// ========================
app.post('/api/friends/request', requireAuth, (req: AuthedRequest, res) => {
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

app.post('/api/conversations', requireAuth, (req: AuthedRequest, res) => {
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
const wss = new WebSocketServer({ noServer: true });

httpServer.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  let boundUserId: string | null = null;
  let authTimer: ReturnType<typeof setTimeout> | null = null;

  const bindUser = (user: StoredUser) => {
    if (boundUserId) return;
    boundUserId = user.id;
    if (authTimer) {
      clearTimeout(authTimer);
      authTimer = null;
    }
    let set = socketsByUser.get(user.id);
    if (!set) {
      set = new Set();
      socketsByUser.set(user.id, set);
    }
    set.add(ws);
    const becameOnline = store.markSocketConnected(user.id);
    sendWs(ws, 'ready', { userId: user.id });
    if (becameOnline) broadcastPresence(user);
  };

  const { token } = extractToken(req);
  if (token) {
    const user = store.resolveSession(token);
    if (user) bindUser(user);
  }
  if (!boundUserId) {
    authTimer = setTimeout(() => {
      if (!boundUserId) ws.close(4001, 'Unauthorized');
    }, 5000);
  }

  ws.on('message', (raw) => {
    try {
      const data = JSON.parse(String(raw)) as { event?: string; payload?: Record<string, unknown> };
      if (data.event === 'auth' && !boundUserId) {
        const user = store.resolveSession(typeof data.payload?.token === 'string' ? data.payload.token : '');
        if (!user) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        bindUser(user);
        return;
      }
      if (!boundUserId) return;
      const user = store.getUserById(boundUserId);
      if (!user) return;

      if (data.event === 'typing') {
        const scopeType = data.payload?.scopeType === 'dm' ? 'dm' : 'channel';
        const scopeId = typeof data.payload?.scopeId === 'string' ? data.payload.scopeId : '';
        const active = Boolean(data.payload?.active);
        if (!scopeId || !canReadScope(user.id, scopeType, scopeId)) return;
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
        const left = store.leaveAllVoiceRooms(user.id);
        for (const cid of left) broadcastVoiceChannel(cid);
      }

      if (data.event === 'voice:state') {
        const channelId = typeof data.payload?.channelId === 'string' ? data.payload.channelId : '';
        if (!channelId) return;
        const updated = store.updateVoiceParticipant(user.id, channelId, {
          muted: typeof data.payload?.muted === 'boolean' ? data.payload.muted : undefined,
          deafened: typeof data.payload?.deafened === 'boolean' ? data.payload.deafened : undefined,
          sharingScreen: typeof data.payload?.sharingScreen === 'boolean' ? data.payload.sharingScreen : undefined,
          speaking: typeof data.payload?.speaking === 'boolean' ? data.payload.speaking : undefined,
        });
        if (updated) broadcastVoiceChannel(channelId);
      }

      if (data.event === 'voice:signal') {
        const channelId = typeof data.payload?.channelId === 'string' ? data.payload.channelId : '';
        const targetUserId = typeof data.payload?.targetUserId === 'string' ? data.payload.targetUserId : '';
        const signal = data.payload?.signal;
        if (!channelId || !targetUserId || !signal) return;
        const room = store.voiceRooms.get(channelId);
        if (!room || !room.has(user.id) || !room.has(targetUserId)) return;
        broadcastToUsers([targetUserId], 'voice:signal', {
          channelId,
          fromUserId: user.id,
          signal,
        });
      }

      if (data.event === 'ping') {
        sendWs(ws, 'pong', { t: Date.now() });
      }
    } catch {
      // ignore malformed frame
    }
  });

  ws.on('close', () => {
    if (authTimer) clearTimeout(authTimer);
    if (!boundUserId) return;
    const set = socketsByUser.get(boundUserId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) socketsByUser.delete(boundUserId);
    }
    const wentOffline = store.markSocketDisconnected(boundUserId);
    if (wentOffline) {
      const left = store.leaveAllVoiceRooms(boundUserId);
      for (const cid of left) broadcastVoiceChannel(cid);
      const user = store.getUserById(boundUserId);
      if (user) broadcastPresence(user);
    }
  });
});

async function start(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`EMBER server listening on http://localhost:${PORT}`);
  });
}

process.on('SIGINT', () => {
  store.flushSync();
  process.exit(0);
});
process.on('SIGTERM', () => {
  store.flushSync();
  process.exit(0);
});

start().catch((err) => {
  console.error('Failed to start EMBER server:', err);
  process.exit(1);
});
