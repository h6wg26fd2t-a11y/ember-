import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Business ecommerce integrations', () => {
  let ctx: TestEmberContext;
  beforeEach(() => {
    vi.stubEnv('EMBER_INTEGRATION_ENCRYPTION_KEY', 'a'.repeat(64));
    ctx = createTestEmberServer();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await ctx.close();
  });

  it('connects Shopify, never returns its token, and imports paid orders into the workspace', async () => {
    const { token } = await ctx.registerUser({ email: 'shopify-owner@ember.test', username: 'shopify_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (String(body.query || '').includes('EmberConnectionCheck')) {
        return new Response(JSON.stringify({ data: { shop: { name: 'Loja teste' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: { orders: {
        edges: [{ cursor: 'cursor-1', node: {
          id: 'gid://shopify/Order/123', name: '#1001', createdAt: '2026-12-29T10:00:00Z',
          currentTotalPriceSet: { shopMoney: { amount: '49.90', currencyCode: 'EUR' } },
          lineItems: { edges: [{ node: { title: 'T-shirt' } }] },
        } }],
        pageInfo: { hasNextPage: false, endCursor: 'cursor-1' },
      } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mockFetch);

    const connected = await request(ctx.app).post('/api/business/integrations/shopify/connect').set(auth)
      .send({ storeUrl: 'ember-demo.myshopify.com', accessToken: 'shpat_very_secret_test_token' }).expect(200);
    expect(connected.body.integration.provider).toBe('shopify');
    expect(JSON.stringify(connected.body)).not.toContain('shpat_very_secret_test_token');

    const listing = await request(ctx.app).get('/api/business/integrations').set(auth).expect(200);
    expect(listing.body.integrations).toHaveLength(1);
    expect(JSON.stringify(listing.body)).not.toContain('encryptedCredentials');
    expect(JSON.stringify(listing.body)).not.toContain('shpat_very_secret_test_token');

    const synced = await request(ctx.app).post('/api/business/integrations/shopify/sync').set(auth).send({}).expect(200);
    expect(synced.body.imported).toBe(1);
    const sales = await request(ctx.app).get('/api/business/sales').set(auth).expect(200);
    expect(sales.body.dataset.rows[0]).toMatchObject({ orderId: 'shopify-123', total: 49.9, currency: 'EUR', product: 'T-shirt' });
  });

  it('rejects invalid provider domains and missing encryption configuration', async () => {
    const { token } = await ctx.registerUser({ email: 'bad-integration@ember.test', username: 'bad_integration' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).post('/api/business/integrations/shopify/connect').set(auth)
      .send({ storeUrl: 'https://localhost', accessToken: 'shpat_test_token_12345' }).expect(400);
    vi.stubEnv('EMBER_INTEGRATION_ENCRYPTION_KEY', '');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { shop: { name: 'Loja' } } }), { status: 200 })));
    await request(ctx.app).post('/api/business/integrations/shopify/connect').set(auth)
      .send({ storeUrl: 'ember-demo.myshopify.com', accessToken: 'shpat_test_token_12345' }).expect(503);
  });

  it('connects WooCommerce and preserves existing sales when no paid orders are returned', async () => {
    const { token } = await ctx.registerUser({ email: 'woo-owner@ember.test', username: 'woo_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/system_status')) {
        return new Response(JSON.stringify({ environment: { site_url: 'https://store.example' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    await request(ctx.app).post('/api/business/integrations/woocommerce/connect').set(auth)
      .send({ storeUrl: 'https://store.example', consumerKey: 'ck_' + 'a'.repeat(40), consumerSecret: 'cs_' + 'b'.repeat(40) }).expect(200);
    const csv = `order_id,date,total,currency,product\nOLD-CSV-1,${new Date().toISOString()},20,EUR,Produto CSV`;
    await request(ctx.app).post('/api/business/sales/import').set(auth).send({ csv, filename: 'existing.csv' }).expect(201);
    const sync = await request(ctx.app).post('/api/business/integrations/woocommerce/sync').set(auth).send({}).expect(200);
    expect(sync.body.imported).toBe(0);
    expect(sync.body.preservedPreviousDataset).toBe(true);
    const sales = await request(ctx.app).get('/api/business/sales').set(auth).expect(200);
    expect(sales.body.dataset.filename).toBe('existing.csv');
    expect(sales.body.dataset.rows).toHaveLength(1);
  });

  it('keeps store integrations isolated between business workspaces', async () => {
    const first = await ctx.registerUser({ email: 'integration-first@ember.test', username: 'integration_first' });
    const second = await ctx.registerUser({ email: 'integration-second@ember.test', username: 'integration_second' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { shop: { name: 'Loja' } } }), { status: 200 })));
    await request(ctx.app).post('/api/business/integrations/shopify/connect').set({ Authorization: `Bearer ${first.token}` })
      .send({ storeUrl: 'ember-demo.myshopify.com', accessToken: 'shpat_test_token_12345' }).expect(200);
    const isolated = await request(ctx.app).get('/api/business/integrations').set({ Authorization: `Bearer ${second.token}` }).expect(200);
    expect(isolated.body.integrations).toEqual([]);
  });

  it('requires owner or admin permissions to connect or sync a store', async () => {
    const owner = await ctx.registerUser({ email: 'integration-owner@ember.test', username: 'integration_owner' });
    const member = await ctx.registerUser({ email: 'integration-member@ember.test', username: 'integration_member' });
    const invitation = await request(ctx.app).post('/api/business/workspace/invites').set({ Authorization: `Bearer ${owner.token}` })
      .send({ email: 'integration-member@ember.test', role: 'member' }).expect(201);
    await request(ctx.app).post('/api/business/workspace/invites/accept').set({ Authorization: `Bearer ${member.token}` })
      .send({ token: invitation.body.token }).expect(201);
    await request(ctx.app).post('/api/business/integrations/shopify/connect').set({ Authorization: `Bearer ${member.token}` })
      .send({ storeUrl: 'ember-demo.myshopify.com', accessToken: 'shpat_test_token_12345' }).expect(403);
    await request(ctx.app).post('/api/business/integrations/shopify/sync').set({ Authorization: `Bearer ${owner.token}` }).send({}).expect(404);
  });
});
