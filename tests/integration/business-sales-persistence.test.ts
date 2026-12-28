import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EmberStore } from '../../server/store.ts';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Persistent business sales history', () => {
  let ctx: TestEmberContext;

  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('requires authentication to read or write sales history', async () => {
    await request(ctx.app).get('/api/business/sales').expect(401);
    await request(ctx.app).post('/api/business/sales').send({ source: 'csv', rows: [] }).expect(401);
  });

  it('persists rows per user and does not expose another account\'s sales', async () => {
    const first = await ctx.registerUser();
    const second = await ctx.registerUser();
    const row = {
      orderId: 'ORDER-100',
      amount: 79.9,
      productRevenue: 79.9,
      date: '2026-12-20T12:00:00Z',
      product: 'Casaco',
      quantity: 1,
      status: 'paid',
    };

    await request(ctx.app)
      .post('/api/business/sales')
      .set('Authorization', 'Bearer ' + first.token)
      .send({ source: 'csv', rows: [row] })
      .expect(200);

    const firstRead = await request(ctx.app)
      .get('/api/business/sales')
      .set('Authorization', 'Bearer ' + first.token)
      .expect(200);
    expect(firstRead.body.rows).toHaveLength(1);
    expect(firstRead.body.rows[0]).toMatchObject({ orderId: 'ORDER-100', amount: 79.9, product: 'Casaco' });

    const secondRead = await request(ctx.app)
      .get('/api/business/sales')
      .set('Authorization', 'Bearer ' + second.token)
      .expect(200);
    expect(secondRead.body.rows).toEqual([]);

    expect(ctx.store.flushSync().ok).toBe(true);
    const reloaded = new EmberStore(ctx.tmpDir);
    expect(reloaded.db.businessSales).toHaveLength(1);
    expect(reloaded.db.businessSales[0].userId).toBe(first.user.id);
  });

  it('upserts repeated imports instead of duplicating identical lines', async () => {
    const { token, user } = await ctx.registerUser();
    const row = {
      orderId: 'ORDER-200',
      amount: 120,
      productRevenue: 120,
      date: '2026-12-21',
      product: 'Sweatshirt',
      quantity: 2,
      status: 'paid',
    };
    const send = () => request(ctx.app)
      .post('/api/business/sales')
      .set('Authorization', 'Bearer ' + token)
      .send({ source: 'shopify', rows: [row] })
      .expect(200);

    await send();
    await send();
    expect(ctx.store.db.businessSales.filter(item => item.userId === user.id)).toHaveLength(1);
  });

  it('rejects unsupported sources and oversized imports', async () => {
    const { token } = await ctx.registerUser();
    await request(ctx.app)
      .post('/api/business/sales')
      .set('Authorization', 'Bearer ' + token)
      .send({ source: 'unknown', rows: [{ orderId: '1' }] })
      .expect(400);
    await request(ctx.app)
      .post('/api/business/sales')
      .set('Authorization', 'Bearer ' + token)
      .send({ source: 'csv', rows: Array.from({ length: 5001 }, () => ({})) })
      .expect(400);
  });
});
