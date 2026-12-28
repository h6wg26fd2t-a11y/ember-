import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Shopify read-only integration', () => {
  let ctx: TestEmberContext;
  let previousEncryptionKey: string | undefined;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    previousEncryptionKey = process.env.EMBER_INTEGRATION_ENCRYPTION_KEY;
    process.env.EMBER_INTEGRATION_ENCRYPTION_KEY = 'test-encryption-key-with-at-least-32-characters';
    fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: { shop: { name: 'EMBER Test Shop', myshopifyDomain: 'ember-test.myshopify.com' } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
    vi.unstubAllGlobals();
    if (previousEncryptionKey === undefined) delete process.env.EMBER_INTEGRATION_ENCRYPTION_KEY;
    else process.env.EMBER_INTEGRATION_ENCRYPTION_KEY = previousEncryptionKey;
  });

  it('requires an authenticated user to connect or read Shopify', async () => {
    await request(ctx.app)
      .post('/api/integrations/shopify/connect')
      .send({ shopDomain: 'ember-test.myshopify.com', token: 'shpat_' + 'a'.repeat(40) })
      .expect(401);
    await request(ctx.app).get('/api/integrations/shopify/orders').expect(401);
  });

  it('rejects domains outside myshopify.com before making outbound requests', async () => {
    const { token, user } = await ctx.registerUser();
    await request(ctx.app)
      .post('/api/integrations/shopify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ shopDomain: 'https://127.0.0.1.attacker.example', token: 'shpat_' + 'a'.repeat(40) })
      .expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.store.db.integrations.some(item => item.userId === user.id)).toBe(false);
  });

  it('validates, encrypts, reads orders and disconnects the Shopify store', async () => {
    const { token, user } = await ctx.registerUser();
    const connected = await request(ctx.app)
      .post('/api/integrations/shopify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ shopDomain: 'https://ember-test.myshopify.com/', token: 'shpat_' + 'a'.repeat(40) })
      .expect(200);

    expect(connected.body).toMatchObject({
      connected: true,
      shopDomain: 'ember-test.myshopify.com',
      shopName: 'EMBER Test Shop',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://ember-test.myshopify.com/admin/api/2026-10/graphql.json',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-Shopify-Access-Token': 'shpat_' + 'a'.repeat(40) }),
      }),
    );

    const stored = ctx.store.db.integrations.find(item => item.userId === user.id && item.provider === 'shopify');
    expect(stored).toBeTruthy();
    expect(stored!.encryptedSecret).not.toContain('shpat_');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      data: {
        orders: {
          edges: [{
            node: {
              id: 'gid://shopify/Order/1001',
              name: '#1001',
              createdAt: '2026-12-01T10:00:00Z',
              cancelledAt: null,
              displayFinancialStatus: 'PAID',
              totalPriceSet: { shopMoney: { amount: '59.90', currencyCode: 'EUR' } },
              lineItems: {
                edges: [{
                  node: {
                    title: 'Essential Hoodie',
                    quantity: 2,
                    discountedTotalSet: { shopMoney: { amount: '59.90', currencyCode: 'EUR' } },
                  },
                }],
              },
            },
          }],
        },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const synced = await request(ctx.app)
      .get('/api/integrations/shopify/orders')
      .set('Authorization', 'Bearer ' + token)
      .expect(200);
    expect(synced.body.orders).toEqual([{
      id: 'gid://shopify/Order/1001',
      amount: 59.9,
      currency: 'eur',
      createdAt: '2026-12-01T10:00:00Z',
      status: 'paid',
      products: [{ name: 'Essential Hoodie', quantity: 2, revenue: 59.9 }],
    }]);

    await request(ctx.app)
      .delete('/api/integrations/shopify')
      .set('Authorization', 'Bearer ' + token)
      .expect(200);
    expect(ctx.store.db.integrations.some(item => item.userId === user.id && item.provider === 'shopify')).toBe(false);
  });

  it('does not save a rejected Shopify token', async () => {
    const { token, user } = await ctx.registerUser();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), { status: 401 }));
    await request(ctx.app)
      .post('/api/integrations/shopify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ shopDomain: 'ember-test.myshopify.com', token: 'shpat_' + 'b'.repeat(40) })
      .expect(400);
    expect(ctx.store.db.integrations.some(item => item.userId === user.id)).toBe(false);
  });
});
