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
  });

  it('does not create duplicate first projects when onboarding is submitted twice', async () => {
    const { token } = await ctx.registerUser({ email: 'onboarding-repeat@ember.test', username: 'onboarding_repeat' });
    const auth = { Authorization: `Bearer ${token}` };
    const payload = { projectName: 'Projeto inicial', description: '', projectType: 'Marca', goalTitle: 'Primeira meta', goalTarget: 500, dueDate: '' };

    await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload).expect(201);
    const repeated = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload).expect(200);
    expect(repeated.body.projects).toHaveLength(1);
    expect(repeated.body.goals).toHaveLength(1);
    expect(ctx.store.db.businessProjects).toHaveLength(1);
    expect(ctx.store.db.businessGoals).toHaveLength(1);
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
    await request(ctx.app).get('/api/business/onboarding').expect(401);
  });
});
