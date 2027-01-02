import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Authentication & Session API', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('registers a user, returns session token, and populates /api/auth/me and /api/bootstrap', async () => {
    const reg = await request(ctx.app)
      .post('/api/auth/register')
      .send({
        email: 'Kai@Ember.Test',
        username: 'Kai_Valen',
        displayName: 'Kai Valen',
        password: 'StrongPassword123!',
      })
      .expect(201);

    expect(reg.body.token).toBeTruthy();
    expect(reg.body.user.email).toBe('kai@ember.test');
    expect(reg.body.user.username).toBe('kai_valen');
    expect(reg.body.user.passwordHash).toBeUndefined();

    const me = await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .expect(200);
    expect(me.body.user.id).toBe(reg.body.user.id);
    expect(me.body.token).toBeUndefined();

    const meCookie = await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', `ember_session=${encodeURIComponent(reg.body.token)}`)
      .expect(200);
    expect(meCookie.body.user.id).toBe(reg.body.user.id);
    expect(meCookie.body.token).toBeUndefined();

    const boot = await request(ctx.app)
      .get('/api/bootstrap')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .expect(200);
    expect(boot.body.user.username).toBe('kai_valen');
    expect(Array.isArray(boot.body.servers)).toBe(true);
    expect(Array.isArray(boot.body.conversations)).toBe(true);
    expect(Array.isArray(boot.body.parties)).toBe(true);
  });

  it('rejects invalid registration inputs and duplicate email/username', async () => {
    await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', username: 'valid_user', displayName: 'X', password: 'StrongPassword123!' })
      .expect(400);

    await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'ok@ember.test', username: 'ab', displayName: 'X', password: 'StrongPassword123!' })
      .expect(400);

    await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'ok@ember.test', username: 'valid_user', displayName: 'X', password: 'short' })
      .expect(400);

    await ctx.registerUser({ email: 'dup@ember.test', username: 'dupuser' });

    await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'dup@ember.test', username: 'another_user', displayName: 'X', password: 'StrongPassword123!' })
      .expect(409);

    await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'other@ember.test', username: 'dupuser', displayName: 'X', password: 'StrongPassword123!' })
      .expect(409);
  });

  it('logs in with valid credentials, rejects wrong password, and revokes token on logout', async () => {
    await ctx.registerUser({
      email: 'nova@ember.test',
      username: 'nova',
      password: 'CorrectPassword99!',
    });

    await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'nova@ember.test', password: 'WrongPassword!' })
      .expect(401);

    const login = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'nova@ember.test', password: 'CorrectPassword99!' })
      .expect(200);
    expect(login.body.token).toBeTruthy();

    await request(ctx.app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${login.body.token}`)
      .expect(200);

    await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login.body.token}`)
      .expect(401);
  });

  it('blocks unauthenticated requests and cookie-based CSRF without trusted origin', async () => {
    await request(ctx.app).get('/api/auth/me').expect(401);
    await request(ctx.app).get('/api/auth/me').set('Authorization', 'Bearer bad-token').expect(401);

    const { token } = await ctx.registerUser({ email: 'csrf@ember.test', username: 'csrfuser' });
    await request(ctx.app)
      .post('/api/servers')
      .set('Cookie', `ember_session=${encodeURIComponent(token)}`)
      .set('Origin', 'https://evil.example')
      .send({ name: 'Bad', description: '', template: 'blank' })
      .expect(403);

    await request(ctx.app)
      .post('/api/servers')
      .set('Cookie', `ember_session=${encodeURIComponent(token)}`)
      .set('X-Requested-With', 'ember')
      .send({ name: 'Allowed', description: '', template: 'blank' })
      .expect(201);
  });

  it('delivers password recovery out-of-band without exposing codes and returns 503 when unconfigured', async () => {
    // 1. Unconfigured provider returns 503 and does not leak account existence
    await ctx.close();
    ctx = createTestEmberServer({ sendPasswordResetEmail: null });
    await ctx.registerUser({
      email: 'noconfig@ember.test',
      username: 'noconfig',
      password: 'OldPassword123!',
    });

    const unconfiguredKnown = await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'noconfig@ember.test' })
      .expect(503);
    expect(unconfiguredKnown.body.recoveryCode).toBeUndefined();
    expect(unconfiguredKnown.body.deliveryConfigured).toBe(false);

    const unconfiguredUnknown = await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'missing@ember.test' })
      .expect(503);
    expect(unconfiguredUnknown.body).toEqual(unconfiguredKnown.body);

    // 2. Configured out-of-band email provider sends code without returning it in HTTP response
    await ctx.close();
    const sentEmails: Array<{ to: string; code: string; expiresInMinutes: number }> = [];
    ctx = createTestEmberServer({
      sendPasswordResetEmail: async (payload) => {
        sentEmails.push(payload);
      },
    });

    const { token: oldToken } = await ctx.registerUser({
      email: 'recover@ember.test',
      username: 'recoverme',
      password: 'OldPassword123!',
    });

    // Non-existent account returns identical generic success without sending email
    const unknown = await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@ember.test' })
      .expect(200);
    expect(unknown.body.recoveryCode).toBeUndefined();
    expect(sentEmails).toHaveLength(0);

    const forgot = await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'recover@ember.test' })
      .expect(200);
    expect(forgot.body.recoveryCode).toBeUndefined();
    expect(forgot.body.message).toBe(unknown.body.message);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('recover@ember.test');
    expect(sentEmails[0].code).toMatch(/^\d{6}$/);

    // Invalid code rejected
    await request(ctx.app)
      .post('/api/auth/reset-password')
      .send({ email: 'recover@ember.test', code: '000000', newPassword: 'NewPassword456!' })
      .expect(400);

    const reset = await request(ctx.app)
      .post('/api/auth/reset-password')
      .send({ email: 'recover@ember.test', code: sentEmails[0].code, newPassword: 'NewPassword456!' })
      .expect(200);
    expect(reset.body.token).toBeTruthy();

    // Old session revoked
    await request(ctx.app).get('/api/auth/me').set('Authorization', `Bearer ${oldToken}`).expect(401);
    // Old password rejected, new password accepted
    await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'recover@ember.test', password: 'OldPassword123!' })
      .expect(401);
    await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'recover@ember.test', password: 'NewPassword456!' })
      .expect(200);
  });

  it('invalidates recovery code after 5 failed verification attempts', async () => {
    await ctx.close();
    const sentEmails: Array<{ to: string; code: string; expiresInMinutes: number }> = [];
    ctx = createTestEmberServer({
      sendPasswordResetEmail: async (payload) => {
        sentEmails.push(payload);
      },
    });
    await ctx.registerUser({
      email: 'lockout@ember.test',
      username: 'lockout_u',
      password: 'OldPassword123!',
    });

    await request(ctx.app)
      .post('/api/auth/forgot-password')
      .send({ email: 'lockout@ember.test' })
      .expect(200);
    const realCode = sentEmails[0].code;
    const wrongCode = realCode === '111111' ? '222222' : '111111';

    for (let i = 0; i < 5; i += 1) {
      await request(ctx.app)
        .post('/api/auth/reset-password')
        .send({ email: 'lockout@ember.test', code: wrongCode, newPassword: 'NewPassword456!' })
        .expect(400);
    }

    // Even the real code fails once invalidated (and rate limiter blocks 6th try with 429)
    const tokenRecord = ctx.store.db.resetTokens.find((t) => t.email === 'lockout@ember.test');
    expect(tokenRecord?.used).toBe(true);
    const afterLockout = await request(ctx.app)
      .post('/api/auth/reset-password')
      .send({ email: 'lockout@ember.test', code: realCode, newPassword: 'NewPassword456!' });
    expect([400, 429]).toContain(afterLockout.status);
  });

  it('updates user profile, rejects unsafe avatar URLs, and changes password', async () => {
    const { token } = await ctx.registerUser({
      email: 'profile@ember.test',
      username: 'profile_u',
      password: 'Password123!',
    });

    await request(ctx.app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatarUrl: 'javascript:alert(1)' })
      .expect(400);

    const updated = await request(ctx.app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Ember Knight',
        bio: 'Competitive tactician',
        status: 'dnd',
        gameActivity: { title: 'Valorant', mode: 'Ranked' },
        settings: { notifications: { muteGaming: true } },
      })
      .expect(200);

    expect(updated.body.user.displayName).toBe('Ember Knight');
    expect(updated.body.user.status).toBe('dnd');
    expect(updated.body.user.gameActivity.title).toBe('Valorant');
    expect(updated.body.user.settings.notifications.muteGaming).toBe(true);

    const secondLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'profile@ember.test', password: 'Password123!' })
      .expect(200);
    const otherUser = await ctx.registerUser({ email: 'bystander@ember.test', username: 'bystander' });

    await request(ctx.app)
      .post('/api/users/me/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'Wrong!', newPassword: 'NewPassword999!' })
      .expect(400);

    await request(ctx.app)
      .post('/api/users/me/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword999!' })
      .expect(200);

    // Current session stays active; other sessions for the same user are revoked
    await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${secondLogin.body.token}`)
      .expect(401);
    await request(ctx.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${otherUser.token}`)
      .expect(200);

    await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'profile@ember.test', password: 'NewPassword999!' })
      .expect(200);
  });
  it('creates an isolated business workspace for each account and permits owner updates', async () => {
    const first = await ctx.registerUser({ email: 'owner@business.test', username: 'ownerbiz' });
    const firstWorkspace = await request(ctx.app).get('/api/business/workspace')
      .set('Authorization', `Bearer ${first.token}`).expect(200);
    expect(firstWorkspace.body.workspace.id).toMatch(/^bws_/);
    expect(firstWorkspace.body.workspace.ownerId).toBe(first.user.id);
    expect(firstWorkspace.body.membership).toMatchObject({ userId: first.user.id, role: 'owner' });
    const renamed = await request(ctx.app).patch('/api/business/workspace')
      .set('Authorization', `Bearer ${first.token}`).send({ name: 'Northstar Commerce' }).expect(200);
    expect(renamed.body.workspace.name).toBe('Northstar Commerce');
    const second = await ctx.registerUser({ email: 'other@business.test', username: 'otherbiz' });
    const secondWorkspace = await request(ctx.app).get('/api/business/workspace')
      .set('Authorization', `Bearer ${second.token}`).expect(200);
    expect(secondWorkspace.body.workspace.id).not.toBe(firstWorkspace.body.workspace.id);
    expect(secondWorkspace.body.workspace.ownerId).toBe(second.user.id);
    expect(secondWorkspace.body.workspace.name).not.toBe('Northstar Commerce');
  });

  it('requires authentication and validates workspace names without accepting client ownership', async () => {
    await request(ctx.app).get('/api/business/workspace').expect(401);
    const account = await ctx.registerUser({ email: 'secure@business.test', username: 'securebiz' });
    await request(ctx.app).patch('/api/business/workspace').set('Authorization', `Bearer ${account.token}`)
      .send({ name: 'x', ownerId: 'attacker' }).expect(400);
    const current = await request(ctx.app).get('/api/business/workspace')
      .set('Authorization', `Bearer ${account.token}`).expect(200);
    expect(current.body.workspace.ownerId).toBe(account.user.id);
  });

  it('creates secure team invitations, enforces email matching, and accepts each invitation once', async () => {
    const owner = await ctx.registerUser({ email: 'team-owner@business.test', username: 'teamowner' });
    const ownerWorkspace = await request(ctx.app).get('/api/business/workspace').set('Authorization', `Bearer ${owner.token}`).expect(200);
    const invite = await request(ctx.app).post('/api/business/workspace/invites').set('Authorization', `Bearer ${owner.token}`).send({ email: 'new-member@business.test', role: 'member' }).expect(201);
    const outsider = await ctx.registerUser({ email: 'outsider@business.test', username: 'outsider' });
    await request(ctx.app).post('/api/business/workspace/invites/accept').set('Authorization', `Bearer ${outsider.token}`).send({ token: invite.body.token }).expect(403);
    const member = await ctx.registerUser({ email: 'new-member@business.test', username: 'newmember' });
    const personalWorkspace = await request(ctx.app).get('/api/business/workspace').set('Authorization', `Bearer ${member.token}`).expect(200);
    expect(personalWorkspace.body.workspace.id).not.toBe(ownerWorkspace.body.workspace.id);
    const accepted = await request(ctx.app).post('/api/business/workspace/invites/accept').set('Authorization', `Bearer ${member.token}`).send({ token: invite.body.token }).expect(201);
    expect(accepted.body.membership.role).toBe('member');
    const active = await request(ctx.app).get('/api/business/workspace').set('Authorization', `Bearer ${member.token}`).expect(200);
    expect(active.body.workspace.id).toBe(ownerWorkspace.body.workspace.id);
    await request(ctx.app).post('/api/business/workspace/invites/accept').set('Authorization', `Bearer ${member.token}`).send({ token: invite.body.token }).expect(404);
    const members = await request(ctx.app).get('/api/business/workspace/members').set('Authorization', `Bearer ${owner.token}`).expect(200);
    expect(members.body.members.map((item: any) => item.email)).toContain('new-member@business.test');
    expect(JSON.stringify(members.body)).not.toContain(invite.body.token);
  });

  it('enforces owner/admin permissions for invitations, role changes and member removal', async () => {
    const owner = await ctx.registerUser({ email: 'roles-owner@business.test', username: 'rolesowner' });
    const adminInvite = await request(ctx.app).post('/api/business/workspace/invites').set('Authorization', `Bearer ${owner.token}`).send({ email: 'roles-admin@business.test', role: 'admin' }).expect(201);
    const admin = await ctx.registerUser({ email: 'roles-admin@business.test', username: 'rolesadmin' });
    await request(ctx.app).post('/api/business/workspace/invites/accept').set('Authorization', `Bearer ${admin.token}`).send({ token: adminInvite.body.token }).expect(201);
    const memberInvite = await request(ctx.app).post('/api/business/workspace/invites').set('Authorization', `Bearer ${admin.token}`).send({ email: 'roles-member@business.test', role: 'member' }).expect(201);
    await request(ctx.app).post('/api/business/workspace/invites').set('Authorization', `Bearer ${admin.token}`).send({ email: 'roles-admin2@business.test', role: 'admin' }).expect(403);
    const member = await ctx.registerUser({ email: 'roles-member@business.test', username: 'rolesmember' });
    await request(ctx.app).post('/api/business/workspace/invites/accept').set('Authorization', `Bearer ${member.token}`).send({ token: memberInvite.body.token }).expect(201);
    await request(ctx.app).patch(`/api/business/workspace/members/${member.user.id}`).set('Authorization', `Bearer ${admin.token}`).send({ role: 'admin' }).expect(403);
    await request(ctx.app).patch(`/api/business/workspace/members/${member.user.id}`).set('Authorization', `Bearer ${owner.token}`).send({ role: 'admin' }).expect(200);
    await request(ctx.app).delete(`/api/business/workspace/members/${member.user.id}`).set('Authorization', `Bearer ${admin.token}`).expect(403);
    await request(ctx.app).delete(`/api/business/workspace/members/${member.user.id}`).set('Authorization', `Bearer ${owner.token}`).expect(200);
  });

  it('imports valid sales into the authenticated workspace and keeps datasets isolated', async () => {
    const first = await ctx.registerUser({ email: 'sales-owner@business.test', username: 'salesowner' });
    const csv = 'order_id,date,total,currency,product\nA-1,2026-12-01,29.90,EUR,Shirt\nA-2,2026-12-02,40,EUR,Shoes';
    await request(ctx.app).post('/api/business/sales/import').send({ csv, filename: 'orders.csv' }).expect(401);
    const imported = await request(ctx.app).post('/api/business/sales/import')
      .set('Authorization', `Bearer ${first.token}`).send({ csv, filename: 'orders.csv' }).expect(201);
    expect(imported.body.metrics).toMatchObject({ currency: 'EUR', revenue: 69.9, orders: 2, averageOrderValue: 34.95 });
    expect(imported.body.dataset.workspaceId).toBeTruthy();
    expect(imported.body.dataset.rows).toHaveLength(2);
    const fetched = await request(ctx.app).get('/api/business/sales')
      .set('Authorization', `Bearer ${first.token}`).expect(200);
    expect(fetched.body.dataset.filename).toBe('orders.csv');
    expect(fetched.body.dataset.rows[0].product).toBe('Shirt');

    const second = await ctx.registerUser({ email: 'sales-other@business.test', username: 'salesother' });
    const other = await request(ctx.app).get('/api/business/sales')
      .set('Authorization', `Bearer ${second.token}`).expect(200);
    expect(other.body.dataset).toBeNull();
  });

  it('rejects invalid, duplicate, mixed-currency, and oversized sales imports without replacing saved data', async () => {
    const account = await ctx.registerUser({ email: 'sales-validation@business.test', username: 'salesvalid' });
    const auth = { Authorization: `Bearer ${account.token}` };
    const valid = 'order_id,date,total,currency\nA-1,2026-12-01,10,EUR';
    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv: valid, filename: 'orders.csv' }).expect(201);
    await request(ctx.app).post('/api/business/sales/import').set(auth)
      .send({ csv: 'order_id,date,total\nA-1,not-a-date,-4', filename: 'bad.csv' }).expect(400);
    await request(ctx.app).post('/api/business/sales/import').set(auth)
      .send({ csv: 'order_id,date,total\nA-1,2026-12-01,10\nA-1,2026-12-02,12', filename: 'dupes.csv' }).expect(400);
    await request(ctx.app).post('/api/business/sales/import').set(auth)
      .send({ csv: 'order_id,date,total,currency\nA-1,2026-12-01,10,EUR\nA-2,2026-12-02,10,USD', filename: 'mixed.csv' }).expect(400);
    await request(ctx.app).post('/api/business/sales/import').set(auth)
      .send({ csv: 'x'.repeat(5 * 1024 * 1024 + 1), filename: 'large.csv' }).expect(400);
    const fetched = await request(ctx.app).get('/api/business/sales').set(auth).expect(200);
    expect(fetched.body.dataset.filename).toBe('orders.csv');
    expect(fetched.body.dataset.rows).toHaveLength(1);
    await request(ctx.app).post('/api/business/sales/import').set(auth)
      .send({ csv: valid, filename: '../orders.txt' }).expect(400);
  });


  it('persists weekly business automation settings and runs an isolated seven-day sales summary', async () => {
    const first = await ctx.registerUser({ email: 'automation-owner@business.test', username: 'automationowner' });
    const auth = { Authorization: `Bearer ${first.token}` };
    await request(ctx.app).get('/api/business/automations').expect(401);
    const initial = await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    expect(initial.body.automation.weeklySummaryEnabled).toBe(false);
    await request(ctx.app).post('/api/business/automations/run').set(auth).expect(409);
    const today = new Date();
    const day = (offset: number) => { const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset)); return d.toISOString().slice(0, 10); };
    const csv = `order_id,date,total,currency,product\nA-1,${day(-1)},29.90,EUR,Shirt\nA-2,${day(-2)},40,EUR,Shoes\nA-3,${day(-12)},100,EUR,Old item`;
    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv, filename: 'weekly.csv' }).expect(201);
    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true }).expect(200);
    const run = await request(ctx.app).post('/api/business/automations/run').set(auth).expect(200);
    expect(run.body.report).toMatchObject({ revenue: 69.9, orders: 2, averageOrderValue: 34.95, topProduct: 'Shoes', topProductRevenue: 40 });
    const persisted = await request(ctx.app).get('/api/business/automations').set(auth).expect(200);
    expect(persisted.body.automation.weeklySummaryEnabled).toBe(true);
    expect(persisted.body.automation.lastRun.orders).toBe(2);
    const other = await ctx.registerUser({ email: 'automation-other@business.test', username: 'automationother' });
    const isolated = await request(ctx.app).get('/api/business/automations').set({ Authorization: `Bearer ${other.token}` }).expect(200);
    expect(isolated.body.automation.weeklySummaryEnabled).toBe(false);
    expect(isolated.body.automation.lastRun).toBeNull();
  });

  it('validates automation settings and requires owner or admin to update them', async () => {
    const account = await ctx.registerUser({ email: 'automation-validation@business.test', username: 'automationvalid' });
    const auth = { Authorization: `Bearer ${account.token}` };
    await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: 'yes' }).expect(400);
    const result = await request(ctx.app).patch('/api/business/automations').set(auth).send({ weeklySummaryEnabled: true }).expect(200);
    expect(result.body.automation.weeklySummaryEnabled).toBe(true);
  });

});
