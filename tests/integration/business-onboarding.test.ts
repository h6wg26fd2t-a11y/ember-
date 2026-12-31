import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Business first-run onboarding API', () => {
  let ctx: TestEmberContext;

  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('creates a project and its first goal and keeps them in the authenticated workspace', async () => {
    const { token, user } = await ctx.registerUser({ email: 'onboarding@ember.test', username: 'onboarding_owner' });
    const auth = { Authorization: `Bearer ${token}` };

    const initial = await request(ctx.app).get('/api/business/onboarding').set(auth).expect(200);
    expect(initial.body.completed).toBe(false);
    expect(initial.body.projects).toEqual([]);
    expect(initial.body.goals).toEqual([]);

    const created = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'A minha loja',
      description: 'Loja de acessórios',
      projectType: 'Loja online',
      goalTitle: 'Atingir 1.000 € em vendas',
      goalTarget: 1000,
      dueDate: '2027-03-31',
    }).expect(201);

    expect(created.body.completed).toBe(true);
    expect(created.body.projects).toHaveLength(1);
    expect(created.body.goals).toHaveLength(1);
    expect(created.body.projects[0]).toMatchObject({ name: 'A minha loja', description: 'Loja de acessórios', type: 'Loja online', createdBy: user.id });
    expect(created.body.goals[0]).toMatchObject({ title: 'Atingir 1.000 € em vendas', target: 1000, currency: 'EUR', dueDate: '2027-03-31' });

    const restored = await request(ctx.app).get('/api/business/onboarding').set(auth).expect(200);
    expect(restored.body.completed).toBe(true);
    expect(restored.body.projects[0].id).toBe(created.body.projects[0].id);
    expect(restored.body.goals[0].projectId).toBe(created.body.projects[0].id);
    expect(ctx.store.db.businessProjects).toHaveLength(1);
    expect(ctx.store.db.businessGoals).toHaveLength(1);

    // Older workspaces may have a project but lack the completion timestamp.
    const workspace = ctx.store.db.businessWorkspaces.find((item) => item.id === created.body.projects[0].workspaceId);
    if (!workspace) throw new Error('Test workspace not found');
    workspace.onboardingCompletedAt = undefined;
    const legacyRestored = await request(ctx.app).get('/api/business/onboarding').set(auth).expect(200);
    expect(legacyRestored.body.completed).toBe(true);
    expect(legacyRestored.body.projects).toHaveLength(1);
  });

  it('allows creating multiple projects and goals in the same workspace', async () => {
    const { token } = await ctx.registerUser({ email: 'onboarding-repeat@ember.test', username: 'onboarding_repeat' });
    const auth = { Authorization: `Bearer ${token}` };
    const firstPayload = { projectName: 'Projeto inicial', description: '', projectType: 'Marca', goalTitle: 'Primeira meta', goalTarget: 500, dueDate: '' };
    const secondPayload = { projectName: 'Segunda loja', description: 'Nova operação', projectType: 'Loja online', goalTitle: 'Vender 100 unidades', goalTarget: 100, dueDate: '2027-04-30' };

    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(firstPayload).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(secondPayload).expect(201);

    expect(second.body.projects).toHaveLength(2);
    expect(second.body.goals).toHaveLength(2);
    expect(second.body.projects.map((project: { name: string }) => project.name)).toEqual(['Projeto inicial', 'Segunda loja']);
    expect(second.body.goals.map((goal: { projectId: string }) => goal.projectId)).toEqual(
      second.body.projects.map((project: { id: string }) => project.id),
    );
    expect(second.body.projects[0].id).toBe(first.body.projects[0].id);
    expect(ctx.store.db.businessProjects).toHaveLength(2);
    expect(ctx.store.db.businessGoals).toHaveLength(2);

    const restored = await request(ctx.app).get('/api/business/onboarding').set(auth).expect(200);
    expect(restored.body.projects).toHaveLength(2);
    expect(restored.body.goals).toHaveLength(2);
  });

  it('isolates projects and goals between workspaces and validates input', async () => {
    const first = await ctx.registerUser({ email: 'onboarding-first@ember.test', username: 'onboarding_first' });
    const second = await ctx.registerUser({ email: 'onboarding-second@ember.test', username: 'onboarding_second' });
    const payload = { projectName: 'Projeto privado', description: '', projectType: 'Serviço', goalTitle: 'Meta', goalTarget: 250, dueDate: '' };

    await request(ctx.app).post('/api/business/onboarding').set({ Authorization: `Bearer ${first.token}` }).send(payload).expect(201);
    const other = await request(ctx.app).get('/api/business/onboarding').set({ Authorization: `Bearer ${second.token}` }).expect(200);
    expect(other.body.completed).toBe(false);
    expect(other.body.projects).toEqual([]);
    expect(other.body.goals).toEqual([]);

    await request(ctx.app).post('/api/business/onboarding').set({ Authorization: `Bearer ${second.token}` })
      .send({ ...payload, goalTarget: -1 }).expect(400);
    await request(ctx.app).post('/api/business/onboarding').set({ Authorization: `Bearer ${second.token}` })
      .send({ ...payload, dueDate: '2027-02-29' }).expect(400);
    await request(ctx.app).post('/api/business/onboarding').set({ Authorization: `Bearer ${second.token}` })
      .send({ ...payload, dueDate: '2027-04-31' }).expect(400);
    await request(ctx.app).get('/api/business/onboarding').expect(401);
  });

  it('updates project status only inside the authenticated workspace', async () => {
    const first = await ctx.registerUser({ email: 'project-status-owner@ember.test', username: 'project_status_owner' });
    const second = await ctx.registerUser({ email: 'project-status-other@ember.test', username: 'project_status_other' });
    const payload = { projectName: 'Projeto controlado', description: '', projectType: 'Marca', goalTitle: 'Meta', goalTarget: 300, dueDate: '' };
    const created = await request(ctx.app).post('/api/business/onboarding').set({ Authorization: `Bearer ${first.token}` }).send(payload).expect(201);
    const projectId = created.body.projects[0].id;

    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).set({ Authorization: `Bearer ${first.token}` }).send({ status: 'paused' }).expect(200)
      .then((response) => expect(response.body.project.status).toBe('paused'));
    await request(ctx.app).get('/api/business/onboarding').set({ Authorization: `Bearer ${first.token}` }).expect(200)
      .then((response) => expect(response.body.projects[0].status).toBe('paused'));

    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).set({ Authorization: `Bearer ${second.token}` }).send({ status: 'completed' }).expect(404);
    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).set({ Authorization: `Bearer ${first.token}` }).send({ status: 'deleted' }).expect(400);
    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).send({ status: 'completed' }).expect(401);

    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).set({ Authorization: `Bearer ${first.token}` }).send({ status: 'completed' }).expect(200)
      .then((response) => expect(response.body.project.status).toBe('completed'));
    await request(ctx.app).patch(`/api/business/projects/${projectId}/status`).set({ Authorization: `Bearer ${first.token}` }).send({ status: 'active' }).expect(200)
      .then((response) => expect(response.body.project.status).toBe('active'));
  });

  it('exports only the authenticated workspace and excludes integration secrets', async () => {
    const { token, user } = await ctx.registerUser({ email: 'backup-owner@ember.test', username: 'backup_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const workspaceResponse = await request(ctx.app).get('/api/business/workspace').set(auth).expect(200);
    const workspaceId = workspaceResponse.body.workspace.id;
    const other = await ctx.registerUser({ email: 'backup-other@ember.test', username: 'backup_other' });
    const otherWorkspaceResponse = await request(ctx.app).get('/api/business/workspace')
      .set({ Authorization: `Bearer ${other.token}` }).expect(200);
    const otherWorkspaceId = otherWorkspaceResponse.body.workspace.id;

    ctx.store.db.businessSales.push(
      {
        workspaceId, importedBy: user.id, filename: 'sales.csv', importedAt: new Date().toISOString(),
        rows: [{ orderId: 'order-1', date: '2026-12-30', total: 25, currency: 'EUR', product: 'Produto' }],
      },
      {
        workspaceId: otherWorkspaceId, importedBy: other.user.id, filename: 'private-sales.csv', importedAt: new Date().toISOString(),
        rows: [{ orderId: 'private-order', date: '2026-12-30', total: 999, currency: 'EUR', product: 'OTHER_WORKSPACE_PRIVATE_DATA' }],
      },
    );
    ctx.store.db.businessIntegrations.push({
      workspaceId, provider: 'shopify', storeUrl: 'https://example.myshopify.com',
      encryptedCredentials: 'must-not-leak', connectedAt: new Date().toISOString(),
      lastTestedAt: null, lastSyncedAt: null, lastSyncCount: 0,
    });

    await request(ctx.app).get('/api/business/backup').expect(401);
    const response = await request(ctx.app).get('/api/business/backup').set(auth).expect(200);
    expect(response.headers['content-disposition']).toContain('ember-workspace-backup.json');
    expect(response.body.format).toBe('ember-business-workspace-backup');
    expect(response.body.workspace.id).toBe(workspaceId);
    expect(response.body.sales).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('OTHER_WORKSPACE_PRIVATE_DATA');
    expect(response.body.integrations).toHaveLength(1);
    expect(response.body.integrations[0]).not.toHaveProperty('encryptedCredentials');
    expect(JSON.stringify(response.body)).not.toContain('must-not-leak');
    expect(response.body).not.toHaveProperty('sessions');
    expect(response.body).not.toHaveProperty('users');
  });

  it('requires workspace owner or admin permission to export a backup', async () => {
    const { token } = await ctx.registerUser({ email: 'backup-member@ember.test', username: 'backup_member' });
    const auth = { Authorization: `Bearer ${token}` };
    const workspaceResponse = await request(ctx.app).get('/api/business/workspace').set(auth).expect(200);
    const membership = ctx.store.db.businessWorkspaceMembers.find((item) => item.workspaceId === workspaceResponse.body.workspace.id)!;
    membership.role = 'member';
    await request(ctx.app).get('/api/business/backup').set(auth).expect(403);
  });

});
