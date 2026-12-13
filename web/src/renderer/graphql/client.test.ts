// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readToken = vi.fn();
const storeToken = vi.fn();
const clearToken = vi.fn();
let platformKind: 'electron' | 'browser' = 'electron';

vi.mock('../platform/usePlatform.js', () => ({
  getPlatform: () =>
    platformKind === 'electron'
      ? { kind: 'electron', orca: { auth: { readToken, storeToken, clearToken } } }
      : { kind: 'browser' },
}));

const fetchMock = vi.fn();

beforeEach(() => {
  readToken.mockResolvedValue('session-token');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  fetchMock.mockReset();
  readToken.mockReset();
  storeToken.mockReset();
  clearToken.mockReset();
  vi.restoreAllMocks();
  localStorage.clear();
  platformKind = 'electron';
});

async function loadClient() {
  return import('./client.js');
}

describe('fetchAttachment', () => {
  it('sends the session token and encodes the id', async () => {
    fetchMock.mockResolvedValue(new Response('png', { status: 200 }));
    const { fetchAttachment, BACKEND_URL } = await loadClient();

    const blob = await fetchAttachment('a/b');

    expect(await blob.text()).toBe('png');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BACKEND_URL}/attachments/a%2Fb`);
    expect(init.headers).toEqual({ Authorization: 'Bearer session-token' });
  });

  it('on 401, drops the cached token and reports the auth error', async () => {
    fetchMock.mockResolvedValue(new Response('no', { status: 401 }));
    const { fetchAttachment, setOnAuthError } = await loadClient();
    const onAuthError = vi.fn();
    setOnAuthError(onAuthError);

    await expect(fetchAttachment('a1')).rejects.toThrow('401');
    await expect(fetchAttachment('a1')).rejects.toThrow('401');

    expect(onAuthError).toHaveBeenCalledTimes(2);
    // The token is read again instead of reusing the rejected one.
    expect(readToken).toHaveBeenCalledTimes(2);
  });

  it('throws on other failures without signing out', async () => {
    fetchMock.mockResolvedValue(new Response('missing', { status: 404 }));
    const { fetchAttachment, setOnAuthError } = await loadClient();
    const onAuthError = vi.fn();
    setOnAuthError(onAuthError);

    await expect(fetchAttachment('a1')).rejects.toThrow('404');
    expect(onAuthError).not.toHaveBeenCalled();
  });
});

describe('createGraphQLClient', () => {
  it('sends queries as POST, with the variables in the body', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { ping: true } }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    const { createGraphQLClient, GRAPHQL_URL } = await loadClient();
    const { client, dispose } = await createGraphQLClient();

    await client
      .query('query Ping($taskId: ID!) { ping(taskId: $taskId) }', { taskId: 't1' })
      .toPromise();
    dispose();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(GRAPHQL_URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body).variables).toEqual({ taskId: 't1' });
  });
});

describe('session token in the browser', () => {
  beforeEach(() => {
    platformKind = 'browser';
  });

  it('keeps the token in localStorage across page loads', async () => {
    const first = await loadClient();
    await first.storeAuthToken('browser-token');
    expect(localStorage.getItem('orca.authToken')).toBe('browser-token');

    vi.resetModules();
    const reloaded = await loadClient();
    expect(await reloaded.getToken()).toBe('browser-token');
  });

  it('keeps the session in memory when storage refuses the token', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const { storeAuthToken, getToken } = await loadClient();

    await storeAuthToken('memory-token');

    expect(await getToken()).toBe('memory-token');
  });

  it('forgets the token on sign-out and when the backend rejects it', async () => {
    const { storeAuthToken, clearAuthToken, invalidateToken, getToken } = await loadClient();

    await storeAuthToken('t1');
    await clearAuthToken();
    expect(localStorage.getItem('orca.authToken')).toBeNull();
    expect(await getToken()).toBeNull();

    await storeAuthToken('t2');
    invalidateToken();
    expect(localStorage.getItem('orca.authToken')).toBeNull();
    expect(await getToken()).toBeNull();
  });
});

describe('session token in the desktop app', () => {
  it('stores and clears through the main process', async () => {
    const { storeAuthToken, clearAuthToken, getToken } = await loadClient();

    await storeAuthToken('desktop-token');
    expect(storeToken).toHaveBeenCalledWith('desktop-token');
    expect(await getToken()).toBe('desktop-token');
    expect(readToken).not.toHaveBeenCalled();

    await clearAuthToken();
    expect(clearToken).toHaveBeenCalled();
    expect(localStorage.getItem('orca.authToken')).toBeNull();
  });

  it("keeps the daemon's token when the backend rejects the renderer's", async () => {
    const { invalidateToken, getToken } = await loadClient();
    await getToken();

    invalidateToken();

    expect(clearToken).not.toHaveBeenCalled();
    expect(await getToken()).toBe('session-token');
    expect(readToken).toHaveBeenCalledTimes(2);
  });
});
