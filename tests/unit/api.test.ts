// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, getMemoryToken, setMemoryToken } from '../../src/lib/api.ts';

describe('API client wrapper', () => {
  beforeEach(() => {
    setMemoryToken(null);
  });

  it('stores and clears the in-memory session token', () => {
    expect(getMemoryToken()).toBeNull();
    setMemoryToken('tok_123');
    expect(getMemoryToken()).toBe('tok_123');
    setMemoryToken(null);
    expect(getMemoryToken()).toBeNull();
  });

  it('sends CSRF header, credentials, content-type, and Bearer token', async () => {
    setMemoryToken('ember_bearer_abc');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: { id: 'msg_1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await api.sendMessage('channel', 'ch_1', { content: 'Hello EMBER' });
    expect(res.message.id).toBe('msg_1');
    expect(fetchMock).toHaveBeenCalledWith('/api/messages/channel/ch_1', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({
        'X-Requested-With': 'ember',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ember_bearer_abc',
      }),
      body: JSON.stringify({ content: 'Hello EMBER' }),
    }));
  });

  it('throws ApiError with server message and HTTP status on failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Invalid email or password.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await expect(api.login({ email: 'a@b.com', password: 'wrong' })).rejects.toMatchObject({
      name: 'Error',
      message: 'Invalid email or password.',
      status: 401,
    });
  });

  it('falls back to generic error message when error response is non-JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>502 Bad Gateway</html>', { status: 502 })
    );

    try {
      await api.me();
      expect.fail('Expected api.me() to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(502);
      expect((err as ApiError).message).toBe('Request failed.');
    }
  });

  it('URL-encodes dynamic query and path parameters', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ servers: [], parties: [], messages: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await api.discover('fps & raids', 'Gaming');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/discover?q=fps+%26+raids&category=Gaming',
      expect.anything()
    );

    await api.getMessages('channel', 'ch/weird id', 'hello world', true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/messages/channel/ch%2Fweird%20id?limit=100&q=hello+world&pinned=true',
      expect.anything()
    );
  });
});
