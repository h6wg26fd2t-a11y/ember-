import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Business website draft API', () => {
  let ctx: TestEmberContext;

  beforeEach(() => { ctx = createTestEmberServer(); });
  afterEach(async () => { await ctx.close(); });

  it('saves and restores a draft for the authenticated business workspace', async () => {
    const { token, user } = await ctx.registerUser({ email: 'website@ember.test', username: 'website_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    const initial = await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    expect(initial.body.draft).toBeNull();

    const draft = {
      brand: 'North Studio',
      headline: 'Essentials, made to last.',
      products: [{ name: 'Hoodie', description: 'Soft cotton hoodie', price: '79 €' }],
      showContact: true,
    };
    const saved = await request(ctx.app).put('/api/business/website/draft').set(auth).send({ draft }).expect(200);
    expect(saved.body.ok).toBe(true);
    expect(saved.body.updatedAt).toBeTruthy();

    const restored = await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    expect(restored.body.draft).toEqual(draft);
    expect(ctx.store.db.businessWebsiteDrafts).toHaveLength(1);
    expect(ctx.store.db.businessWebsiteDrafts[0].updatedBy).toBe(user.id);
  });

  it('isolates drafts between different business workspaces', async () => {
    const first = await ctx.registerUser({ email: 'website-first@ember.test', username: 'website_first' });
    const second = await ctx.registerUser({ email: 'website-second@ember.test', username: 'website_second' });
    await request(ctx.app).put('/api/business/website/draft')
      .set('Authorization', `Bearer ${first.token}`)
      .send({ draft: { brand: 'Private Brand' } })
      .expect(200);

    const other = await request(ctx.app).get('/api/business/website/draft')
      .set('Authorization', `Bearer ${second.token}`)
      .expect(200);
    expect(other.body.draft).toBeNull();
  });

  it('rejects unauthenticated, malformed and oversized drafts', async () => {
    await request(ctx.app).get('/api/business/website/draft').expect(401);
    const { token } = await ctx.registerUser({ email: 'website-validation@ember.test', username: 'website_validation' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ draft: [] }).expect(400);
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ draft: { brand: 42 } }).expect(400);
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ draft: { products: [{ name: 'x', description: 'y' }] } }).expect(400);
    await request(ctx.app).put('/api/business/website/draft')
      .set(auth)
      .send({ draft: { content: 'x'.repeat(65 * 1024) } })
      .expect(413);
  });
});
