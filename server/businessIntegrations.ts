import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import { isIP } from 'node:net';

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
  if (!host || isIP(host) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid')) {
    throw new Error('Este endereço de loja não é permitido.');
  }
  if (provider === 'shopify') {
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host) || url.pathname !== '/') {
      throw new Error('Para Shopify, usa o domínio da loja terminado em .myshopify.com.');
    }
    return 'https://' + host;
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  return 'https://' + host + pathname;
}

export function isPublicIntegrationIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const [a,b,c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113));
  }
  if (family === 6) {
    const value = address.toLowerCase();
    if (value.startsWith('::ffff:')) return isPublicIntegrationIp(value.slice(7));
    return value.startsWith('2') && !value.startsWith('2001:db8:');
  }
  return false;
}

async function fetchPublicHttpsJson(url: string, init: RequestInit): Promise<{ data: any; headers: Headers }> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw new Error('O destino da integração não é permitido.');
  }
  const resolved = await dnsLookup(parsed.hostname, { all: true, verbatim: true });
  if (!resolved.length || resolved.some(item => !isPublicIntegrationIp(item.address))) {
    throw new Error('O domínio da loja resolve para um endereço de rede não permitido.');
  }
  const pinned = resolved[0];
  const headers: Record<string, string> = {};
  if (init.headers instanceof Headers) init.headers.forEach((value, key) => { headers[key] = value; });
  else if (Array.isArray(init.headers)) for (const [key,value] of init.headers) headers[key] = value;
  else if (init.headers) Object.assign(headers, init.headers);
  const body = typeof init.body === 'string' ? init.body : undefined;
  return new Promise((resolve, reject) => {
    const request = https.request(parsed, {
      method: init.method || 'GET',
      headers,
      servername: parsed.hostname,
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', chunk => {
        size += Buffer.byteLength(chunk);
        if (size > 2 * 1024 * 1024) request.destroy(new Error('A resposta da loja excede o limite permitido.'));
        else chunks.push(Buffer.from(chunk));
      });
      response.on('end', () => {
        const status = response.statusCode || 0;
        if (status === 401 || status === 403) return reject(new Error('A loja recusou as credenciais ou as permissões da integração.'));
        if (status === 404) return reject(new Error('Não foi encontrada a API da loja. Confirma o endereço e se a API está ativa.'));
        if (status === 429) return reject(new Error('A loja limitou temporariamente os pedidos. Tenta novamente mais tarde.'));
        if (status < 200 || status >= 300) return reject(new Error('A loja não respondeu corretamente. Tenta novamente mais tarde.'));
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve({ data, headers: new Headers() });
        } catch { reject(new Error('A loja devolveu uma resposta inválida.')); }
      });
    });
    request.setTimeout(15_000, () => request.destroy(new Error('A ligação à loja excedeu o tempo limite.')));
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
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
  if (provider === 'woocommerce') {
    if (!('consumerKey' in credentials) || !/^ck_[a-f0-9]{32,}$/i.test(credentials.consumerKey) ||
        !/^cs_[a-f0-9]{32,}$/i.test(credentials.consumerSecret)) {
      throw new Error('As chaves WooCommerce não têm um formato válido.');
    }
    const auth = Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64');
    const result = await fetchPublicHttpsJson(`${storeUrl}/wp-json/wc/v3/orders?per_page=1&status=processing,completed&_fields=id`, {
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
    });
    if (!Array.isArray(result.data)) throw new Error('A API WooCommerce não devolveu uma lista de encomendas.');
    return;
  }
  if (provider === 'shopify') {
    if (!('accessToken' in credentials) || credentials.accessToken.length < 10 || credentials.accessToken.length > 500) {
      throw new Error('O token Shopify não é válido.');
    }
    const result = await fetchJson(`${storeUrl}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': credentials.accessToken, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: 'query EmberConnectionCheck { shop { name } }' }),
    });
    if (Array.isArray(result.data?.errors) && result.data.errors.length) throw new Error('A Shopify não autorizou o acesso à API. Confirma o token e os âmbitos da aplicação.');
    if (!result.data?.data?.shop?.name) throw new Error('A Shopify não devolveu os dados da loja.');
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
    let cursor: string | null = null;
    let hasNextPage = true;
    const query = `query EmberPaidOrders($after: String) {
      orders(first: 100, after: $after, query: "financial_status:paid", sortKey: CREATED_AT, reverse: true) {
        edges { cursor node { id name createdAt currentTotalPriceSet { shopMoney { amount currencyCode } } lineItems(first: 100) { edges { node { title } } } } }
        pageInfo { hasNextPage endCursor }
      }
    }`;
    while (hasNextPage && rows.length < MAX_SYNC_ORDERS) {
      const result = await fetchJson(`${storeUrl}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': credentials.accessToken, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { after: cursor } }),
      });
      if (Array.isArray(result.data?.errors) && result.data.errors.length) throw new Error('A Shopify devolveu um erro ao ler encomendas. Confirma as permissões read_orders e read_products.');
      const connection = result.data?.data?.orders;
      const edges = Array.isArray(connection?.edges) ? connection.edges : [];
      for (const edgeRaw of edges) {
        const node = safeJson(safeJson(edgeRaw).node);
        const money = safeJson(safeJson(node.currentTotalPriceSet).shopMoney);
        const amount = Number(money.amount);
        if (!node.id || !node.createdAt || !Number.isFinite(amount)) continue;
        const lineItems = safeJson(node.lineItems).edges;
        const product = Array.isArray(lineItems) ? lineItems.map((item: unknown) => String(safeJson(safeJson(item).node).title || '').trim()).filter(Boolean).join(', ').slice(0, 180) : '';
        rows.push({ orderId: `shopify-${String(node.id).split('/').pop()}`, date: new Date(node.createdAt).toISOString(), total: amount, currency: String(money.currencyCode || 'EUR').toUpperCase(), ...(product ? { product } : {}) });
        if (rows.length >= MAX_SYNC_ORDERS) break;
      }
      hasNextPage = connection?.pageInfo?.hasNextPage === true;
      cursor = typeof connection?.pageInfo?.endCursor === 'string' ? connection.pageInfo.endCursor : null;
      if (hasNextPage && !cursor) throw new Error('A Shopify devolveu uma paginação inválida.');
    }
  } else {
    if (!('consumerKey' in credentials)) throw new Error('Credenciais WooCommerce inválidas.');
    const auth = Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64');
    for (let page = 1; page <= 5 && rows.length < MAX_SYNC_ORDERS; page++) {
      const url = `${storeUrl}/wp-json/wc/v3/orders?per_page=100&page=${page}&orderby=date&order=desc&status=processing,completed`;
      const result = await fetchPublicHttpsJson(url, { headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' } });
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
