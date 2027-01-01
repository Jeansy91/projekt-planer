// @vitest-environment jsdom
// Runs against the real auth client: what stays in storage is decided there
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createFakeLogin } from '../test/fakeLogin';

vi.mock('../data/api', () => ({ getProfile: async (id) => ({ data: { id }, error: null }) }));
vi.mock('../data/supabase', () => ({ isSupabaseConfigured: true }));

const CACHE = 'projekt-planer-session';
let server;

const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  server = createFakeLogin();
  server.signedIn();
  vi.stubGlobal('fetch', vi.fn(server.fetch));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A page load
const start = async () => {
  vi.resetModules();
  const { useAuth } = await import('./useAuth');
  const view = renderHook(() => useAuth());
  await advance(10);
  return view;
};

const clickSignOut = (result) => {
  const state = { done: false };
  act(() => { result.current.signOut().then(() => { state.done = true; }); });
  return state;
};

describe('useAuth signOut without a connection', () => {
  it('should forget the user of this device', async () => {
    const { result } = await start();
    server.offline = true;
    const state = clickSignOut(result);
    await advance(10_000);
    expect(state.done).toBe(true);
    expect(result.current.user).toBeNull();
    expect(localStorage.getItem(CACHE)).toBeNull();
  });

  it('should stay signed out after a reload and then sign out everywhere', async () => {
    const first = await start();
    server.offline = true;
    clickSignOut(first.result);
    await advance(6000);
    first.unmount();

    const offline = await start();
    expect(offline.result.current.user).toBeNull();
    offline.unmount();

    server.offline = false;
    const before = server.count('sign-out');
    const { result } = await start();
    await advance(10);
    expect(result.current.user).toBeNull();
    expect(server.count('sign-out')).toBe(before + 1);
    expect(server.session).toBeNull();
  });
});

describe('useAuth signOut that takes long', () => {
  it('should sign out the UI after 5 s when the server does not answer', async () => {
    const { result } = await start();
    server.hangs = true;
    const state = clickSignOut(result);
    await advance(4000);
    expect(state.done).toBe(false);
    await advance(1500);
    expect(state.done).toBe(true);
    expect(result.current.user).toBeNull();
  });

  it('should sign out the UI at once when the browser is offline', async () => {
    const { result } = await start();
    server.hangs = true;
    vi.stubGlobal('navigator', { onLine: false });
    const state = clickSignOut(result);
    await advance(1000);
    expect(state.done).toBe(true);
    expect(result.current.user).toBeNull();
  });

  it('should keep a new sign-in that is made while the sign-out still runs', async () => {
    const { result } = await start();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    server.handler = async (url) => {
      if (url === '/api/auth/sign-out') await held;
      return undefined;
    };
    clickSignOut(result);
    await advance(6000);
    let signedIn;
    act(() => { signedIn = result.current.signInWithPassword('u2@example.com', 'secret'); });
    await advance(100);
    // Not before the sign-out is through, which would end it again
    expect(server.count('sign-in')).toBe(0);
    release();
    await advance(100);
    await act(() => signedIn);
    expect(result.current.user?.id).toBe('u2');
    expect(server.session.user.id).toBe('u2');
  });
});
