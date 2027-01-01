import { describe, expect, it, vi } from 'vitest';
import { createPayPalAccessTokenProvider } from '../../server/paypalAuth.ts';

function okToken(token: string, expiresIn = 3600) {
  return new Response(JSON.stringify({ access_token: token, expires_in: expiresIn }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('PayPal OAuth token provider', () => {
  it('caches a token until shortly before its expiry', async () => {
    let now = 1_000;
    const fetchImpl = vi.fn(async () => okToken('access-1', 3600));
    const getToken = createPayPalAccessTokenProvider({
      getCredentials: () => ({ clientId: 'client', clientSecret: 'secret' }),
      getApiBase: () => 'https://api-m.sandbox.paypal.com',
      fetchImpl,
      now: () => now,
    });

    await expect(getToken()).resolves.toBe('access-1');
    now += 3_000_000;
    await expect(getToken()).resolves.toBe('access-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    now += 300_000;
    fetchImpl.mockImplementation(async () => okToken('access-2', 3600));
    await expect(getToken()).resolves.toBe('access-2');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('shares one OAuth request between concurrent callers', async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const getToken = createPayPalAccessTokenProvider({
      getCredentials: () => ({ clientId: 'client', clientSecret: 'secret' }),
      getApiBase: () => 'https://api-m.sandbox.paypal.com',
      fetchImpl,
    });

    const first = getToken();
    const second = getToken();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    resolveFetch(okToken('shared-token'));
    await expect(Promise.all([first, second])).resolves.toEqual(['shared-token', 'shared-token']);
  });

  it('does not cache failed authentication and reports only safe diagnostics', async () => {
    const onAuthFailure = vi.fn();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: 'invalid_client',
        error_description: 'Client Authentication failed',
        debug_id: 'debug-123',
      }), { status: 401 }))
      .mockResolvedValueOnce(okToken('recovered-token'));
    const getToken = createPayPalAccessTokenProvider({
      getCredentials: () => ({ clientId: 'client', clientSecret: 'do-not-log-this' }),
      getApiBase: () => 'https://api-m.sandbox.paypal.com',
      fetchImpl,
      onAuthFailure,
    });

    await expect(getToken()).rejects.toThrow('PayPal authentication failed');
    expect(onAuthFailure).toHaveBeenCalledWith({
      status: 401,
      error: 'invalid_client',
      description: 'Client Authentication failed',
      debugId: 'debug-123',
    });
    expect(JSON.stringify(onAuthFailure.mock.calls)).not.toContain('do-not-log-this');
    await expect(getToken()).resolves.toBe('recovered-token');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('rejects missing credentials before making a network request', async () => {
    const fetchImpl = vi.fn();
    const getToken = createPayPalAccessTokenProvider({
      getCredentials: () => null,
      getApiBase: () => 'https://api-m.sandbox.paypal.com',
      fetchImpl,
    });

    await expect(getToken()).rejects.toThrow('not configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
