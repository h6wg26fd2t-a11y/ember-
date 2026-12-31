import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { replyAsBusinessAI } = vi.hoisted(() => ({
  replyAsBusinessAI: vi.fn(async (_input: any) => 'Análise preparada para o projeto selecionado.'),
}));

vi.mock('../../server/businessAi.ts', () => ({
  hasGeminiApiKey: () => true,
  diagnoseGeminiConnection: vi.fn(async () => ({ ok: true, model: 'test-model' })),
  replyAsBusinessAI,
}));

import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('EMBER AI project context and isolation', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer();
    replyAsBusinessAI.mockClear();
    replyAsBusinessAI.mockResolvedValue('Análise preparada para o projeto selecionado.');
  });

  afterEach(async () => { await ctx.close(); });

  async function createTwoProjects() {
    const owner = await ctx.registerUser({ email: 'ai-project-owner@ember.test', username: 'ai_project_owner' });
    const auth = { Authorization: `Bearer ${owner.token}` };
    const payload = (projectName: string) => ({
      projectName,
      description: `Descrição de ${projectName}`,
      projectType: 'Loja online',
      goalTitle: `Objetivo ${projectName}`,
      goalTarget: 500,
      dueDate: '',
    });
    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Loja A')).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Loja B')).expect(201);
    const projectA = first.body.projects[0].id as string;
    const projectB = second.body.projects[1].id as string;
    const workspaceId = ctx.store.db.businessWorkspaces.find((item) => item.ownerId === owner.user.id)!.id;
    const importedAt = new Date().toISOString();
    ctx.store.db.businessSales.push(
      { workspaceId, projectId: projectA, importedBy: owner.user.id, filename: 'a.csv', importedAt, rows: [{ orderId: 'A-1', date: importedAt, total: 25, currency: 'EUR', product: 'Produto A' }] },
      { workspaceId, projectId: projectB, importedBy: owner.user.id, filename: 'b.csv', importedAt, rows: [{ orderId: 'B-1', date: importedAt, total: 90, currency: 'EUR', product: 'Produto B' }] },
    );
    return { owner, auth, projectA, projectB, workspaceId };
  }

  it('sends only the selected project, its goal and its sales to Gemini', async () => {
    const { auth, projectA, projectB, workspaceId } = await createTwoProjects();
    ctx.store.db.businessOrders.push({
      id: 'website-order-1', workspaceId, siteSlug: 'some-site',
      customer: { name: 'Cliente', email: 'client@example.test', phone: '', address: '', note: '' },
      items: [], status: 'pending', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });

    const response = await request(ctx.app)
      .post('/api/business/ai/chat')
      .set(auth)
      .send({ projectId: projectB, messages: [{ role: 'user', content: 'Analisa as minhas vendas.' }] })
      .expect(200);

    expect(response.body.reply).toContain('Análise preparada');
    expect(replyAsBusinessAI).toHaveBeenCalledTimes(1);
    const context = replyAsBusinessAI.mock.calls[0][0];
    expect(context.business.projectName).toBe('Loja B');
    expect(context.business.description).toBe('Descrição de Loja B');
    expect(context.business.goal).toContain('Objetivo Loja B');
    expect(context.sales.revenue).toBe(90);
    expect(context.sales.orders).toBe(1);
    expect(context.sales.topProducts.map((item: { name: string }) => item.name)).toContain('Produto B');
    expect(context.sales.topProducts.map((item: { name: string }) => item.name)).not.toContain('Produto A');
    expect(context.sales.websiteOrders.total).toBe(0);
    expect(context.sales.dataWarnings.join(' ')).toContain('foram excluídas desta análise');
    expect(projectA).not.toBe(projectB);
  });

  it('rejects project IDs that do not belong to the authenticated workspace', async () => {
    const { auth, projectA } = await createTwoProjects();
    const other = await ctx.registerUser({ email: 'ai-project-other@ember.test', username: 'ai_project_other' });
    const response = await request(ctx.app)
      .post('/api/business/ai/chat')
      .set({ Authorization: `Bearer ${other.token}` })
      .send({ projectId: projectA, messages: [{ role: 'user', content: 'Analisa o projeto.' }] })
      .expect(404);

    expect(response.body.error).toContain('não pertence');
    expect(replyAsBusinessAI).not.toHaveBeenCalled();
  });

  it('rejects unknown project IDs instead of silently using another project', async () => {
    const { auth } = await createTwoProjects();
    await request(ctx.app)
      .post('/api/business/ai/chat')
      .set(auth)
      .send({ projectId: 'project-from-another-account', messages: [{ role: 'user', content: 'Analisa o projeto.' }] })
      .expect(404);
    expect(replyAsBusinessAI).not.toHaveBeenCalled();
  });
});
