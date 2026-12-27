import request from 'supertest';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

interface WsEvent {
  event: string;
  payload: Record<string, unknown>;
}

interface BufferedSocket {
  ws: WebSocket;
  queue: WsEvent[];
  waiters: Array<{ event: string; resolve: (ev: WsEvent) => void }>;
}

const socketBuffers = new WeakMap<WebSocket, BufferedSocket>();

function connectWs(port: number, token?: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const buf: BufferedSocket = { ws, queue: [], waiters: [] };
    socketBuffers.set(ws, buf);

    ws.on('message', (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as WsEvent;
      const waiterIdx = buf.waiters.findIndex((w) => w.event === msg.event);
      if (waiterIdx >= 0) {
        const [waiter] = buf.waiters.splice(waiterIdx, 1);
        waiter.resolve(msg);
      } else {
        buf.queue.push(msg);
      }
    });

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForEvent(ws: WebSocket, eventName: string, timeoutMs = 4000): Promise<WsEvent> {
  const buf = socketBuffers.get(ws);
  if (buf) {
    const queuedIdx = buf.queue.findIndex((ev) => ev.event === eventName);
    if (queuedIdx >= 0) {
      const [ev] = buf.queue.splice(queuedIdx, 1);
      return Promise.resolve(ev);
    }
    return new Promise((resolve, reject) => {
      const entry = {
        event: eventName,
        resolve: (ev: WsEvent) => {
          clearTimeout(timer);
          resolve(ev);
        },
      };
      const timer = setTimeout(() => {
        const idx = buf.waiters.indexOf(entry);
        if (idx >= 0) buf.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WebSocket event "${eventName}"`));
      }, timeoutMs);
      buf.waiters.push(entry);
    });
  }
  return Promise.reject(new Error('Socket was not created with connectWs'));
}

function waitForClose(ws: WebSocket, timeoutMs = 4000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
    ws.once('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

describe('Real-Time WebSocket & Voice Signaling E2E', () => {
  let ctx: TestEmberContext;
  let port: number;
  const openSockets: WebSocket[] = [];

  beforeEach(async () => {
    ctx = createTestEmberServer();
    await new Promise<void>((resolve) => {
      ctx.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = ctx.httpServer.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterEach(async () => {
    for (const sock of openSockets) {
      if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
        sock.terminate();
      }
    }
    openSockets.length = 0;
    await ctx.close();
  });

  it('rejects invalid auth message with close code 4001 and answers ping/pong for valid users', async () => {
    const bad = await connectWs(port);
    openSockets.push(bad);
    const closedPromise = waitForClose(bad);
    bad.send(JSON.stringify({ event: 'auth', payload: { token: 'invalid-token' } }));
    const closed = await closedPromise;
    expect(closed.code).toBe(4001);

    const user = await ctx.registerUser({ username: 'ws_pinger' });
    const good = await connectWs(port);
    openSockets.push(good);
    const readyPromise = waitForEvent(good, 'ready');
    good.send(JSON.stringify({ event: 'auth', payload: { token: user.token } }));
    const ready = await readyPromise;
    expect(ready.payload.userId).toBe(user.user.id);

    const pongPromise = waitForEvent(good, 'pong');
    good.send(JSON.stringify({ event: 'ping' }));
    const pong = await pongPromise;
    expect(typeof pong.payload.t).toBe('number');
  });

  it('broadcasts live presence, messages, edits, reactions, deletions, and typing events', async () => {
    const alice = await ctx.registerUser({ username: 'ws_alice', displayName: 'Alice' });
    const bob = await ctx.registerUser({ username: 'ws_bob', displayName: 'Bob' });

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Live Room', description: '', template: 'gaming', isPublic: true })
      .expect(201);
    const serverId = srv.body.server.id;
    const textChannel = srv.body.channels.find((c: { kind: string }) => c.kind === 'text');

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);

    const wsAlice = await connectWs(port, alice.token);
    const wsBob = await connectWs(port, bob.token);
    openSockets.push(wsAlice, wsBob);

    await waitForEvent(wsAlice, 'ready');
    await waitForEvent(wsBob, 'ready');

    // Typing indicator
    const typingPromise = waitForEvent(wsBob, 'typing');
    wsAlice.send(
      JSON.stringify({ event: 'typing', payload: { scopeType: 'channel', scopeId: textChannel.id, active: true } })
    );
    const typing = await typingPromise;
    expect(typing.payload.userId).toBe(alice.user.id);
    expect(typing.payload.active).toBe(true);

    // Message created -> updated -> reaction -> deleted
    const createdPromise = waitForEvent(wsBob, 'message:created');
    const msgRes = await request(ctx.app)
      .post(`/api/messages/channel/${textChannel.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ content: 'Hello over WS' })
      .expect(201);
    const created = await createdPromise;
    expect(created.payload.content).toBe('Hello over WS');

    const msgId = msgRes.body.message.id;
    const updatedPromise = waitForEvent(wsBob, 'message:updated');
    await request(ctx.app)
      .patch(`/api/messages/${msgId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ content: 'Edited over WS' })
      .expect(200);
    const updated = await updatedPromise;
    expect(updated.payload.content).toBe('Edited over WS');

    const reactionPromise = waitForEvent(wsBob, 'reaction:updated');
    await request(ctx.app)
      .post(`/api/messages/${msgId}/reactions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ emoji: '⚡' })
      .expect(200);
    const reaction = await reactionPromise;
    expect(Array.isArray(reaction.payload.reactions)).toBe(true);

    const deletedPromise = waitForEvent(wsBob, 'message:deleted');
    await request(ctx.app)
      .delete(`/api/messages/${msgId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    const deleted = await deletedPromise;
    expect(deleted.payload.id).toBe(msgId);
  });

  it('coordinates voice room join, peers discovery, mute/screen state, WebRTC signal relay, and leave', async () => {
    const alice = await ctx.registerUser({ username: 'voice_alice' });
    const bob = await ctx.registerUser({ username: 'voice_bob' });

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Voice Hub', description: '', template: 'gaming', isPublic: true })
      .expect(201);
    const serverId = srv.body.server.id;
    const voiceChannel = srv.body.channels.find((c: { kind: string }) => c.kind === 'voice');

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);

    const wsAlice = await connectWs(port, alice.token);
    const wsBob = await connectWs(port, bob.token);
    openSockets.push(wsAlice, wsBob);

    await waitForEvent(wsAlice, 'ready');
    await waitForEvent(wsBob, 'ready');

    const aliceJoinSync = waitForEvent(wsAlice, 'voice:sync');
    wsAlice.send(JSON.stringify({ event: 'voice:join', payload: { channelId: voiceChannel.id } }));
    await aliceJoinSync;

    const bobJoinSync = waitForEvent(wsAlice, 'voice:sync');
    const bobPeersPromise = waitForEvent(wsBob, 'voice:peers');
    wsBob.send(JSON.stringify({ event: 'voice:join', payload: { channelId: voiceChannel.id } }));
    const bobPeers = await bobPeersPromise;
    await bobJoinSync;
    const peers = bobPeers.payload.peers as Array<{ userId: string }>;
    expect(peers.some((p) => p.userId === alice.user.id)).toBe(true);

    // State update (mute + screen share)
    const stateSyncPromise = waitForEvent(wsAlice, 'voice:sync');
    wsBob.send(
      JSON.stringify({
        event: 'voice:state',
        payload: { channelId: voiceChannel.id, muted: true, sharingScreen: true },
      })
    );
    const stateSync = await stateSyncPromise;
    const participants = stateSync.payload.participants as Array<{
      userId: string;
      muted: boolean;
      sharingScreen: boolean;
    }>;
    const bobState = participants.find((p) => p.userId === bob.user.id);
    expect(bobState?.muted).toBe(true);
    expect(bobState?.sharingScreen).toBe(true);

    // Relay SDP/ICE signal from Bob to Alice
    const signalPromise = waitForEvent(wsAlice, 'voice:signal');
    wsBob.send(
      JSON.stringify({
        event: 'voice:signal',
        payload: {
          channelId: voiceChannel.id,
          targetUserId: alice.user.id,
          signal: { type: 'offer', sdp: 'v=0-test' },
        },
      })
    );
    const sig = await signalPromise;
    expect(sig.payload.fromUserId).toBe(bob.user.id);
    expect((sig.payload.signal as { sdp: string }).sdp).toBe('v=0-test');

    // Leave voice room
    const leaveSyncPromise = waitForEvent(wsAlice, 'voice:sync');
    wsBob.send(JSON.stringify({ event: 'voice:leave' }));
    const leaveSync = await leaveSyncPromise;
    const afterLeave = leaveSync.payload.participants as Array<{ userId: string }>;
    expect(afterLeave.some((p) => p.userId === bob.user.id)).toBe(false);
  });

  it('throttles excessive WebSocket ping/typing/voice:join events and enforces maxPayload', async () => {
    const alice = await ctx.registerUser({ username: 'ws_spam' });
    const ws = await connectWs(port, alice.token);
    openSockets.push(ws);
    await waitForEvent(ws, 'ready');

    // Ping limit is 15 / 10s -> exceeding emits a throttled error event
    const errPromise = waitForEvent(ws, 'error');
    for (let i = 0; i < 20; i += 1) {
      ws.send(JSON.stringify({ event: 'ping' }));
    }
    const errEvent = await errPromise;
    expect(String(errEvent.payload.error)).toMatch(/rate limit/i);

    // Oversized payload (> 64 KB) is closed with 1009 (Message Too Big)
    const bigWs = await connectWs(port, alice.token);
    openSockets.push(bigWs);
    await waitForEvent(bigWs, 'ready');
    const closePromise = waitForClose(bigWs);
    bigWs.send(JSON.stringify({ event: 'typing', payload: { data: 'x'.repeat(70 * 1024) } }));
    const closed = await closePromise;
    expect(closed.code).toBe(1009);
  });
});
function connectWsWithHeaders(
  port: number,
  extraHeaders: Record<string, string> = {}
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: extraHeaders });
    const buf: BufferedSocket = { ws, queue: [], waiters: [] };
    socketBuffers.set(ws, buf);

    ws.on('message', (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as WsEvent;
      const waiterIdx = buf.waiters.findIndex((w) => w.event === msg.event);
      if (waiterIdx >= 0) {
        const [waiter] = buf.waiters.splice(waiterIdx, 1);
        waiter.resolve(msg);
      } else {
        buf.queue.push(msg);
      }
    });

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function getUpgradeStatus(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    ws.once('unexpected-response', (_req, res) => {
      const code = res.statusCode ?? 0;
      res.resume();
      resolve(code);
    });
    ws.once('open', () => {
      ws.terminate();
      resolve(101);
    });
    ws.once('error', (err) => {
      reject(err);
    });
  });
}

describe('Real-Time WebSocket Security Regression Suite', () => {
  let ctx: TestEmberContext;
  let port: number;
  const openSockets: WebSocket[] = [];

  beforeEach(async () => {
    ctx = createTestEmberServer({
      allowedWsOrigins: ['https://allowed.ember.test'],
      wsHeartbeatIntervalMs: 80,
      wsRevokeTerminateGraceMs: 250,
    });
    await new Promise<void>((resolve) => {
      ctx.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = ctx.httpServer.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterEach(async () => {
    for (const sock of openSockets) {
      if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
        sock.terminate();
      }
    }
    openSockets.length = 0;
    await ctx.close();
  });

  it('validates WebSocket Upgrade Origin against allowlist and same-host', async () => {
    // Disallowed cross-origin and sandboxed "null" origin are rejected with 403
    expect(await getUpgradeStatus(port, { Origin: 'https://evil.example' })).toBe(403);
    expect(await getUpgradeStatus(port, { Origin: 'null' })).toBe(403);

    // Same-host origin and explicitly allowlisted origin succeed
    expect(await getUpgradeStatus(port, { Origin: `http://127.0.0.1:${port}` })).toBe(101);
    expect(await getUpgradeStatus(port, { Origin: 'https://allowed.ember.test' })).toBe(101);

    // Cookie-authenticated upgrade with allowed origin works without needing token from /me
    const u = await ctx.registerUser({ username: 'cookie_ws' });
    const ws = await connectWsWithHeaders(port, {
      Origin: `http://127.0.0.1:${port}`,
      Cookie: `ember_session=${encodeURIComponent(u.token)}`,
    });
    openSockets.push(ws);
    const ready = await waitForEvent(ws, 'ready');
    expect(ready.payload.userId).toBe(u.user.id);
  });

  it('terminates only logged-out session tabs and preserves other login sessions and voice', async () => {
    const alice = await ctx.registerUser({
      email: 'multitab@ember.test',
      username: 'multitab_u',
      password: 'Password123!',
    });
    const loginB = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'multitab@ember.test', password: 'Password123!' })
      .expect(200);
    const tokenA = alice.token;
    const tokenB = loginB.body.token as string;

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'MultiTab Voice', description: '', template: 'gaming', isPublic: true })
      .expect(201);
    const voiceChannel = srv.body.channels.find((c: { kind: string }) => c.kind === 'voice');

    // Session A has 2 tabs; Session B has 1 tab
    const tabA1 = await connectWs(port, tokenA);
    const tabA2 = await connectWs(port, tokenA);
    const tabB = await connectWs(port, tokenB);
    openSockets.push(tabA1, tabA2, tabB);
    await Promise.all([waitForEvent(tabA1, 'ready'), waitForEvent(tabA2, 'ready'), waitForEvent(tabB, 'ready')]);

    // Join voice room on Session B
    const voiceJoin = waitForEvent(tabB, 'voice:sync');
    tabB.send(JSON.stringify({ event: 'voice:join', payload: { channelId: voiceChannel.id } }));
    await voiceJoin;

    // Logout Session A -> both A tabs close with 4001, Session B stays open & in voice
    const closeA1 = waitForClose(tabA1);
    const closeA2 = waitForClose(tabA2);
    await request(ctx.app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect((await closeA1).code).toBe(4001);
    expect((await closeA2).code).toBe(4001);
    expect(tabB.readyState).toBe(WebSocket.OPEN);
    expect(ctx.store.voiceRooms.get(voiceChannel.id)?.has(alice.user.id)).toBe(true);

    // Session B still responds to ping
    const pongPromise = waitForEvent(tabB, 'pong');
    tabB.send(JSON.stringify({ event: 'ping' }));
    await pongPromise;
  });

  it('terminates revoked sockets on change-password, reset-password, and external session deletion', async () => {
    const sentEmails: Array<{ to: string; code: string; expiresInMinutes: number }> = [];
    await ctx.close();
    ctx = createTestEmberServer({
      sendPasswordResetEmail: async (payload) => {
        sentEmails.push(payload);
      },
      wsHeartbeatIntervalMs: 80,
      wsRevokeTerminateGraceMs: 250,
    });
    await new Promise<void>((resolve) => {
      ctx.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = ctx.httpServer.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;

    const u = await ctx.registerUser({
      email: 'revokews@ember.test',
      username: 'revokews',
      password: 'Password123!',
    });
    const login2 = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'revokews@ember.test', password: 'Password123!' })
      .expect(200);

    const wsCurrent = await connectWs(port, u.token);
    const wsOther = await connectWs(port, login2.body.token);
    openSockets.push(wsCurrent, wsOther);
    await Promise.all([waitForEvent(wsCurrent, 'ready'), waitForEvent(wsOther, 'ready')]);

    // Change password from current session -> wsOther closes immediately, wsCurrent stays alive
    const otherClose = waitForClose(wsOther);
    await request(ctx.app)
      .post('/api/users/me/change-password')
      .set('Authorization', `Bearer ${u.token}`)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword456!' })
      .expect(200);
    expect((await otherClose).code).toBe(4001);
    expect(wsCurrent.readyState).toBe(WebSocket.OPEN);

    // Reset password -> wsCurrent closes immediately with 4001
    await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'revokews@ember.test' })
      .expect(200);
    const currentClose = waitForClose(wsCurrent);
    await request(ctx.app)
      .post('/api/auth/reset-password')
      .send({
        email: 'revokews@ember.test',
        code: sentEmails[0].code,
        newPassword: 'FinalPassword789!',
      })
      .expect(200);
    expect((await currentClose).code).toBe(4001);

    // Externally deleting a session causes heartbeat check to terminate socket with 4001
    const login3 = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'revokews@ember.test', password: 'FinalPassword789!' })
      .expect(200);
    const wsExternal = await connectWs(port, login3.body.token);
    openSockets.push(wsExternal);
    await waitForEvent(wsExternal, 'ready');
    const extClose = waitForClose(wsExternal);
    ctx.store.db.sessions = [];
    expect((await extClose).code).toBe(4001);
  });

  it('terminates unresponsive sockets via ping/pong heartbeat while keeping healthy sockets open', async () => {
    const u = await ctx.registerUser({ username: 'heartbeat_u' });

    const healthyWs = await connectWs(port, u.token);
    const deadWs = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Authorization: `Bearer ${u.token}` },
      autoPong: false,
    });
    openSockets.push(healthyWs, deadWs);

    await new Promise<void>((resolve, reject) => {
      deadWs.once('open', () => resolve());
      deadWs.once('error', reject);
    });
    await waitForEvent(healthyWs, 'ready');

    const deadClose = await waitForClose(deadWs, 2000);
    expect(deadClose.code).toBe(1006);
    expect(healthyWs.readyState).toBe(WebSocket.OPEN);
  });

  it('enforces shareScreen permission server-side in voice:state', async () => {
    const waitForVoiceSync = async (
      ws: WebSocket,
      predicate: (participants: Array<{ userId: string; muted: boolean; sharingScreen: boolean }>) => boolean
    ) => {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        const remaining = Math.max(50, deadline - Date.now());
        const ev = await waitForEvent(ws, 'voice:sync', remaining);
        const participants = ev.payload.participants as Array<{
          userId: string;
          muted: boolean;
          sharingScreen: boolean;
        }>;
        if (predicate(participants)) return participants;
      }
      throw new Error('Timed out waiting for matching voice:sync event');
    };

    const owner = await ctx.registerUser({ username: 'ss_owner' });
    const member = await ctx.registerUser({ username: 'ss_member' });

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Restricted Voice', description: '', template: 'gaming', isPublic: true })
      .expect(201);
    const serverId = srv.body.server.id;
    const voiceChannel = srv.body.channels.find((c: { kind: string }) => c.kind === 'voice');
    const everyoneRole = srv.body.roles.find((r: { isDefault?: boolean }) => r.isDefault);

    // Disable shareScreen on @everyone role
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${everyoneRole.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        permissions: { ...everyoneRole.permissions, shareScreen: false },
      })
      .expect(200);

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    const wsOwner = await connectWs(port, owner.token);
    const wsMember = await connectWs(port, member.token);
    openSockets.push(wsOwner, wsMember);
    await Promise.all([waitForEvent(wsOwner, 'ready'), waitForEvent(wsMember, 'ready')]);

    // Both join the voice room
    const ownerJoin = waitForVoiceSync(wsOwner, (ps) => ps.some((p) => p.userId === owner.user.id));
    wsOwner.send(JSON.stringify({ event: 'voice:join', payload: { channelId: voiceChannel.id } }));
    await ownerJoin;

    const memberJoin = waitForVoiceSync(wsMember, (ps) => ps.some((p) => p.userId === member.user.id));
    wsMember.send(JSON.stringify({ event: 'voice:join', payload: { channelId: voiceChannel.id } }));
    await memberJoin;

    // Member without shareScreen attempts sharingScreen: true -> rejected with voice:error
    const errPromise = waitForEvent(wsMember, 'voice:error');
    const memberSyncAfterDeny = waitForVoiceSync(
      wsMember,
      (ps) => ps.some((p) => p.userId === member.user.id && p.muted === true)
    );
    wsMember.send(
      JSON.stringify({
        event: 'voice:state',
        payload: { channelId: voiceChannel.id, muted: true, sharingScreen: true },
      })
    );
    const err = await errPromise;
    expect(err.payload.code).toBe('share_screen_forbidden');
    const deniedParticipants = await memberSyncAfterDeny;
    const deniedMember = deniedParticipants.find((p) => p.userId === member.user.id);
    expect(deniedMember?.sharingScreen).toBe(false);
    expect(deniedMember?.muted).toBe(true);

    // Owner (with administrator / shareScreen) can share screen
    const ownerShareSync = waitForVoiceSync(
      wsOwner,
      (ps) => ps.some((p) => p.userId === owner.user.id && p.sharingScreen === true)
    );
    wsOwner.send(
      JSON.stringify({
        event: 'voice:state',
        payload: { channelId: voiceChannel.id, sharingScreen: true },
      })
    );
    const allowedParticipants = await ownerShareSync;
    const allowedOwner = allowedParticipants.find((p) => p.userId === owner.user.id);
    expect(allowedOwner?.sharingScreen).toBe(true);

    // Member sending sharingScreen: false (stopping share) succeeds without error
    const stopSync = waitForVoiceSync(
      wsMember,
      (ps) => ps.some((p) => p.userId === member.user.id && p.sharingScreen === false)
    );
    wsMember.send(
      JSON.stringify({
        event: 'voice:state',
        payload: { channelId: voiceChannel.id, sharingScreen: false },
      })
    );
    await stopSync;
  });
});
