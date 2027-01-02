import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

async function uploadTextFile(ctx: TestEmberContext, token: string, name = 'secret.txt', body = 'top secret') {
  const res = await request(ctx.app)
    .post('/api/upload')
    .set('Authorization', `Bearer ${token}`)
    .send({
      name,
      mimeType: 'text/plain',
      dataBase64: Buffer.from(body).toString('base64'),
    })
    .expect(201);
  return res.body.attachment as {
    id: string;
    url: string;
    name: string;
    mimeType: string;
    size: number;
    isImage: boolean;
    isAudio: boolean;
  };
}

describe('Phase 1 Security Hardening Regression Tests', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer({ sendPasswordResetEmail: null });
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('protects uploaded files across drafts, private channels, DMs, avatars, private servers, and deleted messages', async () => {
    const owner = await ctx.registerUser({ username: 'up_owner' });
    const staff = await ctx.registerUser({ username: 'up_staff' });
    const member = await ctx.registerUser({ username: 'up_member' });
    const outsider = await ctx.registerUser({ username: 'up_outsider' });

    // Draft upload is visible only to uploader
    const draft = await uploadTextFile(ctx, owner.token, 'draft.txt', 'draft only');
    await request(ctx.app).get(draft.url).expect(401);
    await request(ctx.app).get(draft.url).set('Authorization', `Bearer ${owner.token}`).expect(200);
    await request(ctx.app).get(draft.url).set('Authorization', `Bearer ${outsider.token}`).expect(403);

    // Outsider cannot attach owner's private draft upload to a message, avatar, or server icon
    await request(ctx.app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ avatarUrl: draft.url })
      .expect(403);
    await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ name: 'Hijack Server', description: '', iconUrl: draft.url, template: 'blank' })
      .expect(403);

    // Private server with private channel
    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Vault Server', description: '', template: 'community', isPublic: false })
      .expect(201);
    const serverId = srv.body.server.id;
    const staffRole = srv.body.roles.find((r: { name: string }) => r.name === 'Moderator');
    const privChannel = srv.body.channels.find((c: { name: string }) => c.name === 'staff');

    const inv = await request(ctx.app)
      .post(`/api/servers/${serverId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
      .expect(201);
    await request(ctx.app)
      .post(`/api/invites/${inv.body.invite.code}/join`)
      .set('Authorization', `Bearer ${staff.token}`)
      .expect(200);
    await request(ctx.app)
      .post(`/api/invites/${inv.body.invite.code}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${staff.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [staffRole.id] })
      .expect(200);

    // Private channel attachment accessible only to authorized channel viewers
    const privAtt = await uploadTextFile(ctx, owner.token, 'ops.txt', 'staff only');
    const privMsg = await request(ctx.app)
      .post(`/api/messages/channel/${privChannel.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Staff brief', attachments: [privAtt] })
      .expect(201);

    await request(ctx.app).get(privAtt.url).set('Authorization', `Bearer ${staff.token}`).expect(200);
    await request(ctx.app).get(privAtt.url).set('Authorization', `Bearer ${member.token}`).expect(403);
    await request(ctx.app).get(privAtt.url).set('Authorization', `Bearer ${outsider.token}`).expect(403);

    // Unauthorized user cannot exfiltrate private upload by referencing it in their own message
    const outsiderSrv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ name: 'Outside', description: '', template: 'blank' })
      .expect(201);
    await request(ctx.app)
      .post(`/api/messages/channel/${outsiderSrv.body.channels[0].id}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ content: 'steal attempt', attachments: [privAtt] })
      .expect(403);

    // Deleting the message revokes non-owner access
    await request(ctx.app)
      .delete(`/api/messages/${privMsg.body.message.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    await request(ctx.app).get(privAtt.url).set('Authorization', `Bearer ${staff.token}`).expect(403);
    await request(ctx.app).get(privAtt.url).set('Authorization', `Bearer ${owner.token}`).expect(200);

    // DM attachment accessible only to conversation participants
    const fr = await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ userId: member.user.id })
      .expect(201);
    await request(ctx.app)
      .post(`/api/friends/${fr.body.friendship.id}/accept`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    const conv = await request(ctx.app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ participantIds: [member.user.id] })
      .expect(201);
    const dmAtt = await uploadTextFile(ctx, owner.token, 'dm.txt', 'private dm');
    await request(ctx.app)
      .post(`/api/messages/dm/${conv.body.conversation.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Here you go', attachments: [dmAtt] })
      .expect(201);
    await request(ctx.app).get(dmAtt.url).set('Authorization', `Bearer ${member.token}`).expect(200);
    await request(ctx.app).get(dmAtt.url).set('Authorization', `Bearer ${staff.token}`).expect(403);

    // Private server icon is restricted to server members
    const iconRes = await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'icon.png',
        mimeType: 'image/png',
        dataBase64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
      })
      .expect(201);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ iconUrl: iconRes.body.attachment.url })
      .expect(200);
    await request(ctx.app).get(iconRes.body.attachment.url).set('Authorization', `Bearer ${member.token}`).expect(200);
    await request(ctx.app).get(iconRes.body.attachment.url).set('Authorization', `Bearer ${outsider.token}`).expect(403);

    // Avatar is visible to authenticated users
    const avatarRes = await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'avatar.png',
        mimeType: 'image/png',
        dataBase64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
      })
      .expect(201);
    await request(ctx.app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ avatarUrl: avatarRes.body.attachment.url })
      .expect(200);
    await request(ctx.app).get(avatarRes.body.attachment.url).set('Authorization', `Bearer ${outsider.token}`).expect(200);
  });

  it('prevents role privilege escalation and enforces strict role hierarchy', async () => {
    const owner = await ctx.registerUser({ username: 'hier_owner' });
    const coAdmin = await ctx.registerUser({ username: 'hier_admin' });
    const mod = await ctx.registerUser({ username: 'hier_mod' });
    const peerMod = await ctx.registerUser({ username: 'hier_mod2' });
    const member = await ctx.registerUser({ username: 'hier_member' });

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Secure Guild', description: '', template: 'community', isPublic: true })
      .expect(201);
    const serverId = srv.body.server.id;
    const defaultRole = srv.body.roles.find((r: { isDefault: boolean }) => r.isDefault);
    const modRole = srv.body.roles.find((r: { name: string }) => r.name === 'Moderator');
    const adminRole = srv.body.roles.find((r: { name: string }) => r.name === 'Admin');

    for (const u of [coAdmin, mod, peerMod, member]) {
      await request(ctx.app)
        .post(`/api/servers/${serverId}/join`)
        .set('Authorization', `Bearer ${u.token}`)
        .expect(200);
    }

    // Grant manageRoles to Moderator (without administrator or manageServer)
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${modRole.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permissions: { ...modRole.permissions, manageRoles: true } })
      .expect(200);

    // Owner creates a low-position role that still grants manageServer (which Mod lacks)
    const highPermLowRole = await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'LowManager', color: '#f59e0b', permissions: { manageServer: true } })
      .expect(201);
    // Force its position below Mod to specifically test permission-grant blocking independent of position
    const lowRoleRecord = ctx.store.db.roles.find((r) => r.id === highPermLowRole.body.role.id)!;
    lowRoleRecord.position = 5;

    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${coAdmin.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [adminRole.id] })
      .expect(200);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${mod.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [modRole.id] })
      .expect(200);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${peerMod.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [modRole.id] })
      .expect(200);

    // 1. Mod cannot create a role with administrator or unheld manageServer
    await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ name: 'EvilAdmin', color: '#dc2626', permissions: { administrator: true } })
      .expect(403);
    await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ name: 'FakeMgr', color: '#dc2626', permissions: { manageServer: true } })
      .expect(403);

    // 2. Mod CAN create a valid role with permissions they hold, placed STRICTLY below Mod
    const helper = await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ name: 'Helper', color: '#10b981', permissions: { sendMessages: true, pinMessages: true } })
      .expect(201);
    expect(helper.body.role.position).toBeLessThan(modRole.position);

    // 3. Mod cannot edit or delete equal/higher roles (Mod or Admin)
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${modRole.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ permissions: { ...modRole.permissions, administrator: true } })
      .expect(403);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ name: 'Hacked' })
      .expect(403);
    await request(ctx.app)
      .delete(`/api/servers/${serverId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .expect(403);

    // 4. Mod cannot escalate default Member role with permissions they lack
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${defaultRole.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ permissions: { ...defaultRole.permissions, administrator: true } })
      .expect(403);

    // 5. Mod cannot assign Admin role to self or member, or assign LowManager (unheld perm)
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${mod.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ roleIds: [modRole.id, adminRole.id] })
      .expect(403);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ roleIds: [adminRole.id] })
      .expect(403);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ roleIds: [lowRoleRecord.id] })
      .expect(403);

    // 6. Mod CAN assign Helper (lower position, subset of permissions)
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ roleIds: [helper.body.role.id] })
      .expect(200);

    // 7. Mod cannot kick or modify roles of peerMod or coAdmin
    await request(ctx.app)
      .delete(`/api/servers/${serverId}/members/${peerMod.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .expect(403);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${peerMod.user.id}`)
      .set('Authorization', `Bearer ${mod.token}`)
      .send({ roleIds: [] })
      .expect(403);

    // 8. Non-owner Admin cannot edit/delete equal-rank Admin role or touch server owner roles
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${coAdmin.token}`)
      .send({ color: '#000000' })
      .expect(403);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${owner.user.id}`)
      .set('Authorization', `Bearer ${coAdmin.token}`)
      .send({ roleIds: [] })
      .expect(403);
  });

  it('rate limits login, password recovery, uploads, and message endpoints with 429 and Retry-After', async () => {
    // Forgot-password per-account limit (3 / 15 min)
    await ctx.close();
    ctx = createTestEmberServer({
      sendPasswordResetEmail: async () => undefined,
    });
    const user = await ctx.registerUser({
      email: 'rl_user@ember.test',
      username: 'rl_user',
      password: 'Password123!',
    });

    for (let i = 0; i < 3; i += 1) {
      await request(ctx.app)
        .post('/api/auth/forgot-password')
        .send({ email: 'rl_user@ember.test' })
        .expect(200);
    }
    const forgotBlocked = await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'rl_user@ember.test' })
      .expect(429);
    expect(forgotBlocked.headers['retry-after']).toBeTruthy();
    expect(forgotBlocked.headers['ratelimit-remaining']).toBe('0');

    // Login per-account limit (10 / 15 min)
    for (let i = 0; i < 10; i += 1) {
      await request(ctx.app)
        .post('/api/auth/login')
        .send({ email: 'rl_user@ember.test', password: 'WrongPassword!' })
        .expect(401);
    }
    const loginBlocked = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'rl_user@ember.test', password: 'Password123!' })
      .expect(429);
    expect(loginBlocked.headers['retry-after']).toBeTruthy();

    // Reset-password per-account limit (5 / 15 min)
    for (let i = 0; i < 5; i += 1) {
      await request(ctx.app)
        .post('/api/auth/reset-password')
        .send({ email: 'rl_user@ember.test', code: '000000', newPassword: 'NewPassword123!' })
        .expect(400);
    }
    await request(ctx.app)
      .post('/api/auth/reset-password')
      .send({ email: 'rl_user@ember.test', code: '000000', newPassword: 'NewPassword123!' })
      .expect(429);

    // Upload per-user limit (20 / min)
    for (let i = 0; i < 20; i += 1) {
      await request(ctx.app)
        .post('/api/upload')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          name: `f${i}.txt`,
          mimeType: 'text/plain',
          dataBase64: Buffer.from('ok').toString('base64'),
        })
        .expect(201);
    }
    await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        name: 'f21.txt',
        mimeType: 'text/plain',
        dataBase64: Buffer.from('blocked').toString('base64'),
      })
      .expect(429);

    // Message send per-user limit (45 / min)
    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ name: 'Rate Test', description: '', template: 'blank' })
      .expect(201);
    const chId = srv.body.channels[0].id;
    for (let i = 0; i < 45; i += 1) {
      await request(ctx.app)
        .post(`/api/messages/channel/${chId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ content: `m${i}` })
        .expect(201);
    }
    await request(ctx.app)
      .post(`/api/messages/channel/${chId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({ content: 'blocked' })
      .expect(429);
  });

  it('rejects malformed session cookies and cross-scheme cookie requests without throwing', async () => {
    const account = await ctx.registerUser({ username: 'cookie_hardening' });

    await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', 'ember_session=%E0%A4%A')
      .expect(401);

    await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-session-token')
      .expect(401);

    await request(ctx.app)
      .post('/api/servers')
      .set('Cookie', `ember_session=${encodeURIComponent(account.token)}`)
      .set('Origin', 'https://127.0.0.1')
      .send({ name: 'Cross Scheme', description: '', template: 'blank' })
      .expect(403);
  });

  it('returns a generic server error without exposing internal exception details', async () => {
    vi.spyOn(ctx.store, 'getUserByEmail').mockImplementationOnce(() => {
      throw new Error('private database path /srv/ember/data/secret.json');
    });
    const response = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'error@ember.test', password: 'StrongPass123!' })
      .expect(500);
    expect(response.body.error).toBe('Internal server error. Please try again later.');
    expect(JSON.stringify(response.body)).not.toContain('/srv/ember');
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('rejects malformed base64 uploads instead of silently accepting truncated bytes', async () => {
    const account = await ctx.registerUser({ username: 'bad_base64' });
    await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${account.token}`)
      .send({ name: 'bad.txt', mimeType: 'text/plain', dataBase64: 'aGVsbG8!!' })
      .expect(400);
  });

  it('applies baseline browser security headers to API and health responses', async () => {
    const health = await request(ctx.app).get('/healthz').expect(200);
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['content-security-policy']).toContain("object-src 'none'");
    expect(health.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(health.headers['permissions-policy']).toContain('microphone=(self)');
    expect(health.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(health.headers['cache-control']).toBe('no-store');

    const api = await request(ctx.app).get('/api/bootstrap').expect(401);
    expect(api.headers['x-content-type-options']).toBe('nosniff');
    expect(api.headers['x-frame-options']).toBe('DENY');
  });


});
