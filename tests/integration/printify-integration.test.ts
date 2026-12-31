import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestEmberServer, type TestEmberContext } from '../helpers/testServer.ts';

describe('Printify account integration', () => {
  let ctx: TestEmberContext;
  let previousEncryptionKey: string | undefined;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    previousEncryptionKey = process.env.EMBER_INTEGRATION_ENCRYPTION_KEY;
    process.env.EMBER_INTEGRATION_ENCRYPTION_KEY = 'test-encryption-key-with-at-least-32-characters';
    fetchMock = vi.fn(async () => new Response(JSON.stringify([
      { id: 12345, title: 'EMBER Store', sales_channel: 'API' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    ctx = createTestEmberServer();
  });

  afterEach(async () => {
    await ctx.close();
    vi.unstubAllGlobals();
    if (previousEncryptionKey === undefined) delete process.env.EMBER_INTEGRATION_ENCRYPTION_KEY;
    else process.env.EMBER_INTEGRATION_ENCRYPTION_KEY = previousEncryptionKey;
  });

  it('requires an authenticated user to view or connect integrations', async () => {
    await request(ctx.app).get('/api/integrations').expect(401);
    await request(ctx.app).post('/api/integrations/printify/connect').send({ token: 'a'.repeat(40) }).expect(401);
  });

  it('validates a Printify token, stores it encrypted, lists shops, and disconnects', async () => {
    const { token, user } = await ctx.registerUser();
    const connected = await request(ctx.app)
      .post('/api/integrations/printify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ token: 'printify-personal-access-token-123456789' })
      .expect(200);

    expect(connected.body.connected).toBe(true);
    expect(connected.body.shops).toEqual([{ id: '12345', title: 'EMBER Store', salesChannel: 'API' }]);
    expect(fetchMock).toHaveBeenCalledWith('https://api.printify.com/v1/shops.json', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer printify-personal-access-token-123456789' }),
    }));

    const stored = ctx.store.db.integrations.find(item => item.userId === user.id && item.provider === 'printify');
    expect(stored).toBeTruthy();
    expect(stored!.encryptedSecret).not.toContain('printify-personal-access-token-123456789');

    await request(ctx.app)
      .get('/api/integrations/printify/shops')
      .set('Authorization', 'Bearer ' + token)
      .expect(200);

    await request(ctx.app)
      .delete('/api/integrations/printify')
      .set('Authorization', 'Bearer ' + token)
      .expect(200);
    expect(ctx.store.db.integrations.some(item => item.userId === user.id && item.provider === 'printify')).toBe(false);
  });

  it('does not save a rejected Printify token', async () => {
    const { token, user } = await ctx.registerUser();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }));
    await request(ctx.app)
      .post('/api/integrations/printify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ token: 'invalid-printify-token-123456789' })
      .expect(400);
    expect(ctx.store.db.integrations.some(item => item.userId === user.id)).toBe(false);
  });

  it('connects Stripe with a restricted read-only key and encrypts the credential', async () => {
    const { token, user } = await ctx.registerUser();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      livemode: false,
      available: [{ currency: 'eur', amount: 1000 }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const response = await request(ctx.app)
      .post('/api/integrations/stripe/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ key: 'rk_test_' + 'a'.repeat(40) })
      .expect(200);
    expect(response.body.connected).toBe(true);
    expect(response.body.mode).toBe('test');
    const stored = ctx.store.db.integrations.find(item => item.userId === user.id && item.provider === 'stripe');
    expect(stored).toBeTruthy();
    expect(stored!.encryptedSecret).not.toContain('rk_test_');
  });

  it('rejects insecure or local WooCommerce URLs before making outbound requests', async () => {
    const { token, user } = await ctx.registerUser();
    await request(ctx.app)
      .post('/api/integrations/woocommerce/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ storeUrl: 'http://127.0.0.1', consumerKey: 'ck_' + 'a'.repeat(30), consumerSecret: 'cs_' + 'b'.repeat(30) })
      .expect(400);
    await request(ctx.app)
      .post('/api/integrations/woocommerce/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ storeUrl: 'https://localhost', consumerKey: 'ck_' + 'a'.repeat(30), consumerSecret: 'cs_' + 'b'.repeat(30) })
      .expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.store.db.integrations.some(item => item.userId === user.id)).toBe(false);
  });

  it('refuses to store credentials when the encryption key is missing', async () => {
    const { token } = await ctx.registerUser();
    delete process.env.EMBER_INTEGRATION_ENCRYPTION_KEY;
    await request(ctx.app)
      .post('/api/integrations/printify/connect')
      .set('Authorization', 'Bearer ' + token)
      .send({ token: 'printify-personal-access-token-123456789' })
      .expect(503);
  });
});
