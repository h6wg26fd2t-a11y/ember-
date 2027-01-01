export interface PayPalOAuthCredentials {
  clientId: string;
  clientSecret: string;
}

interface PayPalOAuthPayload {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
  name?: string;
  message?: string;
  debug_id?: string;
}

export interface PayPalOAuthFailure {
  status: number;
  error: string;
  description: string;
  debugId: string | null;
}

export interface PayPalTokenProviderOptions {
  getCredentials: () => PayPalOAuthCredentials | null;
  getApiBase: () => string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onAuthFailure?: (failure: PayPalOAuthFailure) => void;
}

/**
 * Creates a small in-memory OAuth token cache.
 * Concurrent requests share one token request; expired tokens are refreshed
 * before their advertised expiry. Credentials and tokens are never logged.
 */
export function createPayPalAccessTokenProvider(options: PayPalTokenProviderOptions): () => Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  let cached: { token: string; refreshAt: number; key: string } | null = null;
  let pending: { key: string; promise: Promise<string> } | null = null;

  return async () => {
    const credentials = options.getCredentials();
    if (!credentials?.clientId || !credentials.clientSecret) {
      throw new Error('PayPal subscriptions are not configured.');
    }

    const apiBase = options.getApiBase().replace(/\\/+$/, '');
    const key = `${apiBase}:${credentials.clientId}`;
    const currentTime = now();
    if (cached?.key === key && currentTime < cached.refreshAt) return cached.token;
    if (pending?.key === key) return pending.promise;

    const promise = (async () => {
      const response = await fetchImpl(`${apiBase}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(12_000),
      });
      const payload = await response.json().catch(() => ({})) as PayPalOAuthPayload;
      if (!response.ok || !payload.access_token) {
        options.onAuthFailure?.({
          status: response.status,
          error: payload.error || payload.name || 'unknown_error',
          description: (payload.error_description || payload.message || '').slice(0, 240),
          debugId: payload.debug_id || null,
        });
        throw new Error('PayPal authentication failed.');
      }

      const expiresInMs = Math.max(1_000, (Number.isFinite(payload.expires_in) && (payload.expires_in ?? 0) > 0
        ? payload.expires_in!
        : 300) * 1_000);
      const refreshMarginMs = Math.min(60_000, expiresInMs * 0.1);
      cached = { token: payload.access_token, refreshAt: now() + expiresInMs - refreshMarginMs, key };
      return payload.access_token;
    })();

    pending = { key, promise };
    try {
      return await promise;
    } finally {
      if (pending?.promise === promise) pending = null;
    }
  };
}
