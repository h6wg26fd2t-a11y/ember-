import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Business marketing workspace drafts', () => {
  let ctx: TestEmberContext;
  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('saves and restores a campaign per project without persisting image bytes', async () => {
    const owner = await ctx.registerUser({ email: 'marketing-owner@ember.test', username: 'marketing_owner' });
    const auth = { Authorization: `Bearer ${owner.token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'Loja marketing', description: 'Moda independente', projectType: 'Loja online',
      goalTitle: 'Primeiras vendas', goalTarget: 10, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const draft = {
      product: 'Casaco de lã', audience: 'Pessoas que valorizam design intemporal',
      offer: '', goal: 'sales', platform: 'Instagram e Facebook', tone: 'Premium e direto',
      campaign: { headline: 'Uma peça para durar.', body: 'Design cuidado para o quotidiano.', cta: 'Ver coleção', hashtags: ['#moda'], creativeDirection: 'Editorial minimalista.' },
      videoBrief: { title: 'Vídeo', prompt: 'Story', scenes: [{ time: '0-2s', visual: 'Plano do produto', voice: 'Conhece a coleção.' }] },
      imageDataUrl: 'data:image/png;base64,should-not-be-saved',
    };
    await request(ctx.app).put('/api/business/marketing/draft').set(auth).send({ projectId, draft }).expect(200);
    const restored = await request(ctx.app).get('/api/business/marketing/draft').query({ projectId }).set(auth).expect(200);
    expect(restored.body.draft.product).toBe('Casaco de lã');
    expect(restored.body.draft.campaign).toEqual(draft.campaign);
    expect(restored.body.draft.videoBrief.scenes).toEqual(draft.videoBrief.scenes);
    expect(JSON.stringify(restored.body.draft)).not.toContain('should-not-be-saved');
    expect(ctx.store.db.businessMarketingDrafts).toHaveLength(1);
  });

  it('keeps marketing drafts private to the workspace and restricts writes', async () => {
    const owner = await ctx.registerUser({ email: 'marketing-private-owner@ember.test', username: 'marketing_private_owner' });
    const other = await ctx.registerUser({ email: 'marketing-private-other@ember.test', username: 'marketing_private_other' });
    const ownerAuth = { Authorization: `Bearer ${owner.token}` };
    const otherAuth = { Authorization: `Bearer ${other.token}` };
    await request(ctx.app).put('/api/business/marketing/draft').set(ownerAuth).send({
      draft: { product: 'Informação privada', goal: 'sales' },
    }).expect(200);
    const otherDraft = await request(ctx.app).get('/api/business/marketing/draft').set(otherAuth).expect(200);
    expect(otherDraft.body.draft).toBeNull();
    await request(ctx.app).post('/api/business/ads/copy/generate').set(otherAuth).send({
      brief: { product: 'Produto', goal: 'invalid' },
    }).expect(400);
  });
});
