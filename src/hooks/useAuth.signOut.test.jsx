// @vitest-environment jsdom
// Runs against the real auth client: what stays in storage is decided there
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createClient } from '@supabase/supabase-js';
import { useAuth } from './useAuth';

const env = vi.hoisted(() => ({ client: null }));

vi.mock('../data/supabase', () => ({
  isSupabaseConfigured: true,
  supabaseUrl: 'http://supabase.test',
  get supabase() { return env.client; },
}));

const KEY = 'test-auth';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
let stored;
let requests;
let network;
// The module remembers ended sessions, so every test signs in anew
let run = 0;

const session = (expiresIn, id = 'u1') => {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: id, session_id: `s${run}-${id}`, aal: 'aal1', exp: expiresAt })}.sig`,
    refresh_token: `r-${id}`,
    expires_at: expiresAt,
    expires_in: expiresIn,
    token_type: 'bearer',
    user: { id },
  };
};
const storeSession = (expiresIn) => { stored.set(KEY, JSON.stringify(session(expiresIn))); };

const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const offline = async () => { throw new TypeError('Failed to fetch'); };
const online = async (url) => {
  if (url.includes('grant_type=refresh_token')) return json(session(3600));
  if (url.includes('grant_type=password')) return json(session(3600, 'u2'));
  return json({});
};
const logouts = () => requests.filter((url) => url.includes('/logout?scope=global'));

const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
// The refresh is retried with a backoff for up to 30 s
const settle = () => advance(40_000);

beforeEach(() => {
  run += 1;
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stored = new Map();
  requests = [];
  network = offline;
  localStorage.clear();
});

afterEach(async () => {
  await env.client.auth.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const start = async () => {
  env.client = createClient('http://supabase.test', 'anon', {
    auth: {
      storageKey: KEY,
      autoRefreshToken: false,
      lock: (_name, _timeout, fn) => fn(),
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => { stored.set(key, value); },
        removeItem: (key) => { stored.delete(key); },
      },
    },
    global: {
      fetch: async (url) => {
        requests.push(String(url));
        return network(String(url));
      },
    },
  });
  const { result } = renderHook(() => useAuth());
  await settle();
  return result;
};

describe('useAuth signOut without a connection', () => {
  it.each([
    ['expired', -60],
    ['valid', 3600],
  ])('should remove the stored session when the access token is %s', async (_label, expiresIn) => {
    storeSession(expiresIn);
    const result = await start();
    let done;
    act(() => { done = result.current.signOut(); });
    await settle();
    await act(() => done);
    expect(stored.has(KEY)).toBe(false);
    expect(result.current.user).toBeNull();
  });
});

const clickSignOut = (result) => {
  const state = { done: false };
  act(() => { result.current.signOut().then(() => { state.done = true; }); });
  return state;
};

describe('useAuth signOut that takes long', () => {
  it('should sign out the UI after 5 s when the server does not answer', async () => {
    storeSession(3600);
    network = online;
    const result = await start();
    network = () => new Promise(() => {});
    const state = clickSignOut(result);
    await advance(4000);
    expect(state.done).toBe(false);
    await advance(1500);
    expect(state.done).toBe(true);
    expect(result.current.user).toBeNull();
  });

  // Signed in while online, then the token runs out and the connection is gone
  const startExpiredOffline = async () => {
    storeSession(3600);
    network = online;
    const result = await start();
    stored.set(KEY, JSON.stringify(session(-60)));
    network = offline;
    requests = [];
    return result;
  };
  const signOutWhileRefreshFails = async () => {
    const result = await startExpiredOffline();
    clickSignOut(result);
    await advance(6000);
    return result;
  };

  it('should sign out the UI at once when offline with an expired token', async () => {
    const result = await startExpiredOffline();
    vi.stubGlobal('navigator', { onLine: false });
    const state = clickSignOut(result);
    await advance(1000);
    expect(state.done).toBe(true);
    expect(result.current.user).toBeNull();
    await settle();
    expect(stored.has(KEY)).toBe(false);
  });

  it('should stay signed out and end the session everywhere once the network is back', async () => {
    const result = await signOutWhileRefreshFails();
    expect(result.current.user).toBeNull();
    network = online;
    await settle();
    expect(result.current.user).toBeNull();
    expect(logouts()).toHaveLength(1);
    expect(stored.has(KEY)).toBe(false);
  });

  it('should not sign in again after a reload and then end the session everywhere', async () => {
    storeSession(3600);
    network = online;
    const first = await start();
    network = () => new Promise(() => {});
    clickSignOut(first);
    await advance(6000);
    await env.client.auth.dispose();
    expect(stored.has(KEY)).toBe(true);

    requests = [];
    network = online;
    const reloaded = await start();
    expect(reloaded.current.user).toBeNull();
    expect(logouts()).toHaveLength(1);
    expect(stored.has(KEY)).toBe(false);
  });

  it('should keep a new sign-in that is made while the sign-out still runs', async () => {
    const result = await signOutWhileRefreshFails();
    network = online;
    let signedIn;
    act(() => { signedIn = result.current.signInWithPassword('b@example.com', 'secret'); });
    await settle();
    await act(() => signedIn);
    expect(result.current.user?.id).toBe('u2');
    expect(JSON.parse(stored.get(KEY)).refresh_token).toBe('r-u2');
    expect(logouts()).toHaveLength(1);
  });
});
