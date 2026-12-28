import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Friends, DMs, Blocking, Parties, Reports & Error Handling API', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('runs friend request -> accept -> DM -> block -> blocked DM denial flow', async () => {
    const a = await ctx.registerUser({ username: 'alpha', displayName: 'Alpha' });
    const b = await ctx.registerUser({ username: 'bravo', displayName: 'Bravo' });

    // Self request rejected
    await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ username: 'alpha' })
      .expect(400);

    // Send & accept
    const fr = await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ username: 'bravo' })
      .expect(201);

    await request(ctx.app)
      .post(`/api/friends/${fr.body.friendship.id}/accept`)
      .set('Authorization', `Bearer ${b.token}`)
      .expect(200);

    // Start 1:1 DM & exchange message
    const conv = await request(ctx.app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ participantIds: [b.user.id] })
      .expect(201);
    const dmId = conv.body.conversation.id;

    // Duplicate 1:1 DM returns existing conversation
    const sameConv = await request(ctx.app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ participantIds: [b.user.id] })
      .expect(200);
    expect(sameConv.body.conversation.id).toBe(dmId);

    await request(ctx.app)
      .post(`/api/messages/dm/${dmId}`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ content: 'Ready to queue?' })
      .expect(201);

    // Blocking removes friendship and blocks DM sending
    await request(ctx.app)
      .post(`/api/users/${b.user.id}/block`)
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);

    await request(ctx.app)
      .post(`/api/messages/dm/${dmId}`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ content: 'Should fail' })
      .expect(403);
    await request(ctx.app)
      .post(`/api/messages/dm/${dmId}`)
      .set('Authorization', `Bearer ${b.token}`)
      .send({ content: 'Should also fail' })
      .expect(403);

    // Unblock restores DM sending
    await request(ctx.app)
      .delete(`/api/users/${b.user.id}/block`)
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);

    await request(ctx.app)
      .post(`/api/messages/dm/${dmId}`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ content: 'Welcome back' })
      .expect(201);
  });

  it('auto-accepts mutual pending friend requests and supports group conversations', async () => {
    const a = await ctx.registerUser({ username: 'auto_a' });
    const b = await ctx.registerUser({ username: 'auto_b' });
    const c = await ctx.registerUser({ username: 'auto_c' });

    await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ userId: b.user.id })
      .expect(201);

    const mutual = await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${b.token}`)
      .send({ userId: a.user.id })
      .expect(200);
    expect(mutual.body.friendship.status).toBe('accepted');

    // Friend C with A
    const frC = await request(ctx.app)
      .post('/api/friends/request')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ userId: c.user.id })
      .expect(201);
    await request(ctx.app)
      .post(`/api/friends/${frC.body.friendship.id}/accept`)
      .set('Authorization', `Bearer ${c.token}`)
      .expect(200);

    const group = await request(ctx.app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ participantIds: [b.user.id, c.user.id], name: 'Strike Team' })
      .expect(201);
    expect(group.body.conversation.isGroup).toBe(true);
    expect(group.body.conversation.name).toBe('Strike Team');
  });

  it('creates, joins, fills, leaves gaming parties and handles non-numeric maxSize safely', async () => {
    const host = await ctx.registerUser({ username: 'party_host' });
    const p2 = await ctx.registerUser({ username: 'party_p2' });
    const p3 = await ctx.registerUser({ username: 'party_p3' });

    const invalidMax = await request(ctx.app)
      .post('/api/parties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({ game: 'Apex Legends', maxSize: 'not-a-number' })
      .expect(201);
    expect(invalidMax.body.party.maxSize).toBe(5);

    const duo = await request(ctx.app)
      .post('/api/parties')
      .set('Authorization', `Bearer ${host.token}`)
      .send({ game: 'Valorant', mode: 'Duo Queue', maxSize: 2 })
      .expect(201);

    const joined = await request(ctx.app)
      .post(`/api/parties/${duo.body.party.id}/join`)
      .set('Authorization', `Bearer ${p2.token}`)
      .expect(200);
    expect(joined.body.party.status).toBe('full');

    await request(ctx.app)
      .post(`/api/parties/${duo.body.party.id}/join`)
      .set('Authorization', `Bearer ${p3.token}`)
      .expect(409);

    const left = await request(ctx.app)
      .post(`/api/parties/${duo.body.party.id}/leave`)
      .set('Authorization', `Bearer ${p2.token}`)
      .expect(200);
    expect(left.body.party.status).toBe('open');
  });

  it('handles moderation reports, notifications read-all, malformed JSON (400), and unknown routes (404)', async () => {
    const owner = await ctx.registerUser({ username: 'mod_owner' });
    const member = await ctx.registerUser({ username: 'mod_member' });

    const srv = await request(ctx.app)
      .post('/api/servers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Mod HQ', description: '', template: 'community', isPublic: true })
      .expect(201);
    const serverId = srv.body.server.id;

    await request(ctx.app)
      .post(`/api/servers/${serverId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    const report = await request(ctx.app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${member.token}`)
      .send({ targetUserId: owner.user.id, serverId, reason: 'Spam test' })
      .expect(201);

    await request(ctx.app)
      .patch(`/api/servers/${serverId}/reports/${report.body.reportId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ status: 'reviewed' })
      .expect(403);

    await request(ctx.app)
      .patch(`/api/servers/${serverId}/reports/${report.body.reportId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ status: 'reviewed' })
      .expect(200);

    await request(ctx.app)
      .post('/api/notifications/read-all')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ category: 'direct' })
      .expect(200);

    const badJson = await request(ctx.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{broken json')
      .expect(400);
    expect(badJson.body.error).toBe('Invalid JSON request body.');

    const notFound = await request(ctx.app).get('/api/does-not-exist').expect(404);
    expect(notFound.body.error).toBe('API route not found.');
  });
});
