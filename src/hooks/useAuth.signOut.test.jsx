// @vitest-environment jsdom
// Runs against the real auth client: what stays in storage is decided there
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createClient } from '@supabase/supabase-js';
import { useAuth } from './useAuth';

const env = vi.hoisted(() => ({ client: null }));

vi.mock('../data/supabase', () => ({
  isSupabaseConfigured: true,
  get supabase() { return env.client; },
}));

const KEY = 'test-auth';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
let stored;
let requests;

const storeSession = (expiresIn) => {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  stored.set(KEY, JSON.stringify({
    access_token: `${b64({ alg: 'HS256' })}.${b64({ aal: 'aal1', exp: expiresAt })}.sig`,
    refresh_token: 'r1',
    expires_at: expiresAt,
    token_type: 'bearer',
    user: { id: 'u1' },
  }));
};

// The refresh is retried with a backoff for up to 30 s
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(40_000); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stored = new Map();
  requests = [];
});

afterEach(async () => {
  await env.client.auth.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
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
        throw new TypeError('Failed to fetch');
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
