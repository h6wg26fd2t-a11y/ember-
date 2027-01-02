import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { recommendationMock } = vi.hoisted(() => ({ recommendationMock: vi.fn() }));
vi.mock('../../server/businessAi.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/businessAi.ts')>();
  return { ...actual, generateBusinessActionRecommendation: recommendationMock };
});

import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('EMBER AI business recommendations', () => {
  let ctx: TestEmberContext;
  beforeEach(() => {
    ctx = createTestEmberServer();
    recommendationMock.mockReset();
    recommendationMock.mockResolvedValue({
      title: 'Prepara uma campanha para o produto principal',
      evidence: 'O catálogo tem um produto definido, mas ainda não existe uma campanha guardada.',
      recommendation: 'Cria um rascunho de campanha para apresentar o produto ao público indicado.',
      nextAction: 'Rever a mensagem e o público antes de preparar o rascunho.',
      actionType: 'draft_campaign',
      actionPayload: { task: 'Criar um rascunho de campanha', draftTitle: 'Apresentação do produto', draftBody: 'Conhece o produto e descobre os seus detalhes.', audience: 'Pessoas interessadas na categoria', channel: 'instagram' },
      metric: 'Cliques no link da campanha',
      confidence: 'medium',
    });
  });
  afterEach(async () => { await ctx.close(); });

  it('generates and persists one project-scoped recommendation, then records approval without executing it', async () => {
    const { token, user } = await ctx.registerUser({ email: 'ai-recommendation@ember.test', username: 'ai_recommendation' });
    const auth = { Authorization: `Bearer ${token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'Loja Norte', description: 'Loja de acessórios', projectType: 'Loja online',
      goalTitle: 'Primeiras vendas', goalTarget: 10, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const generated = await request(ctx.app).post('/api/business/ai/recommendation/generate').set(auth).send({ projectId }).expect(200);

    expect(generated.body.recommendation).toMatchObject({
      title: 'Prepara uma campanha para o produto principal',
      actionType: 'draft_campaign',
      status: 'pending',
      confidence: 'medium',
    });
    expect(recommendationMock).toHaveBeenCalledOnce();
    expect(recommendationMock.mock.calls[0][0].business.projectName).toBe('Loja Norte');

    const stored = await request(ctx.app).get('/api/business/automations').query({ projectId }).set(auth).expect(200);
    expect(stored.body.automation.aiRecommendation.id).toBe(generated.body.recommendation.id);
    expect(stored.body.automation.aiRecommendation.status).toBe('pending');

    const approved = await request(ctx.app).patch('/api/business/ai/recommendation/' + generated.body.recommendation.id + '/decision')
      .set(auth).send({ projectId, status: 'approved' }).expect(200);
    expect(approved.body.recommendation.status).toBe('approved');
    expect(approved.body.executed).toBe(false);
    const prepared = await request(ctx.app).patch('/api/business/ai/recommendation/' + generated.body.recommendation.id + '/prepared')
      .set(auth).send({ projectId }).expect(200);
    expect(prepared.body.recommendation.status).toBe('prepared');
    expect(prepared.body.recommendation.preparedAt).toBeTruthy();
    expect(ctx.store.db.businessMarketingDrafts).toHaveLength(0);
    expect(ctx.store.db.businessWebsiteDrafts).toHaveLength(0);

    await request(ctx.app).patch('/api/business/ai/recommendation/' + generated.body.recommendation.id + '/decision')
      .set(auth).send({ projectId, status: 'dismissed' }).expect(409);
    expect(ctx.store.db.businessWorkspaces.find((workspace) => workspace.ownerId === user.id)).toBeTruthy();
  });

  it('isolates recommendations by project and rejects access from another workspace', async () => {
    const first = await ctx.registerUser({ email: 'ai-rec-owner@ember.test', username: 'ai_rec_owner' });
    const second = await ctx.registerUser({ email: 'ai-rec-other@ember.test', username: 'ai_rec_other' });
    const firstAuth = { Authorization: `Bearer ${first.token}` };
    const secondAuth = { Authorization: `Bearer ${second.token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(firstAuth).send({
      projectName: 'Projeto privado', description: 'Descrição', projectType: 'Loja online',
      goalTitle: 'Meta', goalTarget: 5, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const generated = await request(ctx.app).post('/api/business/ai/recommendation/generate').set(firstAuth).send({ projectId }).expect(200);
    await request(ctx.app).post('/api/business/ai/recommendation/generate').set(secondAuth).send({ projectId }).expect(404);
    await request(ctx.app).patch('/api/business/ai/recommendation/' + generated.body.recommendation.id + '/decision')
      .set(secondAuth).send({ projectId, status: 'approved' }).expect(404);
  });

  it('replaces a dismissed recommendation only after an explicit request', async () => {
    const { token } = await ctx.registerUser({ email: 'ai-rec-refresh@ember.test', username: 'ai_rec_refresh' });
    const auth = { Authorization: `Bearer ${token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'Projeto de teste', description: '', projectType: 'Loja online',
      goalTitle: 'Meta', goalTarget: 5, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const first = await request(ctx.app).post('/api/business/ai/recommendation/generate').set(auth).send({ projectId }).expect(200);
    await request(ctx.app).patch('/api/business/ai/recommendation/' + first.body.recommendation.id + '/decision')
      .set(auth).send({ projectId, status: 'dismissed' }).expect(200);
    recommendationMock.mockResolvedValueOnce({
      title: 'Revê a apresentação da loja', evidence: 'O website ainda não foi publicado.',
      recommendation: 'Confirma o conteúdo e prepara a publicação.', nextAction: 'Abre o Website Studio e revê a versão móvel.',
      actionType: 'edit_website_copy', actionPayload: { task: 'Rever título e descrição' },
      metric: 'Website publicado', confidence: 'high',
    });
    const next = await request(ctx.app).post('/api/business/ai/recommendation/generate').set(auth).send({ projectId }).expect(200);
    expect(next.body.recommendation.id).not.toBe(first.body.recommendation.id);
    expect(next.body.recommendation.status).toBe('pending');
  });
});
