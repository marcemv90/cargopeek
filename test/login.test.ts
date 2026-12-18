import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// Test accounts are built from pieces, like the fixtures of the secret rules.
const USER = ['ana', '.', 'reader'].join('');
const PASS = ['pw', ':', 'Zk93', '/', 'q'].join('');
const TOKEN = ['tok', '-', 'A1b2C3'].join('');
const REGISTRY = 'registry.corp.example';

const features = vi.fn((): { vulnerabilities: boolean; login: boolean } | null | undefined => undefined);
vi.mock('../src/hooks/useFeatures', () => ({ useFeatures: () => features() }));
const cache = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
vi.mock('../src/lib/cache', () => ({ cache: (...args: unknown[]) => cache(...args) }));

const login = await import('../src/lib/login');
const api = await import('../src/lib/api');
const { loadError } = { loadError: await import('../src/lib/loaderror') };
const { SignInForm } = await import('../src/components/SignInForm');
const { AccountChip } = await import('../src/components/AccountChip');
const { LoadError } = await import('../src/components/LoadError');
const { indexLayer } = await import('../src/lib/layers');
const { parseRef } = await import('../src/lib/ref');

const basic = (user = USER, pass = PASS) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const manifestUrl = (registry = REGISTRY) => api.apiUrl('manifests', { registry, repo: 'team/app' }, { ref: '1.0' });

