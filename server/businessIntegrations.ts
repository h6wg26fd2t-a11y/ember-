import crypto from 'node:crypto';

export type StoreProvider = 'shopify' | 'woocommerce';
export type StoreCredentials = { accessToken: string } | { consumerKey: string; consumerSecret: string };
export type NormalizedStoreOrder = { orderId: string; date: string; total: number; currency: string; product?: string };

const MAX_SYNC_ORDERS = 500;
const SHOPIFY_API_VERSION = '2026-10';

function encryptionKey(): Buffer {
  const raw = process.env.EMBER_INTEGRATION_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error('EMBER_INTEGRATION_ENCRYPTION_KEY is not configured.');
  }
  return Buffer.from(raw, 'hex');
}

export function encryptStoreCredentials(credentials: StoreCredentials): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function decryptStoreCredentials(value: string): StoreCredentials {
  const [ivRaw, tagRaw, encryptedRaw, extra] = value.split('.');
  if (!ivRaw || !tagRaw || !encryptedRaw || extra) throw new Error('Stored integration credentials are invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivRaw, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(encryptedRaw, 'base64url')), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plain) as Record<string, unknown>;
  if (typeof parsed.accessToken === 'string') return { accessToken: parsed.accessToken };
  if (typeof parsed.consumerKey === 'string' && typeof parsed.consumerSecret === 'string') {
    return { consumerKey: parsed.consumerKey, consumerSecret: parsed.consumerSecret };
  }
  throw new Error('Stored integration credentials are invalid.');
}

export function normalizeStoreUrl(provider: StoreProvider, raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length > 255) throw new Error('Indica o endereço da loja.');
  let url: URL;
  try { url = new URL(raw.trim().includes('://') ? raw.trim() : 'https://' + raw.trim()); }
  catch { throw new Error('O endereço da loja não é válido.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error('A loja tem de usar HTTPS e um domínio válido.');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '::1') {
    throw new Error('Este endereço de loja não é permitido.');
  }
  if (provider === 'shopify' && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
    throw new Error('Para Shopify, usa o domínio da loja terminado em .myshopify.com.');
  }
  if (provider === 'woocommerce' && (host === 'myshopify.com' || !host.includes('.'))) {
    throw new Error('Indica o domínio HTTPS da tua loja WooCommerce.');
  }
  return 'https://' + host;
}

function safeJson(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

async function fetchJson(url: string, init: RequestInit): Promise<{ data: any; headers: Headers }> {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('A loja recusou as credenciais ou as permissões da integração.');
    if (response.status === 404) throw new Error('Não foi encontrada a API da loja. Confirma o endereço e se a API está ativa.');
    if (response.status === 429) throw new Error('A loja limitou temporariamente os pedidos. Tenta novamente mais tarde.');
    throw new Error('A loja não respondeu corretamente. Tenta novamente mais tarde.');
  }
  return { data: await response.json(), headers: response.headers };
}

export async function testStoreConnection(provider: StoreProvider, storeUrl: string, credentials: StoreCredentials): Promise<void> {
  if (provider === 'shopify') {
    if (!('accessToken' in credentials) || credentials.accessToken.length < 10 || credentials.accessToken.length > 500) {
      throw new Error('O token Shopify não é válido.');
    }
    await fetchJson(`${storeUrl}/admin/api/${SHOPIFY_API_VERSION}/shop.json`, {
      headers: { 'X-Shopify-Access-Token': credentials.accessToken, Accept: 'application/json' },
    });
    return;
  }
  if (!('consumerKey' in credentials) || !/^ck_[a-f0-9]{32,}$/i.test(credentials.consumerKey) ||
      !/^cs_[a-f0-9]{32,}$/i.test(credentials.consumerSecret)) {
    throw new Error('As chaves WooCommerce não têm um formato válido.');
  }
  const auth = Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64');
  await fetchJson(`${storeUrl}/wp-json/wc/v3/system_status`, { headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' } });
}

export async function syncStoreOrders(provider: StoreProvider, storeUrl: string, credentials: StoreCredentials): Promise<NormalizedStoreOrder[]> {
  const rows: NormalizedStoreOrder[] = [];
  if (provider === 'shopify') {
    if (!('accessToken' in credentials)) throw new Error('Credenciais Shopify inválidas.');
    let pageUrl: string | null = `${storeUrl}/admin/api/${SHOPIFY_API_VERSION}/orders.json?status=any&limit=100&order=created_at%20desc&fields=id,name,created_at,total_price,currency,financial_status,line_items`;
    while (pageUrl && rows.length < MAX_SYNC_ORDERS) {
      const result = await fetchJson(pageUrl, { headers: { 'X-Shopify-Access-Token': credentials.accessToken, Accept: 'application/json' } });
      const orders = Array.isArray(result.data?.orders) ? result.data.orders : [];
      for (const raw of orders) {
        const order = safeJson(raw);
        if (order.financial_status !== 'paid' || !Number.isFinite(Number(order.total_price)) || !order.created_at) continue;
        const product = Array.isArray(order.line_items) ? order.line_items.map((item: unknown) => String(safeJson(item).title || '').trim()).filter(Boolean).join(', ').slice(0, 180) : '';
        rows.push({ orderId: `shopify-${String(order.id)}`, date: new Date(order.created_at).toISOString(), total: Number(order.total_price), currency: String(order.currency || 'EUR').toUpperCase(), ...(product ? { product } : {}) });
        if (rows.length >= MAX_SYNC_ORDERS) break;
      }
      const link = result.headers.get('link') || '';
      const next = link.split(',').map(part => part.trim()).find(part => /rel="next"/.test(part));
      const match = next?.match(/<([^>]+)>/);
      pageUrl = match?.[1] || null;
      if (pageUrl && new URL(pageUrl).origin !== storeUrl) throw new Error('A paginação devolveu um endereço externo inesperado.');
    }
  } else {
    if (!('consumerKey' in credentials)) throw new Error('Credenciais WooCommerce inválidas.');
    const auth = Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64');
    for (let page = 1; page <= 5 && rows.length < MAX_SYNC_ORDERS; page++) {
      const url = `${storeUrl}/wp-json/wc/v3/orders?per_page=100&page=${page}&orderby=date&order=desc&status=processing,completed`;
      const result = await fetchJson(url, { headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' } });
      const orders = Array.isArray(result.data) ? result.data : [];
      for (const raw of orders) {
        const order = safeJson(raw);
        if (!['processing', 'completed'].includes(String(order.status)) || !Number.isFinite(Number(order.total)) || !order.date_created) continue;
        const product = Array.isArray(order.line_items) ? order.line_items.map((item: unknown) => String(safeJson(item).name || '').trim()).filter(Boolean).join(', ').slice(0, 180) : '';
        rows.push({ orderId: `woocommerce-${String(order.id)}`, date: new Date(order.date_created).toISOString(), total: Number(order.total), currency: String(order.currency || 'EUR').toUpperCase(), ...(product ? { product } : {}) });
        if (rows.length >= MAX_SYNC_ORDERS) break;
      }
      if (orders.length < 100) break;
    }
  }
  return rows;
}
