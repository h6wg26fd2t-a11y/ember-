import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Servers, Channels, RBAC, Messages & Uploads API', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('creates public server, discovers & joins it, enforces invite limits, and prevents owner leaving', async () => {
    const owner = await ctx.registerUser({ username: 'srv_owner' });
    const member = await ctx.registerUser({ username: 'srv_member' });
    const third = await ctx.registerUser({ username: 'srv_third' });

    const created = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Crimson Vanguard',
        description: 'Ranked tactical squad',
        template: 'gaming',
        isPublic: true,
        category: 'Gaming',
        tags: ['fps', 'tactical'],
      })
      .expect(201);

    const serverId = created.body.server.id;
    expect(created.body.channels.some((c: { kind: string }) => c.kind === 'voice')).toBe(true);

    // Owner cannot leave
    await request(ctx.app)
      .post(`/api/servers/${serverId}/leave`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(400);

    // Discovery finds public server
    const disc = await request(ctx.app)
      .get('/api/discover?q=crimson&category=Gaming')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(disc.body.servers.some((s: { id: string }) => s.id === serverId)).toBe(true);

    // Public join works
    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    // Single-use invite
    const inv = await request(ctx.app)
      .post(`/api/servers/${serverId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ maxUses: 1, expiresInHours: 24 })
      .expect(201);

    await request(ctx.app)
      .post(`/api/invites/${inv.body.invite.code}/join`)
      .set('Authorization', `Bearer ${third.token}`)
      .expect(200);

    const fourth = await ctx.registerUser({ username: 'srv_fourth' });
    await request(ctx.app)
      .post(`/api/invites/${inv.body.invite.code}/join`)
      .set('Authorization', `Bearer ${fourth.token}`)
      .expect(410);

    // Non-owner cannot delete server
    await request(ctx.app)
      .delete(`/api/servers/${serverId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);

    // Member can leave
    await request(ctx.app)
      .post(`/api/servers/${serverId}/leave`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
  });

  it('rejects cross-server categoryId when creating or updating channels', async () => {
    const owner = await ctx.registerUser({ username: 'cat_owner' });
    const s1 = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Server One', description: '', template: 'community' })
      .expect(201);
    const s2 = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Server Two', description: '', template: 'community' })
      .expect(201);

    const s2CatId = s2.body.categories[0].id;
    await request(ctx.app)
      .post(`/api/servers/${s1.body.server.id}/channels`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'sneaky', kind: 'text', categoryId: s2CatId })
      .expect(400);

    const s1ChId = s1.body.channels[0].id;
    await request(ctx.app)
      .patch(`/api/servers/${s1.body.server.id}/channels/${s1ChId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ categoryId: s2CatId })
      .expect(400);
  });

  it('enforces private channel read/write RBAC and announcement channel restrictions', async () => {
    const owner = await ctx.registerUser({ username: 'rbac_owner' });
    const member = await ctx.registerUser({ username: 'rbac_member' });

    const created = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'RBAC Guild', description: '', template: 'community', isPublic: true })
      .expect(201);
    const serverId = created.body.server.id;

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    const staffRole = await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Staff', color: '#dc2626', permissions: { sendMessages: true } })
      .expect(201);

    const privChannel = await request(ctx.app)
      .post(`/api/servers/${serverId}/channels`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'staff-vault', kind: 'text', isPrivate: true, allowedRoleIds: [staffRole.body.role.id] })
      .expect(201);

    const announceChannel = await request(ctx.app)
      .post(`/api/servers/${serverId}/channels`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'news', kind: 'announcement' })
      .expect(201);

    // Regular member cannot read or post in private channel
    await request(ctx.app)
      .get(`/api/messages/channel/${privChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);
    await request(ctx.app)
      .post(`/api/messages/channel/${privChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'Bypass attempt' })
      .expect(403);

    // Regular member cannot post in announcement channel; owner can
    await request(ctx.app)
      .post(`/api/messages/channel/${announceChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'Unofficial news' })
      .expect(403);
    await request(ctx.app)
      .post(`/api/messages/channel/${announceChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Official patch notes' })
      .expect(201);

    // Assign Staff role -> member can now read and send in private channel
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [staffRole.body.role.id] })
      .expect(200);

    await request(ctx.app)
      .post(`/api/messages/channel/${privChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'Authorized staff message' })
      .expect(201);
  });

  it('supports Smart Rooms, full message CRUD, replies, reactions, pins, search, and safe NaN limit', async () => {
    const owner = await ctx.registerUser({ username: 'msg_owner' });
    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Chat Lab', description: '', template: 'blank' })
      .expect(201);
    const serverId = srv.body.server.id;

    const smart = await request(ctx.app)
      .post(`/api/servers/${serverId}/smart-room`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Raid Night', mode: 'gaming', createVoice: true })
      .expect(201);
    const channelId = smart.body.textChannel.id;
    expect(smart.body.voiceChannel).toBeTruthy();

    // Create 3 messages including a reply
    const m1 = await request(ctx.app)
      .post(`/api/messages/channel/${channelId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'First raid brief' })
      .expect(201);
    const m2 = await request(ctx.app)
      .post(`/api/messages/channel/${channelId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Copy that, loading in', replyToId: m1.body.message.id })
      .expect(201);
    expect(m2.body.message.replyPreview.id).toBe(m1.body.message.id);

    await request(ctx.app)
      .post(`/api/messages/channel/${channelId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Third message' })
      .expect(201);

    // Edit, pin, and react
    const edited = await request(ctx.app)
      .patch(`/api/messages/${m1.body.message.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Updated raid brief' })
      .expect(200);
    expect(edited.body.message.editedAt).toBeTruthy();

    const pinned = await request(ctx.app)
      .post(`/api/messages/${m1.body.message.id}/pin`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(pinned.body.message.pinned).toBe(true);

    const reacted = await request(ctx.app)
      .post(`/api/messages/${m1.body.message.id}/reactions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ emoji: '🔥' })
      .expect(200);
    expect(reacted.body.reactions).toHaveLength(1);

    // Search, pinned filter, and NaN limit fallback
    const search = await request(ctx.app)
      .get(`/api/messages/channel/${channelId}?q=updated&pinned=true`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(search.body.messages).toHaveLength(1);

    const nanLimit = await request(ctx.app)
      .get(`/api/messages/channel/${channelId}?limit=abc`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(nanLimit.body.messages).toHaveLength(3);

    const limited = await request(ctx.app)
      .get(`/api/messages/channel/${channelId}?limit=1`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(limited.body.messages).toHaveLength(1);

    // Delete message
    await request(ctx.app)
      .delete(`/api/messages/${m2.body.message.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
  });

  it('validates upload MIME allowlist, stores safe uploads in temp dir, and rejects path traversal', async () => {
    const user = await ctx.registerUser({ username: 'uploader' });

    await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ name: 'bad.html', mimeType: 'text/html', dataBase64: Buffer.from('<script>').toString('base64') })
      .expect(400);

    const uploaded = await request(ctx.app)
      .post('/api/upload')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ name: 'notes.txt', mimeType: 'text/plain', dataBase64: Buffer.from('EMBER test file').toString('base64') })
      .expect(201);

    expect(uploaded.body.attachment.url).toMatch(/^\/api\/uploads\/[a-f0-9-]{36}\.txt$/);
    // Unauthenticated access blocked
    await request(ctx.app).get(uploaded.body.attachment.url).expect(401);

    const fetched = await request(ctx.app)
      .get(uploaded.body.attachment.url)
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(fetched.headers['x-content-type-options']).toBe('nosniff');
    expect(fetched.headers['cache-control']).toContain('private');

    await request(ctx.app).get('/api/uploads/..%2Fember-store.json').expect(401);
    await request(ctx.app)
      .get('/api/uploads/..%2Fember-store.json')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(400);
    await request(ctx.app)
      .get('/api/uploads/00000000-0000-0000-0000-000000000000.txt')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(404);
  });

  it('requires manageChannels permission to create Smart Rooms', async () => {
    const owner = await ctx.registerUser({ username: 'smart_owner' });
    const member = await ctx.registerUser({ username: 'smart_member' });

    const created = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Smart Guild', description: '', template: 'community', isPublic: true })
      .expect(201);
    const serverId = created.body.server.id;

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    // Regular member without manageChannels is rejected
    await request(ctx.app)
      .post(`/api/servers/${serverId}/smart-room`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ title: 'Unauthorized Room', mode: 'gaming', createVoice: true })
      .expect(403);

    // Grant manageChannels role -> allowed
    const mgrRole = await request(ctx.app)
      .post(`/api/servers/${serverId}/roles`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Room Host', color: '#dc2626', permissions: { manageChannels: true } })
      .expect(201);
    await request(ctx.app)
      .patch(`/api/servers/${serverId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ roleIds: [mgrRole.body.role.id] })
      .expect(200);

    await request(ctx.app)
      .post(`/api/servers/${serverId}/smart-room`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ title: 'Authorized Room', mode: 'gaming', createVoice: true })
      .expect(201);
  });

  it('verifies read access before accepting read timestamps on POST /api/read/:scopeId', async () => {
    const owner = await ctx.registerUser({ username: 'read_owner' });
    const member = await ctx.registerUser({ username: 'read_member' });
    const outsider = await ctx.registerUser({ username: 'read_outsider' });

    const created = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Read Guard', description: '', template: 'community', isPublic: true })
      .expect(201);
    const serverId = created.body.server.id;
    const generalId = created.body.channels.find((c: { name: string }) => c.name === 'general').id;

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    const privChannel = await request(ctx.app)
      .post(`/api/servers/${serverId}/channels`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'secret-ops', kind: 'text', isPrivate: true, allowedRoleIds: [] })
      .expect(201);

    const conv = await request(ctx.app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ participantIds: [member.user.id] })
      .expect(201);
    const dmId = conv.body.conversation.id;

    // Unknown scope -> 404
    await request(ctx.app)
      .post('/api/read/ch_nonexistent')
      .set('Authorization', `Bearer ${member.token}`)
      .expect(404);

    // Private channel member cannot view -> 403
    await request(ctx.app)
      .post(`/api/read/${privChannel.body.channel.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);

    // Public channel outsider is not in -> 403
    await request(ctx.app)
      .post(`/api/read/${generalId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403);

    // DM outsider is not a participant in -> 403
    await request(ctx.app)
      .post(`/api/read/${dmId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403);

    // Accessible channel and participant DM -> 200
    const chRead = await request(ctx.app)
      .post(`/api/read/${generalId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(chRead.body.scopeId).toBe(generalId);
    expect(chRead.body.readAt).toBeTruthy();

    const dmRead = await request(ctx.app)
      .post(`/api/read/${dmId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(dmRead.body.scopeId).toBe(dmId);
  });
});