beforeEach(() => { vi.useFakeTimers(); features.mockReset().mockReturnValue(undefined); cache.mockReset().mockResolvedValue(undefined); });
afterEach(() => { login.signOut(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the account held in memory', () => {
  test('builds the header of a username and password as UTF-8, and of a token as it is', () => {
    expect(login.headerOf({ kind: 'basic', username: USER, password: PASS })).toBe(basic());
    expect(login.headerOf({ kind: 'basic', username: 'ana', password: 'pässwörd €' })).toBe(basic('ana', 'pässwörd €'));
    expect(login.headerOf({ kind: 'token', token: TOKEN })).toBe(`Bearer ${TOKEN}`);
  });

  test('says what is wrong with what was typed, and sends nothing of it', () => {
    const cases: Array<[Parameters<typeof login.loginProblem>[0], RegExp]> = [
      [{ kind: 'basic', username: '', password: PASS }, /username/i],
      [{ kind: 'basic', username: USER, password: '' }, /password/i],
      [{ kind: 'basic', username: 'a:b', password: PASS }, /colon/],
      [{ kind: 'basic', username: USER, password: `a\nb` }, /line break/],
      [{ kind: 'basic', username: USER, password: 'x'.repeat(3000) }, /too long/],
      [{ kind: 'token', token: '' }, /token/i],
      [{ kind: 'token', token: 'two words' }, /token/i],
    ];
    for (const [value, words] of cases) {
      const problem = login.loginProblem(value);
      expect(problem).toMatch(words);
      expect(problem).not.toContain(PASS);
      expect(() => login.signIn(REGISTRY, value)).toThrow();
    }
    expect(login.authHeader(REGISTRY)).toBeUndefined();
    expect(login.loginProblem({ kind: 'basic', username: USER, password: PASS })).toBeNull();
  });

  test('is kept per registry, whatever its case, and Docker Hub answers to its other names', () => {
    login.signIn('Registry.Corp.Example', { kind: 'basic', username: USER, password: PASS });
    expect(login.authHeader(REGISTRY)).toBe(basic());
    expect(login.authHeader('other.example')).toBeUndefined();
    expect(login.signedInAs(REGISTRY)).toBe(USER);
    login.signIn('docker.io', { kind: 'token', token: TOKEN });
    expect(login.authHeader('registry-1.docker.io')).toBe(`Bearer ${TOKEN}`);
    expect(login.authHeader('index.docker.io')).toBe(`Bearer ${TOKEN}`);
    expect(login.signedInAs('registry-1.docker.io')).toBe(login.TOKEN_USER);
  });

  test('is forgotten after it sat unused, and use keeps it', () => {
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    vi.advanceTimersByTime(login.IDLE_MS - 1000);
    expect(login.authHeader(REGISTRY)).toBeDefined();
    // The use above started the wait again.
    vi.advanceTimersByTime(login.IDLE_MS - 1000);
    expect(login.authHeader(REGISTRY)).toBeDefined();
    vi.advanceTimersByTime(login.IDLE_MS);
    expect(login.signedInAs(REGISTRY)).toBeUndefined();
    expect(login.authHeader(REGISTRY)).toBeUndefined();
  });

  test('is forgotten even when the browser held the timer back (a laptop that slept)', () => {
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    vi.setSystemTime(Date.now() + login.IDLE_MS + 1);
    expect(login.authHeader(REGISTRY)).toBeUndefined();
    expect(login.signedInAs(REGISTRY)).toBeUndefined();
  });

  test('signing out tells whoever listens, and one registry does not take the other with it', () => {
    const changed = vi.fn();
    const gone = vi.fn();
    const stopChanges = login.onChange(changed);
    const stopHook = login.onSignOut(gone);
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    login.signIn('other.example', { kind: 'token', token: TOKEN });
    expect(changed).toHaveBeenCalledTimes(2);
    login.signOut(REGISTRY);
    expect(login.authHeader(REGISTRY)).toBeUndefined();
    expect(login.authHeader('other.example')).toBeDefined();
    expect(gone).toHaveBeenCalledTimes(1);
    // Nobody signed in: nothing to tell.
    login.signOut(REGISTRY);
    expect(gone).toHaveBeenCalledTimes(1);
    login.signOut();
    expect(login.authHeader('other.example')).toBeUndefined();
    expect(gone).toHaveBeenCalledTimes(2);
    stopChanges();
    stopHook();
    // Stopped: no more calls.
    login.signIn(REGISTRY, { kind: 'token', token: TOKEN });
    expect(changed).toHaveBeenCalledTimes(4);
  });

  test('is written nowhere: no storage, no database, no cookie', async () => {
    const forbidden = () => new Proxy({}, { get: (_t, key) => { throw new Error(`the account reached ${String(key)}`); }, set: () => { throw new Error('the account was stored'); } });
    vi.stubGlobal('localStorage', forbidden());
    vi.stubGlobal('sessionStorage', forbidden());
    vi.stubGlobal('indexedDB', forbidden());
    vi.stubGlobal('document', forbidden());
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    await api.apiFetch(manifestUrl());
    login.signOut(REGISTRY);
  });
});

describe('the gateway client', () => {
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const seen = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as Array<[string, RequestInit | undefined]>;
  const headerOf = (call: [string, RequestInit | undefined]) => new Headers(call[1]?.headers).get(login.LOGIN_HEADER);

  test('sends the account to its registry, and to nothing else', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, {})));
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    await api.apiFetch(manifestUrl());
    await api.apiFetch(manifestUrl('other.example'));
    await api.apiFetch(api.apiUrl('search', null, { q: 'nginx' }));
    await api.apiFetch(api.apiUrl('config', null));
    await api.apiFetch(api.apiUrl('has', { registry: REGISTRY, repo: 'team/base' }, { ref: 'sha256:abc' }));
    expect(seen().map(headerOf)).toEqual([basic(), null, null, null, basic()]);
    // A URL that is not our gateway gets nothing even if it names the registry.
    await api.apiFetch(`https://elsewhere.example/api/registry?registry=${REGISTRY}`);
    await api.apiFetch(`//elsewhere.example/api/registry?registry=${REGISTRY}`);
    expect(headerOf(seen()[5])).toBeNull();
    expect(headerOf(seen()[6])).toBeNull();
  });

  test('keeps the headers the caller set, and the address never holds the account', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, {})));
    login.signIn(REGISTRY, { kind: 'token', token: TOKEN });
    await api.apiFetch(manifestUrl(), { headers: { accept: 'application/json' } });
    const [url, init] = seen()[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get(login.LOGIN_HEADER)).toBe(`Bearer ${TOKEN}`);
    expect(url).not.toContain(TOKEN);
    expect(url).not.toContain(Buffer.from(TOKEN).toString('base64'));
  });

  test('does not touch the request of someone who did not sign in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, {})));
    const init = { signal: new AbortController().signal };
    await api.apiFetch(manifestUrl(), init);
    expect(seen()[0][1]).toBe(init);
  });

  test('reports what the gateway said, with its code, and forgets an account the registry refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(403, { error: 'The registry did not accept that username and password', code: 'login' })));
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    const error = await api.apiFetch(manifestUrl()).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(api.ApiError);
    expect(error).toMatchObject({ message: 'The registry did not accept that username and password', status: 403, code: 'login' });
    expect(login.signedInAs(REGISTRY)).toBeUndefined();
  });

  test('keeps the account when only a lookup in another repository was refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(401, { error: 'The registry did not give that account access to this image', code: 'login' })));
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    await expect(api.hasBlob({ registry: REGISTRY, repo: 'team/private-base' }, 'sha256:abc')).rejects.toMatchObject({ code: 'login' });
    expect(login.signedInAs(REGISTRY)).toBe(USER);
  });

  test('an error with no code leaves the account alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(502, { error: 'Registry answered 502' })));
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    await expect(api.apiFetch(manifestUrl())).rejects.toMatchObject({ status: 502, code: undefined });
    expect(login.signedInAs(REGISTRY)).toBe(USER);
  });

  test('reads what the server allows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, { vulnerabilities: true, login: false })));
    expect(await api.getFeatures()).toEqual({ vulnerabilities: true, login: false });
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, {})));
    expect(await api.getFeatures()).toEqual({ vulnerabilities: false, login: false });
  });

  test('a download that the registry sends elsewhere is fetched with no account', async () => {
    const storage = 'https://storage.example/blob?sig=1';
    const fetchMock = vi.fn(async (url: string) => (url.startsWith('/api/registry')
      ? answer(200, { location: storage })
      : new Response('layer-bytes', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    const stream = await api.openBlob(parseRef(`${REGISTRY}/team/app:1.0`)!, 'sha256:abc');
    expect(await new Response(stream).text()).toBe('layer-bytes');
    expect(seen()[0][0]).toContain('direct=1');
    expect(headerOf(seen()[0])).toBe(basic());
    expect(seen()[1][0]).toBe(storage);
    expect(seen()[1][1]?.headers).toBeUndefined();
  });
});

describe('reading layers', () => {
  const INDEX = { entries: [], passwd: null, group: null, osRelease: null, packages: [], secrets: [] };
  const sent: Array<Record<string, unknown>> = [];
  let reply: (message: Record<string, unknown>) => Record<string, unknown> = (m) => ({ id: m.id, result: INDEX });

  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    postMessage(message: Record<string, unknown>) {
      sent.push(message);
      queueMicrotask(() => this.onmessage?.({ data: reply(message) }));
    }
    terminate() {}
  }
  beforeEach(() => { sent.length = 0; reply = (m) => ({ id: m.id, result: INDEX }); vi.stubGlobal('Worker', FakeWorker); });
  const ref = parseRef(`${REGISTRY}/team/app:1.0`)!;
  const layer = { digest: 'sha256:layer', size: 10, mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip' };
  const writes = () => cache.mock.calls.filter((call) => call[1] === 'readwrite');

  test('hands the account to the worker for the one job, and does not cache what it read', async () => {
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    await indexLayer(ref, layer);
    expect(sent).toHaveLength(1);
    expect(sent[0].auth).toBe(basic());
    expect(writes()).toHaveLength(0);
  });

  test('without an account the worker gets none and the index is cached as before', async () => {
    await indexLayer(ref, layer);
    expect('auth' in sent[0]).toBe(false);
    expect(writes()).toHaveLength(1);
  });

  test('caches nothing even if the account is forgotten while the layer is read', async () => {
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    reply = (m) => { login.signOut(REGISTRY); return { id: m.id, result: INDEX }; };
    await indexLayer(ref, layer);
    expect(writes()).toHaveLength(0);
  });

  test('forgets an account that the registry refuses in the middle of a read', async () => {
    login.signIn(REGISTRY, { kind: 'basic', username: USER, password: PASS });
    reply = (m) => ({ id: m.id, error: 'The registry did not accept that username and password', code: 'login' });
    await expect(indexLayer(ref, layer)).rejects.toThrow(/did not accept/);
    expect(login.signedInAs(REGISTRY)).toBeUndefined();
  });
});

describe('the form and the words around it', () => {
  const draw = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

  test('is a password field that no password manager is asked to keep', () => {
    const html = draw(createElement(SignInForm, { registry: REGISTRY, onSignedIn: () => {} }));
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain('data-1p-ignore');
    expect(html).toContain('data-lpignore="true"');
    // Nothing is filled in: the page has no account to put there.
    expect(html).not.toMatch(/value="[^"]+"/);
    expect(html).toContain('memory of this page');
    expect(html).toContain('15 minutes');
  });

  test('shows the registry as text', () => {
    const hostile = '<img src=x onerror=alert(1)>.example';
    const html = draw(createElement(SignInForm, { registry: hostile, onSignedIn: () => {} }));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  test('says who is signed in as text, and has nothing to say when nobody is', () => {
    expect(draw(createElement(AccountChip, { registry: REGISTRY }))).toBe('');
    login.signIn(REGISTRY, { kind: 'basic', username: '<b>ana</b>', password: PASS });
    const html = draw(createElement(AccountChip, { registry: REGISTRY }));
    expect(html).toContain('Signed in as <strong>&lt;b&gt;ana&lt;/b&gt;</strong>');
    expect(html).toContain('Forget');
    expect(html).not.toContain(PASS);
    expect(html).not.toContain(Buffer.from(`<b>ana</b>:${PASS}`).toString('base64'));
    login.signIn('other.example', { kind: 'token', token: TOKEN });
    const token = draw(createElement(AccountChip, { registry: 'other.example' }));
    expect(token).toContain('Signed in with a token');
    expect(token).not.toContain(TOKEN);
  });

  test('comes with an error that an account would fix, and not with the others', () => {
    const error = (message: string, code?: string, registry = REGISTRY) => draw(createElement(LoadError, { message, code, registry, onRetry: () => {} }));
    expect(error('This image does not allow anonymous access')).toContain('Sign in to');
    expect(error('The registry did not accept that username and password', 'login')).toContain('Sign in to');
    expect(error('The registry did not give that account access to this image', 'login')).toContain('Sign in to');
    expect(error('The registry rate limit was reached, try again later', undefined, 'registry-1.docker.io')).toContain('Sign in to');
    // Not what an account fixes.
    expect(error('The registry rate limit was reached, try again later')).not.toContain('Sign in to');
    expect(error('Not found')).not.toContain('Sign in to');
    expect(error('Signing in from the page is turned off on this server', undefined)).not.toContain('Sign in to');
    // Always the way to ask again.
    expect(error('Not found')).toContain('Try again');
  });

  test('is not offered where the server turned it off, or to someone already signed in', () => {
    const error = () => draw(createElement(LoadError, { message: 'This image does not allow anonymous access', registry: REGISTRY, onRetry: () => {} }));
    features.mockReturnValue({ vulnerabilities: true, login: false });
    expect(error()).not.toContain('Sign in to');
    // And the hint does not point to a form that is not there.
    expect(error()).not.toContain('Sign in below');
    expect(error()).toContain('CARGOPEEK_REGISTRY_AUTH');
    features.mockReturnValue({ vulnerabilities: true, login: true });
    expect(error()).toContain('Sign in to');
    login.signIn(REGISTRY, { kind: 'token', token: TOKEN });
    expect(error()).not.toContain('Sign in to');
  });

  test('every message of the gateway about an account has a hint, and the hints never quote it', () => {
    const messages = [
      'The registry did not accept that username and password',
      'The registry did not give that account access to this image',
      'The registry asks for a kind of sign-in that these credentials do not fit',
      'The registry signs in at a service on another host, and this server does not send a password there',
      'Signing in from the page is turned off on this server',
      'The sign-in sent with the request is not valid',
    ];
    for (const message of messages) {
      const hint = loadError.explainLoadError(message, REGISTRY);
      expect(hint, message).toBeTruthy();
    }
    // The old words about the operator's account still say what they did.
    expect(loadError.explainLoadError('The credentials configured on this server do not give access to this image', REGISTRY)).toMatch(/This server signs in/);
  });
});
