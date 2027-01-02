import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Store inventory and low-stock controls', () => {
  let ctx: TestEmberContext;
  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('updates both the editor and published catalogue, then blocks orders above available stock', async () => {
    const { token, user } = await ctx.registerUser({ email: 'inventory-owner@ember.test', username: 'inventory_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(auth).send({
      projectName: 'Loja Inventário', description: 'Loja de teste', projectType: 'Loja online',
      goalTitle: 'Gerir stock', goalTarget: 10, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const workspaceId = ctx.store.db.businessWorkspaces.find((item) => item.ownerId === user.id)!.id;
    const now = new Date().toISOString();
    ctx.store.db.businessWebsiteDrafts.push({
      workspaceId, projectId, updatedBy: user.id, updatedAt: now,
      draft: { brand: 'Loja Inventário', products: [{ name: 'Mochila', description: 'Mochila real', price: '30 €', stock: 10 }] },
      publishedSlug: 'loja-inventario',
      publishedHtml: '<!doctype html><html></html>',
      publishedDraft: { brand: 'Loja Inventário', products: [{ name: 'Mochila', description: 'Mochila real', price: '30 €', stock: 10 }] },
      publishedAt: now,
      publishedBy: user.id,
    });

    const updated = await request(ctx.app).patch('/api/business/website/products/0/stock')
      .set(auth).send({ projectId, stock: 3 }).expect(200);
    expect(updated.body.product).toEqual({ name: 'Mochila', stock: 3 });
    expect(updated.body.publishedStockUpdated).toBe(true);
    const record = ctx.store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === 'loja-inventario')!;
    expect((record.draft.products as Array<Record<string, unknown>>)[0].stock).toBe(3);
    expect((record.publishedDraft!.products as Array<Record<string, unknown>>)[0].stock).toBe(3);
    expect(record.publishedHtml).toContain('3 em stock');

    const customer = { name: 'Cliente Teste', email: 'cliente@example.com', phone: '', address: 'Rua de Teste 10', note: '' };
    await request(ctx.app).post('/api/public/sites/loja-inventario/orders')
      .send({ customer, items: [{ productIndex: 0, quantity: 4 }] }).expect(409);
    const accepted = await request(ctx.app).post('/api/public/sites/loja-inventario/orders')
      .send({ customer, items: [{ productIndex: 0, quantity: 2 }] }).expect(201);
    expect(accepted.body.ok).toBe(true);
    expect((record.publishedDraft!.products as Array<Record<string, unknown>>)[0].stock).toBe(1);
    expect((record.draft.products as Array<Record<string, unknown>>)[0].stock).toBe(1);
  });

  it('allows disabling stock tracking and rejects invalid or foreign project updates', async () => {
    const first = await ctx.registerUser({ email: 'inventory-owner-two@ember.test', username: 'inventory_owner_two' });
    const second = await ctx.registerUser({ email: 'inventory-other@ember.test', username: 'inventory_other' });
    const firstAuth = { Authorization: `Bearer ${first.token}` };
    const secondAuth = { Authorization: `Bearer ${second.token}` };
    const onboarding = await request(ctx.app).post('/api/business/onboarding').set(firstAuth).send({
      projectName: 'Loja Stock', description: '', projectType: 'Loja online',
      goalTitle: 'Stock', goalTarget: 5, dueDate: '',
    }).expect(201);
    const projectId = onboarding.body.projects[0].id;
    const workspaceId = ctx.store.db.businessWorkspaces.find((item) => item.ownerId === first.user.id)!.id;
    ctx.store.db.businessWebsiteDrafts.push({
      workspaceId, projectId, updatedBy: first.user.id, updatedAt: new Date().toISOString(),
      draft: { products: [{ name: 'Boné', description: '', price: '15 €', stock: 2 }] },
    });
    await request(ctx.app).patch('/api/business/website/products/0/stock').set(firstAuth)
      .send({ projectId, stock: null }).expect(200);
    const record = ctx.store.db.businessWebsiteDrafts.find((item) => item.workspaceId === workspaceId)!;
    expect((record.draft.products as Array<Record<string, unknown>>)[0].stock).toBeUndefined();
    await request(ctx.app).patch('/api/business/website/products/0/stock').set(firstAuth)
      .send({ projectId, stock: -1 }).expect(400);
    await request(ctx.app).patch('/api/business/website/products/0/stock').set(secondAuth)
      .send({ projectId, stock: 4 }).expect(404);
  });
});
