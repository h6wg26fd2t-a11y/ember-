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

  it('keeps website drafts and published sites separate for projects in one workspace', async () => {
    const { token } = await ctx.registerUser({ email: 'website-projects@ember.test', username: 'website_projects' });
    const auth = { Authorization: `Bearer ${token}` };
    const payload = (projectName: string) => ({ projectName, description: '', projectType: 'Loja online', goalTitle: 'Meta', goalTarget: 100, dueDate: '' });
    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto Web A')).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto Web B')).expect(201);
    const projectA = first.body.projects[0].id;
    const projectB = second.body.projects[1].id;

    const draftA = { brand: 'Marca A', headline: 'Website A', products: [] };
    const draftB = { brand: 'Marca B', headline: 'Website B', products: [] };
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ projectId: projectA, draft: draftA }).expect(200);
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ projectId: projectB, draft: draftB }).expect(200);

    const restoredA = await request(ctx.app).get('/api/business/website/draft').query({ projectId: projectA }).set(auth).expect(200);
    const restoredB = await request(ctx.app).get('/api/business/website/draft').query({ projectId: projectB }).set(auth).expect(200);
    expect(restoredA.body.draft).toEqual(draftA);
    expect(restoredB.body.draft).toEqual(draftB);
    expect(ctx.store.db.businessWebsiteDrafts.filter((item) => item.projectId === projectA)).toHaveLength(1);
    expect(ctx.store.db.businessWebsiteDrafts.filter((item) => item.projectId === projectB)).toHaveLength(1);

    const publishedA = await request(ctx.app).post('/api/business/website/publish').set(auth).send({ projectId: projectA, draft: draftA }).expect(200);
    const publishedB = await request(ctx.app).post('/api/business/website/publish').set(auth).send({ projectId: projectB, draft: draftB }).expect(200);
    expect(publishedA.body.slug).not.toBe(publishedB.body.slug);
    const siteA = await request(ctx.app).get(publishedA.body.url).expect(200);
    const siteB = await request(ctx.app).get(publishedB.body.url).expect(200);
    expect(siteA.text).toContain('Website A');
    expect(siteA.text).not.toContain('Website B');
    expect(siteB.text).toContain('Website B');
    expect(siteB.text).not.toContain('Website A');

    await request(ctx.app).get('/api/business/website/draft').query({ projectId: 'not-this-workspaces-project' }).set(auth).expect(404);
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ projectId: 'not-this-workspaces-project', draft: draftA }).expect(404);
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({ projectId: 'not-this-workspaces-project', draft: draftA }).expect(404);
  });

  it('keeps legacy workspace-level website drafts with the primary project', async () => {
    const { token, user } = await ctx.registerUser({ email: 'website-legacy@ember.test', username: 'website_legacy' });
    const auth = { Authorization: `Bearer ${token}` };
    const payload = (projectName: string) => ({ projectName, description: '', projectType: 'Loja online', goalTitle: 'Meta', goalTarget: 100, dueDate: '' });
    const first = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto Principal')).expect(201);
    const second = await request(ctx.app).post('/api/business/onboarding').set(auth).send(payload('Projeto Secundário')).expect(201);
    const projectA = first.body.projects[0].id;
    const projectB = second.body.projects[1].id;
    const workspaceId = ctx.store.db.businessWorkspaces.find((item) => item.ownerId === user.id)!.id;
    const legacyDraft = { brand: 'Marca antiga', headline: 'Website legado' };
    ctx.store.db.businessWebsiteDrafts.push({
      workspaceId, updatedBy: user.id, updatedAt: new Date().toISOString(), draft: legacyDraft,
      publishedSlug: 'legacy-website', publishedHtml: '<!doctype html><html><body>Versão publicada antiga</body></html>', publishedAt: new Date().toISOString(),
    });

    const primary = await request(ctx.app).get('/api/business/website/draft').query({ projectId: projectA }).set(auth).expect(200);
    const secondary = await request(ctx.app).get('/api/business/website/draft').query({ projectId: projectB }).set(auth).expect(200);
    expect(primary.body.draft).toEqual(legacyDraft);
    expect(secondary.body.draft).toBeNull();

    const updatedDraft = { ...legacyDraft, headline: 'Website atualizado' };
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ projectId: projectA, draft: updatedDraft }).expect(200);
    expect(ctx.store.db.businessWebsiteDrafts).toHaveLength(1);
    expect(ctx.store.db.businessWebsiteDrafts[0].projectId).toBe(projectA);
    expect(ctx.store.db.businessWebsiteDrafts[0].draft).toEqual(updatedDraft);
    const oldPublishedSite = await request(ctx.app).get('/site/legacy-website').expect(200);
    expect(oldPublishedSite.text).toContain('Versão publicada antiga');
    expect(oldPublishedSite.text).not.toContain('Website atualizado');
  });

  it('records public orders using product details from the published catalogue', async () => {
    const { token } = await ctx.registerUser({ email: 'public-order@ember.test', username: 'public_order_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    const draft = {
      brand: 'North Studio',
      headline: 'Essentials, made to last.',
      products: [{ name: 'Hoodie', description: 'Soft cotton hoodie', price: '79 €' }],
      showContact: true,
    };
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft }).expect(200);
    const published = ctx.store.db.businessWebsiteDrafts[0];
    expect(published.publishedSlug).toBeTruthy();

    const submitted = await request(ctx.app)
      .post(`/api/public/sites/${published.publishedSlug}/orders`)
      .send({
        customer: { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12, Ponta Delgada' },
        items: [{ productIndex: 0, quantity: 2 }],
      })
      .expect(201);

    expect(submitted.body.ok).toBe(true);
    expect(ctx.store.db.businessOrders).toHaveLength(1);
    expect(ctx.store.db.businessOrders[0]).toMatchObject({
      workspaceId: published.workspaceId,
      siteSlug: published.publishedSlug,
      customer: { name: 'Cliente Teste', email: 'cliente@example.com' },
      items: [{ productName: 'Hoodie', quantity: 2, priceLabel: '79 €' }],
      status: 'pending',
    });
    const listed = await request(ctx.app).get('/api/business/orders').set(auth).expect(200);
    expect(listed.body.orders).toHaveLength(1);
  });



  it('uses the published catalogue and prevents overselling tracked stock', async () => {
    const { token } = await ctx.registerUser({ email: 'inventory-stock@ember.test', username: 'inventory_stock' });
    const auth = { Authorization: `Bearer ${token}` };
    const published = await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: {
        brand: 'Inventory Store',
        products: [{ name: 'Hoodie', description: 'Soft cotton', price: '79 €', stock: 2 }],
      },
    }).expect(200);
    const slug = published.body.slug as string;

    // A newer unpublished draft must not change what customers can order.
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({
      draft: { brand: 'Inventory Store', products: [{ name: 'Hoodie', description: 'Soft cotton', price: '79 €', stock: 20 }] },
    }).expect(200);

    const customer = { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12, Ponta Delgada' };
    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer, items: [{ productIndex: 0, quantity: 3 }],
    }).expect(409);

    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer, items: [{ productIndex: 0, quantity: 2 }],
    }).expect(201);

    const record = ctx.store.db.businessWebsiteDrafts.find((item) => item.publishedSlug === slug)!;
    expect((record.publishedDraft!.products as Array<{ stock: number }>)[0].stock).toBe(0);
    expect((record.draft.products as Array<{ stock: number }>)[0].stock).toBe(0);
    const publicPage = await request(ctx.app).get(`/site/${slug}`).expect(200);
    expect(publicPage.text).toContain('Esgotado');
    expect(publicPage.text).toContain('disabled');

    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer, items: [{ productIndex: 0, quantity: 1 }],
    }).expect(409);
    expect(ctx.store.db.businessOrders).toHaveLength(1);
  });

  it('rejects invalid product stock values in website drafts', async () => {
    const { token } = await ctx.registerUser({ email: 'inventory-invalid@ember.test', username: 'inventory_invalid' });
    await request(ctx.app).put('/api/business/website/draft').set('Authorization', `Bearer ${token}`).send({
      draft: { brand: 'Invalid Stock', products: [{ name: 'Item', description: '', price: '10 €', stock: -1 }] },
    }).expect(400);
    await request(ctx.app).put('/api/business/website/draft').set('Authorization', `Bearer ${token}`).send({
      draft: { brand: 'Invalid Stock', products: [{ name: 'Item', description: '', price: '10 €', stock: 1.5 }] },
    }).expect(400);
  });

  it('publishes the AI customer support widget and validates public chat input', async () => {
    const { token } = await ctx.registerUser({ email: 'store-support@ember.test', username: 'store_support' });
    const auth = { Authorization: `Bearer ${token}` };
    const published = await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: {
        brand: 'North Studio',
        category: 'Moda',
        headline: 'Essentials, made to last.',
        description: 'Peças essenciais para todos os dias.',
        offer: 'Roupa minimalista.',
        email: 'apoio@northstudio.test',
        supportEnabled: true,
        products: [{ name: 'Hoodie', description: 'Algodão macio', price: '79 €' }],
      },
    }).expect(200);

    const page = await request(ctx.app).get(published.body.url).expect(200);
    expect(page.text).toContain('ember-support-launcher');
    expect(page.text).toContain('Falar com a loja');
    expect(page.text).toContain('/api/public/sites/');

    await request(ctx.app).post(`/api/public/sites/${published.body.slug}/support`)
      .send({ messages: [] }).expect(400);
    await request(ctx.app).post(`/api/public/sites/${published.body.slug}/support`)
      .send({ messages: [{ role: 'model', content: 'Olá' }] }).expect(400);
    await request(ctx.app).post(`/api/public/sites/${published.body.slug}/support`)
      .send({ messages: [{ role: 'user', content: 'x'.repeat(1001) }] }).expect(400);
  });

  it('keeps the public AI support endpoint disabled when the store owner turns it off', async () => {
    const { token } = await ctx.registerUser({ email: 'store-support-off@ember.test', username: 'store_support_off' });
    const auth = { Authorization: `Bearer ${token}` };
    const published = await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: { brand: 'Quiet Store', supportEnabled: false, products: [] },
    }).expect(200);

    const page = await request(ctx.app).get(published.body.url).expect(200);
    expect(page.text).not.toContain('ember-support-launcher');
    await request(ctx.app).post(`/api/public/sites/${published.body.slug}/support`)
      .send({ messages: [{ role: 'user', content: 'Olá' }] }).expect(404);
  });

  it('rejects public orders with invalid products or quantities', async () => {
    const { token } = await ctx.registerUser({ email: 'invalid-order@ember.test', username: 'invalid_order_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: { brand: 'North Studio', products: [{ name: 'Hoodie', price: '79 €' }] },
    }).expect(200);
    const slug = ctx.store.db.businessWebsiteDrafts[0].publishedSlug;
    const customer = { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12' };
    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer, items: [{ productIndex: 5, quantity: 1 }],
    }).expect(400);
    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer, items: [{ productIndex: 0, quantity: 21 }],
    }).expect(400);
    expect(ctx.store.db.businessOrders).toHaveLength(0);
  });

  it('rejects public orders with invalid customer details', async () => {
    const { token } = await ctx.registerUser({ email: 'invalid-customer@ember.test', username: 'invalid_customer_owner' });
    const auth = { Authorization: `Bearer ${token}` };
    await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: { brand: 'Customer Store', products: [{ name: 'Item', price: '10 €' }] },
    }).expect(200);
    const slug = ctx.store.db.businessWebsiteDrafts[0].publishedSlug;
    const validCustomer = { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12' };
    for (const customer of [
      { ...validCustomer, email: 'email-invalido' },
      { ...validCustomer, name: 'A' },
      { ...validCustomer, address: 'Rua' },
    ]) {
      await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
        customer, items: [{ productIndex: 0, quantity: 1 }],
      }).expect(400);
    }
    expect(ctx.store.db.businessOrders).toHaveLength(0);
  });

  it('rejects invalid order status updates without changing the order', async () => {
    const owner = await ctx.registerUser({ email: 'order-status-owner@ember.test', username: 'order_status_owner' });
    const auth = { Authorization: `Bearer ${owner.token}` };
    await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({
      draft: { brand: 'Status Store', products: [{ name: 'Item', price: '10 €' }] },
    }).expect(200);
    const slug = ctx.store.db.businessWebsiteDrafts[0].publishedSlug;
    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer: { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12' },
      items: [{ productIndex: 0, quantity: 1 }],
    }).expect(201);
    const orderId = ctx.store.db.businessOrders[0].id;

    await request(ctx.app).patch(`/api/business/orders/${orderId}/status`)
      .set(auth).send({ status: 'paid' }).expect(400);
    expect(ctx.store.db.businessOrders[0].status).toBe('pending');
  });

  it('keeps public orders private to their business workspace', async () => {
    const owner = await ctx.registerUser({ email: 'order-private-owner@ember.test', username: 'order_private_owner' });
    const other = await ctx.registerUser({ email: 'order-private-other@ember.test', username: 'order_private_other' });
    const ownerAuth = { Authorization: `Bearer ${owner.token}` };
    const otherAuth = { Authorization: `Bearer ${other.token}` };
    await request(ctx.app).get('/api/business/website/draft').set(ownerAuth).expect(200);
    await request(ctx.app).post('/api/business/website/publish').set(ownerAuth).send({
      draft: { brand: 'Private Store', products: [{ name: 'Item', price: '10 €' }] },
    }).expect(200);
    const slug = ctx.store.db.businessWebsiteDrafts[0].publishedSlug;
    await request(ctx.app).post(`/api/public/sites/${slug}/orders`).send({
      customer: { name: 'Cliente Teste', email: 'cliente@example.com', address: 'Rua Central 12' },
      items: [{ productIndex: 0, quantity: 1 }],
    }).expect(201);
    const orderId = ctx.store.db.businessOrders[0].id;

    const otherOrders = await request(ctx.app).get('/api/business/orders').set(otherAuth).expect(200);
    expect(otherOrders.body.orders).toHaveLength(0);
    await request(ctx.app).patch(`/api/business/orders/${orderId}/status`)
      .set(otherAuth).send({ status: 'completed' }).expect(404);
    expect(ctx.store.db.businessOrders[0].status).toBe('pending');
  });

  it('rate limits repeated website publishing for the same owner', async () => {
    const { token } = await ctx.registerUser({ email: 'website-publish-limit@ember.test', username: 'website_publish_limit' });
    const auth = { Authorization: `Bearer ${token}` };
    const draft = { brand: 'Rate Limited Studio', headline: 'A simple website.' };

    for (let attempt = 0; attempt < 6; attempt++) {
      await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft }).expect(200);
    }
    const limited = await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft }).expect(429);
    expect(limited.body.error).toContain('15 minutos');
    expect(ctx.store.db.businessWebsiteDrafts).toHaveLength(1);
  });

  it('publishes uploaded images publicly only for the published website snapshot', async () => {
    const owner = await ctx.registerUser({ email: 'website-assets-owner@ember.test', username: 'website_assets_owner' });
    const other = await ctx.registerUser({ email: 'website-assets-other@ember.test', username: 'website_assets_other' });
    const auth = { Authorization: `Bearer ${owner.token}` };
    const otherAuth = { Authorization: `Bearer ${other.token}` };
    await request(ctx.app).get('/api/business/website/draft').set(auth).expect(200);
    const imageBytes = Buffer.from('ember-public-image-test');
    const uploaded = await request(ctx.app).post('/api/upload').set(auth).send({
      name: 'marca.png', mimeType: 'image/png', dataBase64: imageBytes.toString('base64'),
    }).expect(201);
    const imageUrl = uploaded.body.attachment.url as string;
    const filename = imageUrl.split('/').pop() as string;
    const draft = { brand: 'Marca com imagem', headline: 'Imagem publicada', heroImageUrl: imageUrl, products: [{ name: 'Produto', description: 'Descrição do produto', price: '10 €', imageUrl }] };
    const published = await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft }).expect(200);
    const publicPage = await request(ctx.app).get(published.body.url).expect(200);
    expect(publicPage.text).toContain(`/site/${published.body.slug}/assets/${filename}`);
    expect(publicPage.text).toContain(`<link rel="canonical" href="https://ember-business-app.onrender.com/site/${published.body.slug}">`);
    expect(publicPage.text).toContain(`<meta property="og:url" content="https://ember-business-app.onrender.com/site/${published.body.slug}">`);
    expect(publicPage.text).toContain(`<meta property="og:image" content="https://ember-business-app.onrender.com/site/${published.body.slug}/assets/${filename}">`);
    expect(publicPage.text).not.toContain(imageUrl);

    const publicImage = await request(ctx.app).get(`/site/${published.body.slug}/assets/${filename}`)
      .expect(200).expect('Content-Type', /image\/png/);
    expect(publicImage.body).toEqual(imageBytes);

    const otherUpload = await request(ctx.app).post('/api/upload').set(otherAuth).send({
      name: 'privado.png', mimeType: 'image/png', dataBase64: Buffer.from('private-image').toString('base64'),
    }).expect(201);
    const privateFilename = (otherUpload.body.attachment.url as string).split('/').pop() as string;
    await request(ctx.app).get(`/site/${published.body.slug}/assets/${privateFilename}`).expect(404);

    const changedDraft = { ...draft, headline: 'Alteração ainda não publicada', heroImageUrl: otherUpload.body.attachment.url };
    await request(ctx.app).put('/api/business/website/draft').set(auth).send({ draft: changedDraft }).expect(200);
    await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft: changedDraft }).expect(400);
    const unchangedPage = await request(ctx.app).get(published.body.url).expect(200);
    expect(unchangedPage.text).toContain('Imagem publicada');
    expect(unchangedPage.text).not.toContain('Alteração ainda não publicada');
    await request(ctx.app).get(`/site/${published.body.slug}/assets/${privateFilename}`).expect(404);
  });

  it('serves a robots file and sitemap using the configured public origin', async () => {
    const { token } = await ctx.registerUser({ email: 'website-seo@ember.test', username: 'website_seo' });
    const auth = { Authorization: `Bearer ${token}` };
    const draft = { brand: 'Marca SEO', headline: 'Descobre a marca', description: 'Descrição SEO', seoTitle: 'Marca SEO | Loja', seoDescription: 'Uma descrição clara para motores de pesquisa.' };
    const published = await request(ctx.app).post('/api/business/website/publish').set(auth).send({ draft }).expect(200);

    const robots = await request(ctx.app).get('/robots.txt').expect(200).expect('Content-Type', /text\/plain/);
    expect(robots.text).toContain('Sitemap: https://ember-business-app.onrender.com/sitemap.xml');
    expect(robots.text).toContain('Disallow: /api/');

    const sitemap = await request(ctx.app).get('/sitemap.xml').expect(200).expect('Content-Type', /application\/xml/);
    expect(sitemap.text).toContain(`https://ember-business-app.onrender.com/site/${published.body.slug}`);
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
