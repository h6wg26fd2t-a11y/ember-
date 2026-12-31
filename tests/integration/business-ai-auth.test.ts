import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Protected EMBER business integrations and AI routes', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('requires an authenticated session for AI website generation', async () => {
    await request(ctx.app)
      .post('/api/website/generate')
      .send({ prompt: 'Create a premium online store for a small clothing brand.' })
      .expect(401);
  });

  it('requires an authenticated session for sales analysis', async () => {
    await request(ctx.app)
      .post('/api/business/analyze')
      .send({ business: 'Test shop', orders: 10, revenue: 500, averageOrder: 50, products: [] })
      .expect(401);
  });

  it('requires an authenticated session for Shopify connection and order reads', async () => {
    await request(ctx.app)
      .post('/api/integrations/shopify/connect')
      .send({ shopDomain: 'example.myshopify.com', token: 'shpat_12345678901234567890' })
      .expect(401);

    await request(ctx.app)
      .get('/api/integrations/shopify/orders')
      .expect(401);
  });
});
