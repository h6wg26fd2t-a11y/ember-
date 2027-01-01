import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Private founder Business entitlement', () => {
  let ctx: TestEmberContext;

  beforeEach(() => {
    vi.stubEnv('EMBER_FOUNDER_EMAIL', 'cabralfrancisco499@gmail.com');
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await ctx.close();
  });

  it('grants permanent Business access only to the configured account, case-insensitively', async () => {
    const founder = await ctx.registerUser({
      email: 'CabralFrancisco499@gmail.com',
      username: 'ember_founder',
    });
    const other = await ctx.registerUser({
      email: 'someone-else@ember.test',
      username: 'other_account',
    });

    const founderConfig = await request(ctx.app)
      .get('/api/billing/paypal/config')
      .set({ Authorization: `Bearer ${founder.token}` })
      .expect(200);

    expect(founderConfig.body).toMatchObject({
      currentPlan: 'business',
      subscriptionStatus: 'FOUNDER',
      founderAccess: true,
    });

    const otherConfig = await request(ctx.app)
      .get('/api/billing/paypal/config')
      .set({ Authorization: `Bearer ${other.token}` })
      .expect(200);

    expect(otherConfig.body).toMatchObject({
      currentPlan: 'free',
      subscriptionStatus: null,
      founderAccess: false,
    });
  });

  it('does not send the founder through paid PayPal checkout', async () => {
    const founder = await ctx.registerUser({
      email: 'cabralfrancisco499@gmail.com',
      username: 'founder_checkout',
    });

    await request(ctx.app)
      .post('/api/billing/paypal/create')
      .set({ Authorization: `Bearer ${founder.token}` })
      .send({ plan: 'business' })
      .expect(409)
      .then((response) => {
        expect(response.body.error).toContain('acesso permanente');
      });
  });

  it('does not grant founder access when the environment setting is absent', async () => {
    vi.stubEnv('EMBER_FOUNDER_EMAIL', '');
    const user = await ctx.registerUser({
      email: 'cabralfrancisco499@gmail.com',
      username: 'founder_without_config',
    });

    const config = await request(ctx.app)
      .get('/api/billing/paypal/config')
      .set({ Authorization: `Bearer ${user.token}` })
      .expect(200);

    expect(config.body).toMatchObject({
      currentPlan: 'free',
      subscriptionStatus: null,
      founderAccess: false,
    });
  });
});
