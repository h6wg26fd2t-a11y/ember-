import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('EMBER AI persistent conversation history', () => {
  let ctx: TestEmberContext;

  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('restores and clears conversation history for the selected project', async () => {
    const { token } = await ctx.registerUser({ email: 'ai-history@ember.test', username: 'ai_history_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const created = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'Loja de teste',
      description: 'Marca de acessórios',
      projectType: 'Loja online',
      goalTitle: 'Primeiras 20 vendas',
      goalTarget: 20,
      dueDate: '',
    }).expect(201);
    const workspaceId = created.body.projects[0].workspaceId;
    const projectId = created.body.projects[0].id;
    const messages = [
      { role: 'user' as const, content: 'O meu público são estudantes universitários.' },
      { role: 'model' as const, content: 'Vamos orientar a comunicação para esse público.' },
    ];
    ctx.store.db.businessAiConversations.push({
      workspaceId, projectId, messages, updatedAt: new Date().toISOString(),
    });

    const restored = await request(ctx.app).get(`/api/business/ai/history?projectId=${projectId}`).set(auth).expect(200);
    expect(restored.body.messages).toEqual(messages);

    await request(ctx.app).delete(`/api/business/ai/history?projectId=${projectId}`).set(auth).expect(200)
      .then((response) => expect(response.body.ok).toBe(true));
    const cleared = await request(ctx.app).get(`/api/business/ai/history?projectId=${projectId}`).set(auth).expect(200);
    expect(cleared.body.messages).toEqual([]);
    expect(ctx.store.db.businessAiConversations).toHaveLength(0);
  });

  it('does not expose another workspace conversation or accept foreign project IDs', async () => {
    const first = await ctx.registerUser({ email: 'ai-history-first@ember.test', username: 'ai_history_first' });
    const second = await ctx.registerUser({ email: 'ai-history-second@ember.test', username: 'ai_history_second' });
    const authFirst = { Authorization: `Bearer ${first.token}` };
    const authSecond = { Authorization: `Bearer ${second.token}` };
    const created = await request(ctx.app).post('/api/business/onboarding').set(authFirst).send({
      projectName: 'Projeto privado',
      description: '',
      projectType: 'Loja online',
      goalTitle: 'Primeira venda',
      goalTarget: 1,
      dueDate: '',
    }).expect(201);
    const projectId = created.body.projects[0].id;
    const workspaceId = created.body.projects[0].workspaceId;
    ctx.store.db.businessAiConversations.push({
      workspaceId, projectId,
      messages: [{ role: 'user', content: 'Decisão privada do negócio.' }],
      updatedAt: new Date().toISOString(),
    });

    await request(ctx.app).get(`/api/business/ai/history?projectId=${projectId}`).set(authSecond).expect(404);
    await request(ctx.app).delete(`/api/business/ai/history?projectId=${projectId}`).set(authSecond).expect(404);
    await request(ctx.app).get('/api/business/ai/history').expect(401);
    expect(ctx.store.db.businessAiConversations).toHaveLength(1);
  });
});
