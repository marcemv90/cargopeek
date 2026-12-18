// The account a person types in the page to open an image from a registry that asks for one.
//
// It lives in the memory of this page and nowhere else: not in localStorage, sessionStorage,
// IndexedDB, a cookie, the address, the history state, the list of recent images or a log. It
// goes to the gateway in a header of each request for that registry (`x-registry-authorization`,
// not `Authorization`, which a proxy in front of the page may use for its own sign-in), and the
// gateway uses it for that request and forgets it. It is forgotten when the page is reloaded or
// closed, when the person presses Forget, after `IDLE_MS` without a request that used it, and
// when the registry says it does not work.
import { DOCKER_HUB } from './ref';

export const LOGIN_HEADER = 'x-registry-authorization';

// Layers are read on demand for as long as the page is open (the file viewer, a diff), so the
// account has to outlive the first download; this is how long it waits for a next request.
export const IDLE_MS = 15 * 60_000;

// What `signedInAs` says for a token, which has no name. No username can be this: a colon
// is what ends the username in a Basic header.
export const TOKEN_USER = ':token';

export type Login = { kind: 'basic'; username: string; password: string } | { kind: 'token'; token: string };

// The limits the gateway enforces; a login outside them is refused here with words, not there.
const LIMITS = { username: 256, password: 2048, token: 4096 };
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const TOKEN = /^[A-Za-z0-9\-._~+/]+=*$/;

// What is wrong with what was typed, or null when it can be sent.
export function loginProblem(login: Login): string | null {
  if (login.kind === 'token') {
    if (!login.token) return 'Enter the token.';
    if (login.token.length > LIMITS.token || !TOKEN.test(login.token)) return 'That does not look like a token: it has spaces or characters that a token does not have.';
    return null;
  }
  if (!login.username) return 'Enter the username.';
  if (!login.password) return 'Enter the password.';
  if (login.username.length > LIMITS.username || CONTROL.test(login.username) || login.username.includes(':')) return 'The username has a character that cannot be sent (a colon or a line break) or is too long.';
  if (login.password.length > LIMITS.password || CONTROL.test(login.password)) return 'The password has a character that cannot be sent (a line break) or is too long.';
  return null;
}

// base64 of the UTF-8 bytes: `btoa` alone refuses anything beyond Latin-1.
function base64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export const headerOf = (login: Login): string =>
  login.kind === 'token' ? `Bearer ${login.token}` : `Basic ${base64(`${login.username}:${login.password}`)}`;

// Registries are named the way `ImageRef.registry` names them.
export function registryKey(registry: string): string {
  const name = registry.trim().toLowerCase();
  return name === 'docker.io' || name === 'index.docker.io' ? DOCKER_HUB : name;
}

interface Entry {
  // Ready to send. This is the only place the secret is held.
  header: string;
  // What the page may show: the username, or `TOKEN_USER`.
  who: string;
  lastUsed: number;
  timer: ReturnType<typeof setTimeout>;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const hooks = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };

function arm(registry: string, entry: Entry): void {
  clearTimeout(entry.timer);
  entry.lastUsed = Date.now();
  entry.timer = setTimeout(() => signOut(registry), IDLE_MS);
}

function put(registry: string, header: string, who: string): void {
  const key = registryKey(registry);
  const old = entries.get(key);
  if (old) clearTimeout(old.timer);
  const entry: Entry = { header, who, lastUsed: Date.now(), timer: 0 as unknown as ReturnType<typeof setTimeout> };
  entries.set(key, entry);
  arm(key, entry);
  notify();
}

// Keeps the account for this registry, in memory. Throws what `loginProblem` says.
export function signIn(registry: string, login: Login): void {
  const problem = loginProblem(login);
  if (problem) throw new Error(problem);
  put(registry, headerOf(login), login.kind === 'token' ? TOKEN_USER : login.username);
}

// The layer worker is a separate script with a memory of its own, so the page hands it the
// header of the one job it runs; the worker is gone when the job ends.
export const adoptHeader = (registry: string, header: string): void => put(registry, header, '');

// Forgets one registry's account, or all of them. Whatever depends on what the account could
// read (the images kept in memory) is dropped through the hooks.
export function signOut(registry?: string): void {
  const keys = registry === undefined ? [...entries.keys()] : [registryKey(registry)];
  let any = false;
  for (const key of keys) {
    const entry = entries.get(key);
    if (!entry) continue;
    clearTimeout(entry.timer);
    entries.delete(key);
    any = true;
  }
  if (!any) return;
  for (const hook of [...hooks]) hook();
  notify();
}

// What to send to this registry, or undefined. A request that asks counts as use, so an
// account in use does not expire; one nobody used for `IDLE_MS` is gone even if the
// browser held back the timer (a laptop that slept).
export function authHeader(registry: string): string | undefined {
  const key = registryKey(registry);
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.lastUsed >= IDLE_MS) { signOut(key); return undefined; }
  arm(key, entry);
  return entry.header;
}

// Who is signed in to this registry, without counting as use.
export const signedInAs = (registry: string): string | undefined => entries.get(registryKey(registry))?.who;

export function onChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Runs when an account is forgotten. Returns the way to stop.
export function onSignOut(hook: () => void): () => void {
  hooks.add(hook);
  return () => { hooks.delete(hook); };
}
