// @vitest-environment jsdom
import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { answer, createFakeLogin, userOf } from '../test/fakeLogin';

const data = vi.hoisted(() => ({ profile: vi.fn(), createProfile: vi.fn(), resolveInvites: vi.fn() }));

vi.mock('../data/api', () => ({
  getProfile: (id) => data.profile(id),
  createProfile: (profile) => data.createProfile(profile),
  resolveInvites: (...args) => data.resolveInvites(...args),
}));
vi.mock('../data/supabase', () => ({ isSupabaseConfigured: true }));

let server;
let useAuth;

beforeEach(async () => {
  // The client remembers who is signed in, every test starts a new page
  vi.resetModules();
  ({ useAuth } = await import('./useAuth'));
  localStorage.clear();
  server = createFakeLogin();
  vi.stubGlobal('fetch', vi.fn(server.fetch));
  data.profile.mockReset().mockImplementation(async (id) => ({ data: { id }, error: null }));
  data.createProfile.mockReset();
  data.resolveInvites.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

// Records every render so that short-lived states are caught too
const watch = (options) => {
  const renders = [];
  const view = renderHook(() => {
    const auth = useAuth();
    renders.push(auth);
    return auth;
  }, options);
  return { ...view, renders };
};

const setup = async () => {
  const view = watch();
  await flush();
  return view;
};

const call = async (result, run) => {
  let value;
  await act(async () => { value = await run(result.current); });
  return value;
};

const callers = [
  {
    label: 'updatePassword',
    run: (auth) => auth.updatePassword('new-pw', 'old-pw'),
    name: 'change-password',
    body: { oldPassword: 'old-pw', newPassword: 'new-pw' },
    success: { error: null },
    failure: { error: { message: 'code' } },
  },
  {
    label: 'verifyPassword',
    run: (auth) => auth.verifyPassword('pw'),
    name: 'change-password',
    body: { oldPassword: 'pw', verifyOnly: true },
    success: { error: null },
    failure: { error: 'code' },
  },
  {
    label: 'updateEmail',
    run: (auth) => auth.updateEmail('a@b.c', 'pw'),
    name: 'change-email',
    body: { newEmail: 'a@b.c', password: 'pw' },
    success: { error: null },
    failure: { error: { message: 'code' } },
  },
  {
    label: 'deleteAccount',
    run: (auth) => auth.deleteAccount('pw'),
    name: 'delete-account',
    body: { password: 'pw' },
    success: { error: null },
    failure: { error: 'code' },
  },
  {
    label: 'enrollMfa',
    run: (auth) => auth.enrollMfa('pw'),
    name: 'enroll-mfa',
    body: { action: 'enroll', password: 'pw' },
    data: { factorId: 'f1', qr: 'qr' },
    success: { factorId: 'f1', qr: 'qr', error: null },
    failure: { error: 'code' },
  },
  {
    label: 'verifyMfa',
    run: (auth) => auth.verifyMfa('f1', '123456'),
    name: 'enroll-mfa',
    body: { action: 'verify', factorId: 'f1', code: '123456' },
    success: { error: null },
    failure: { error: 'code' },
  },
  {
    label: 'getMfaFactors',
    run: (auth) => auth.getMfaFactors(),
    name: 'enroll-mfa',
    body: { action: 'list' },
    data: { factors: [{ id: 'f1' }] },
    success: [{ id: 'f1' }],
    // Unknown, not "no factors"
    failure: null,
  },
  {
    label: 'unenrollMfa',
    run: (auth) => auth.unenrollMfa('f1', 'pw'),
    name: 'enroll-mfa',
    body: { action: 'unenroll', factorId: 'f1', password: 'pw' },
    success: { error: null },
    failure: { error: 'code' },
  },
];

describe.each(callers)('useAuth $label function call', (c) => {
  beforeEach(() => server.signedIn());

  const sent = () => server.requests.filter(({ url }) => url.startsWith('/functions/'));

  it('sends the request with nothing but the cookie of the browser', async () => {
    server.functions = async () => answer(c.data ?? { success: true });
    const { result } = await setup();
    await call(result, c.run);
    expect(sent().map(({ url, body, init }) => [url, body, init.method, init.headers])).toStrictEqual([
      [`/functions/v1/${c.name}`, c.body, 'POST', { 'content-type': 'application/json' }],
    ]);
  });

  it('returns the success result', async () => {
    server.functions = async () => answer(c.data ?? { success: true });
    const { result } = await setup();
    expect(await call(result, c.run)).toStrictEqual(c.success);
  });

  it.each([200, 403, 500])('returns the failure result for an error with status %i', async (status) => {
    server.functions = async () => answer({ error: 'code' }, status);
    const { result } = await setup();
    expect(await call(result, c.run)).toStrictEqual(c.failure);
  });
});

describe('useAuth deleteAccount', () => {
  const remove = (auth) => auth.deleteAccount('pw');
  beforeEach(() => server.signedIn());

  it('clears the user and profile on success', async () => {
    const { result } = await setup();
    expect(result.current.user.id).toBe('u1');
    await call(result, remove);
    expect(result.current.user).toBeNull();
    expect(result.current.profile).toBeNull();
  });

  it.each([403, 500])('keeps the user when it is refused with %i', async (status) => {
    server.functions = async () => answer({ error: 'code' }, status);
    const { result } = await setup();
    await call(result, remove);
    expect(result.current.user.id).toBe('u1');
  });

  it('says the status when the refusal is no JSON', async () => {
    server.functions = async () => new Response('<html>', { status: 502 });
    const { result } = await setup();
    expect(await call(result, remove)).toStrictEqual({ error: 'HTTP 502' });
    expect(result.current.user.id).toBe('u1');
  });
});

describe('useAuth session', () => {
  it('should load until the server has said who is signed in', async () => {
    server.signedIn();
    const { result } = watch();
    expect(result.current.loading).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
    await flush();
    expect(result.current.loading).toBe(false);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.profile).toStrictEqual({ id: 'u1' });
    expect(data.resolveInvites).not.toHaveBeenCalled();
  });

  it('should resolve the invitations of the address', async () => {
    server.signedIn();
    data.profile.mockResolvedValue({ data: { id: 'u1', email: 'u1@example.com' }, error: null });
    await setup();
    expect(data.resolveInvites).toHaveBeenCalledWith('u1', 'u1@example.com');
  });

  it('should create a missing profile, but not after a failed read', async () => {
    server.signedIn();
    data.profile.mockResolvedValue({ data: null, error: null });
    data.createProfile.mockResolvedValue({ data: { id: 'u1' } });
    const first = await setup();
    expect(data.createProfile).toHaveBeenCalledWith({ id: 'u1', email: 'u1@example.com', display_name: 'u1' });
    first.unmount();
    data.createProfile.mockClear();
    data.profile.mockResolvedValue({ data: null, error: new Error('offline') });
    await setup();
    expect(data.createProfile).not.toHaveBeenCalled();
  });

  it('should know the last user without a network, and forget one the server does not know', async () => {
    server.signedIn();
    (await setup()).unmount();
    for (const down of [() => { server.offline = true; }, () => { server.handler = () => answer({ message: 'x' }, 502); }]) {
      vi.resetModules();
      ({ useAuth } = await import('./useAuth'));
      down();
      const view = await setup();
      expect(view.result.current.user.id).toBe('u1');
      view.unmount();
      server.offline = false;
      server.handler = undefined;
    }
    vi.resetModules();
    ({ useAuth } = await import('./useAuth'));
    server.session = null;
    const { result } = await setup();
    expect(result.current.user).toBeNull();
    expect(localStorage.getItem('projekt-planer-session')).toBeNull();
  });

  it('should remove the tokens an earlier release has stored', async () => {
    localStorage.setItem('projekt-planer-auth', '{"refresh_token":"x"}');
    await setup();
    expect(localStorage.getItem('projekt-planer-auth')).toBeNull();
  });

  it('should keep no token in storage', async () => {
    server.handler = (url) => (url === '/api/auth/sign-in' ? answer({ user: userOf('u1'), sessionId: 's1' }) : undefined);
    const { result } = await setup();
    await call(result, (auth) => auth.signInWithPassword('u1@example.com', 'secret'));
    expect(Object.values(localStorage).join()).not.toMatch(/token|secret/);
  });

  it('should not let a slow answer undo a sign-in', async () => {
    const slow = deferred();
    server.handler = (url) => (url === '/api/auth/session' ? slow.promise : undefined);
    const { result } = watch();
    await call(result, (auth) => auth.signInWithPassword('u2@example.com', 'secret'));
    await act(async () => { slow.resolve(answer({ user: null })); });
    await flush();
    expect(result.current.user.id).toBe('u2');
  });

  it('should not bring a user back whose answer arrives after the sign-out', async () => {
    server.signedIn();
    const { result } = await setup();
    const slow = deferred();
    server.handler = (url) => (url === '/api/auth/session' ? slow.promise : undefined);
    const { refreshSession } = await import('../data/authClient');
    refreshSession();
    await flush();
    await call(result, (auth) => auth.signOut());
    await act(async () => { slow.resolve(answer({ user: userOf('u1'), sessionId: 's-old' })); });
    await flush();
    expect(result.current.user).toBeNull();
  });

  it('should drop a profile that arrives after the sign-out', async () => {
    server.signedIn();
    const load = deferred();
    data.profile.mockReturnValue(load.promise);
    const { result } = await setup();
    await call(result, (auth) => auth.signOut());
    await act(async () => { load.resolve({ data: { id: 'u1' }, error: null }); });
    expect(result.current.profile).toBeNull();
    expect(result.current.user).toBeNull();
  });

  it('should show nothing of the previous account to the next one', async () => {
    server.signedIn();
    const { result, renders } = await setup();
    data.profile.mockReturnValue(new Promise(() => {}));
    renders.length = 0;
    await call(result, (auth) => auth.signInWithPassword('u2@example.com', 'secret'));
    expect(renders.some((auth) => auth.user?.id === 'u2' && auth.profile)).toBe(false);
    expect(result.current.user.id).toBe('u2');
  });

  it('should follow a sign-out of another tab', async () => {
    server.signedIn();
    const { result } = await setup();
    server.session = null;
    const other = new BroadcastChannel('projekt-planer-auth');
    other.postMessage('changed');
    await vi.waitFor(() => expect(result.current.user).toBeNull());
    other.close();
  });

  it('should notice a session that ended elsewhere when a request is refused', async () => {
    server.signedIn();
    const { result } = await setup();
    server.session = null;
    server.functions = async () => answer({ error: 'Unauthorized' }, 401);
    await call(result, (auth) => auth.verifyPassword('pw'));
    await flush();
    expect(result.current.user).toBeNull();
  });

  it('should work in StrictMode', async () => {
    server.signedIn();
    const { result } = watch({ wrapper: StrictMode });
    await flush();
    expect(result.current.user.id).toBe('u1');
    expect(result.current.loading).toBe(false);
  });
});

describe('useAuth sign-in with 2FA', () => {
  const password = (auth) => auth.signInWithPassword('u1@example.com', 'secret');
  beforeEach(() => {
    server.handler = (url) => (url === '/api/auth/sign-in' ? answer({ mfaRequired: true }) : undefined);
  });

  it('should never render a 2FA user as signed in before the code', async () => {
    const { result, renders } = await setup();
    expect(await call(result, password)).toMatchObject({ error: null, mfaRequired: true });
    expect(renders.some((auth) => auth.isAuthenticated || auth.user)).toBe(false);
    expect(await call(result, (auth) => auth.verifyCode('123456'))).toMatchObject({ error: null });
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('should stay signed out after a wrong code', async () => {
    const first = server.handler;
    server.handler = (url) => (url === '/api/auth/sign-in/code' ? answer({ error: 'invalid_code' }, 401) : first(url));
    const { result, renders } = await setup();
    await call(result, password);
    expect((await call(result, (auth) => auth.verifyCode('000000'))).error.code).toBe('invalid_code');
    expect(renders.some((auth) => auth.isAuthenticated)).toBe(false);
  });
});

describe('useAuth sign-up and reset', () => {
  it('should not sign in while the address has to be confirmed', async () => {
    server.handler = (url) => (url === '/api/auth/sign-up' ? answer({ confirmationSent: true }) : undefined);
    const { result } = await setup();
    expect(await call(result, (auth) => auth.signUp('a@b.c', 'secret', 'A'))).toMatchObject({ confirmationSent: true });
    expect(server.requests.at(-1).body).toStrictEqual({ email: 'a@b.c', password: 'secret', name: 'A' });
    expect(result.current.user).toBeNull();
  });

  it('should hand on the refusal of a reset request', async () => {
    server.handler = (url) => (url === '/api/auth/request-reset' ? answer({ error: 'rate_limited' }, 429) : undefined);
    const { result } = await setup();
    const { error } = await call(result, (auth) => auth.resetPasswordForEmail('a@b.c'));
    expect(error).toMatchObject({ code: 'rate_limited', status: 429 });
  });
});

describe('useAuth updateEmail', () => {
  const update = (auth) => auth.updateEmail('new@b.c', 'pw');

  it('should show the new address without ever being signed out', async () => {
    server.signedIn('u1', 'old@b.c');
    const { result, renders } = await setup();
    server.functions = async () => {
      server.session = { ...server.session, user: userOf('u1', 'new@b.c') };
      return answer({ success: true });
    };
    renders.length = 0;
    expect(await call(result, update)).toStrictEqual({ error: null });
    await flush();
    expect(result.current.user.email).toBe('new@b.c');
    expect(renders.every((auth) => auth.isAuthenticated && !auth.loading)).toBe(true);
  });

  it('should say that a mail is on its way and leave the session alone', async () => {
    server.signedIn('u1', 'old@b.c');
    const { result } = await setup();
    server.functions = async () => answer({ success: true, confirmationSent: true });
    const before = server.count('session');
    expect(await call(result, update)).toStrictEqual({ error: null, confirmationSent: true });
    expect(server.count('session')).toBe(before);
    expect(result.current.user.email).toBe('old@b.c');
  });

  it('should still succeed when the session cannot be read again', async () => {
    server.signedIn();
    const { result } = await setup();
    server.handler = (url) => (url === '/api/auth/session' ? answer({ message: 'x' }, 500) : undefined);
    expect(await call(result, update)).toStrictEqual({ error: null });
    expect(result.current.user.id).toBe('u1');
  });

  it('should not read the session again when the change is rejected', async () => {
    server.signedIn();
    server.functions = async () => answer({ error: 'code' }, 403);
    const { result } = await setup();
    const before = server.count('session');
    await call(result, update);
    expect(server.count('session')).toBe(before);
  });
});
