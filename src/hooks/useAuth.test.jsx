// @vitest-environment jsdom
import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAuth } from './useAuth';

const sb = vi.hoisted(() => ({
  getSession: vi.fn(), invoke: vi.fn(), getAal: vi.fn(), signOut: vi.fn(), verify: vi.fn(), profile: vi.fn(), refresh: vi.fn(), authListener: null,
}));

vi.mock('../data/supabase', () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: () => sb.profile(),
  };
  return {
    isSupabaseConfigured: true,
    supabase: {
      auth: {
        getSession: sb.getSession,
        onAuthStateChange: (listener) => {
          sb.authListener = listener;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        signOut: sb.signOut,
        refreshSession: sb.refresh,
        mfa: {
          getAuthenticatorAssuranceLevel: sb.getAal,
          challenge: async () => ({ data: { id: 'c1' }, error: null }),
          verify: sb.verify,
        },
      },
      functions: { invoke: sb.invoke },
      from: () => query,
    },
  };
});

const withSession = () => sb.getSession.mockResolvedValue({ data: { session: { access_token: 'tok' } } });
const withoutSession = () => sb.getSession.mockResolvedValue({ data: { session: null } });

const succeed = (data = { success: true }) => sb.invoke.mockResolvedValue({ data, error: null });
const level = (currentLevel, nextLevel) => ({ data: { currentLevel, nextLevel }, error: null });
const dataError = () => sb.invoke.mockResolvedValue({ data: { error: 'code_from_data' }, error: null });
const non2xx = () => {
  const json = vi.fn(async () => ({ error: 'code_from_context' }));
  sb.invoke.mockResolvedValue({ data: null, error: { message: 'non-2xx', context: { json } } });
  return json;
};

const setup = async () => {
  const { result } = renderHook(() => useAuth());
  await act(async () => { sb.authListener('SIGNED_IN', { user: { id: 'u1' } }); });
  return result;
};

const call = async (result, run) => {
  let value;
  await act(async () => { value = await run(result.current); });
  return value;
};

beforeEach(() => {
  sb.getSession.mockReset();
  sb.invoke.mockReset();
  sb.getAal.mockReset().mockResolvedValue(level('aal1', 'aal1'));
  sb.signOut.mockReset().mockResolvedValue({ error: null });
  sb.verify.mockReset();
  sb.refresh.mockReset().mockResolvedValue({ error: null });
  sb.profile.mockReset().mockResolvedValue({ data: { id: 'u1' }, error: null });
  withSession();
});

const callers = [
  {
    label: 'updatePassword',
    run: (auth) => auth.updatePassword('new-pw', 'old-pw'),
    name: 'change-password',
    body: { oldPassword: 'old-pw', newPassword: 'new-pw' },
    success: { error: null },
    dataError: { error: { message: 'code_from_data' } },
    non2xx: { error: { message: 'code_from_context' } },
  },
  {
    label: 'verifyPassword',
    run: (auth) => auth.verifyPassword('pw'),
    name: 'change-password',
    body: { oldPassword: 'pw', verifyOnly: true },
    success: { error: null },
    dataError: { error: 'code_from_data' },
    non2xx: { error: 'code_from_context' },
  },
  {
    label: 'updateEmail',
    run: (auth) => auth.updateEmail('a@b.c', 'pw'),
    name: 'change-email',
    body: { newEmail: 'a@b.c', password: 'pw' },
    success: { error: null },
    dataError: { error: { message: 'code_from_data' } },
    non2xx: { error: { message: 'code_from_context' } },
  },
  {
    label: 'deleteAccount',
    run: (auth) => auth.deleteAccount('pw'),
    name: 'delete-account',
    body: { password: 'pw' },
    success: { error: null },
    dataError: { error: 'code_from_data' },
    non2xx: { error: 'code_from_context' },
  },
  {
    label: 'enrollMfa',
    run: (auth) => auth.enrollMfa(),
    name: 'enroll-mfa',
    body: { action: 'enroll' },
    data: { factorId: 'f1', qr: 'qr' },
    success: { factorId: 'f1', qr: 'qr', error: null },
    dataError: { error: 'code_from_data' },
    non2xx: { error: 'code_from_context' },
  },
  {
    label: 'getMfaFactors',
    run: (auth) => auth.getMfaFactors(),
    name: 'enroll-mfa',
    body: { action: 'list' },
    data: { factors: [{ id: 'f1' }] },
    success: [{ id: 'f1' }],
    dataError: null,
    non2xx: null,
  },
  {
    label: 'unenrollMfa',
    run: (auth) => auth.unenrollMfa('f1'),
    name: 'enroll-mfa',
    body: { action: 'unenroll', factorId: 'f1' },
    success: { error: null },
    dataError: { error: 'code_from_data' },
    non2xx: { error: 'code_from_context' },
  },
];

describe.each(callers)('useAuth $label edge function call', (c) => {
  it('sends the session token', async () => {
    succeed(c.data);
    const result = await setup();
    await call(result, c.run);
    expect(sb.invoke.mock.calls).toStrictEqual([
      [c.name, { body: c.body, headers: { Authorization: 'Bearer tok' } }],
    ]);
  });

  it('sends no authorization header without a session', async () => {
    withoutSession();
    succeed(c.data);
    const result = await setup();
    await call(result, c.run);
    expect(sb.invoke.mock.calls).toStrictEqual([[c.name, { body: c.body, headers: {} }]]);
  });

  it('returns the success result', async () => {
    succeed(c.data);
    const result = await setup();
    expect(await call(result, c.run)).toStrictEqual(c.success);
  });

  it('returns the failure result for data.error', async () => {
    dataError();
    const result = await setup();
    expect(await call(result, c.run)).toStrictEqual(c.dataError);
  });

  it('returns the failure result for a non-2xx response', async () => {
    const json = non2xx();
    const result = await setup();
    expect(await call(result, c.run)).toStrictEqual(c.non2xx);
    expect(json).toHaveBeenCalledTimes(1);
  });
});

describe('useAuth deleteAccount', () => {
  const remove = (auth) => auth.deleteAccount('pw');

  it('clears the user and profile on success', async () => {
    succeed();
    const result = await setup();
    expect(result.current.user).toStrictEqual({ id: 'u1' });
    await call(result, remove);
    expect(result.current.user).toBeNull();
    expect(result.current.profile).toBeNull();
  });

  it.each([['data.error', dataError], ['a non-2xx response', non2xx]])('keeps the user for %s', async (_label, fail) => {
    fail();
    const result = await setup();
    await call(result, remove);
    expect(result.current.user).toStrictEqual({ id: 'u1' });
  });

  it('falls back to the error message when the context body is not JSON', async () => {
    const json = async () => { throw new SyntaxError('bad json'); };
    sb.invoke.mockResolvedValue({ data: null, error: { message: 'non-2xx', context: { json } } });
    const result = await setup();
    expect(await call(result, remove)).toStrictEqual({ error: 'non-2xx' });
  });
});

const session = (id = 'u1', token = 't1') => ({ access_token: token, user: { id } });
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

// Records every render so that short-lived states are caught too
const watch = () => {
  const renders = [];
  const { result } = renderHook(() => {
    const auth = useAuth();
    renders.push(auth);
    return auth;
  });
  return { result, renders };
};
const emit = async (event, value = session()) => { await act(async () => { sb.authListener(event, value); }); };

const aalFailures = [
  ['returns an error', () => sb.getAal.mockResolvedValue({ data: null, error: new Error('offline') })],
  ['throws', () => sb.getAal.mockRejectedValue(new Error('offline'))],
];

describe('useAuth 2FA check', () => {
  it('should not count as signed in while the check is running', async () => {
    const check = deferred();
    sb.getAal.mockReturnValue(check.promise);
    const { result } = watch();
    await emit('SIGNED_IN');
    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.loading).toBe(true);
    await act(async () => { check.resolve(level('aal1', 'aal1')); });
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('should never render a 2FA user as signed in', async () => {
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
    const { result, renders } = watch();
    await emit('SIGNED_IN');
    expect(renders.some((auth) => auth.isAuthenticated)).toBe(false);
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.mfaCheckFailed).toBe(false);
    expect(result.current.user).toStrictEqual({ id: 'u1' });
  });

  it.each(aalFailures)('should require a retry when the check %s', async (_label, fail) => {
    fail();
    const { result, renders } = watch();
    await emit('INITIAL_SESSION');
    expect(renders.some((auth) => auth.isAuthenticated)).toBe(false);
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.mfaCheckFailed).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(sb.signOut).not.toHaveBeenCalled();
  });

  it('should sign a user without 2FA in after a successful retry', async () => {
    sb.getAal.mockResolvedValueOnce({ data: null, error: new Error('offline') });
    const { result } = watch();
    await emit('INITIAL_SESSION');
    await act(async () => { await result.current.retryMfaCheck(); });
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.mfaCheckFailed).toBe(false);
    expect(result.current.profile).toStrictEqual({ id: 'u1' });
  });

  it('should recover by itself on the next token refresh', async () => {
    sb.getAal.mockRejectedValueOnce(new Error('offline'));
    const { result } = watch();
    await emit('SIGNED_IN');
    await emit('TOKEN_REFRESHED', session('u1', 't2'));
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('should sign out a restored session that turns out to need 2FA on retry', async () => {
    sb.getAal.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(level('aal1', 'aal2'));
    const { result } = watch();
    await emit('INITIAL_SESSION');
    await act(async () => { await result.current.retryMfaCheck(); });
    expect(sb.signOut).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
  });

  it('should sign out a restored session without the second factor', async () => {
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
    const { result, renders } = watch();
    await emit('INITIAL_SESSION');
    expect(sb.signOut).toHaveBeenCalledTimes(1);
    expect(renders.some((auth) => auth.user)).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  it.each([
    ['returns an error', () => sb.signOut.mockResolvedValueOnce({ error: new Error('offline') })],
    ['throws', () => sb.signOut.mockRejectedValueOnce(new Error('offline'))],
  ])('should sign out this device when the global sign-out %s', async (_label, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fail();
    const { result } = watch();
    await emit('SIGNED_IN');
    await act(async () => { await result.current.signOut(); });
    expect(sb.signOut.mock.calls).toStrictEqual([[], [{ scope: 'local' }]]);
    expect(result.current.user).toBeNull();
    vi.restoreAllMocks();
  });

  it('should drop the restored session on this device when the global sign-out fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
    sb.signOut.mockResolvedValueOnce({ error: new Error('offline') });
    const { result } = watch();
    await emit('INITIAL_SESSION');
    expect(sb.signOut.mock.calls).toStrictEqual([[], [{ scope: 'local' }]]);
    expect(result.current.user).toBeNull();
    vi.restoreAllMocks();
  });

  it.each(['SIGNED_IN', 'TOKEN_REFRESHED'])('should still sign out the restored session when %s overtakes its check', async (event) => {
    const first = deferred();
    sb.getAal.mockReturnValueOnce(first.promise).mockResolvedValue(level('aal1', 'aal2'));
    watch();
    await emit('INITIAL_SESSION');
    await emit(event);
    await act(async () => { first.resolve(level('aal1', 'aal2')); });
    expect(sb.signOut).toHaveBeenCalledTimes(1);
  });

  it('should keep the user signed in through a token refresh', async () => {
    const { result, renders } = watch();
    await emit('INITIAL_SESSION');
    const check = deferred();
    sb.getAal.mockReturnValue(check.promise);
    renders.length = 0;
    await emit('TOKEN_REFRESHED', session('u1', 't2'));
    await act(async () => { check.resolve(level('aal1', 'aal1')); });
    expect(renders.every((auth) => auth.isAuthenticated && !auth.loading && auth.profile)).toBe(true);
    expect(result.current.isAuthenticated).toBe(true);
  });

  it.each(aalFailures)('should keep the previous answer when a later check %s', async (_label, fail) => {
    const { result, renders } = watch();
    await emit('SIGNED_IN');
    fail();
    renders.length = 0;
    await emit('TOKEN_REFRESHED', session('u1', 't2'));
    expect(renders.every((auth) => auth.isAuthenticated)).toBe(true);
    expect(result.current.mfaCheckFailed).toBe(false);
  });

  it.each([
    ['a stale "not needed"', level('aal1', 'aal1'), level('aal1', 'aal2'), true],
    ['a stale "needed"', level('aal1', 'aal2'), level('aal2', 'aal2'), false],
    ['a stale failure', { data: null, error: new Error('offline') }, level('aal1', 'aal1'), false],
  ])('should ignore %s result that arrives last', async (_label, older, newer, required) => {
    const first = deferred();
    sb.getAal.mockReturnValueOnce(first.promise).mockResolvedValue(newer);
    const { result } = watch();
    await emit('SIGNED_IN');
    await emit('SIGNED_IN', session('u1', 't2'));
    await act(async () => { first.resolve(older); });
    expect(result.current.mfaRequired).toBe(required);
    expect(result.current.mfaCheckFailed).toBe(false);
  });

  it('should not bring a user back whose check finishes after the sign-out', async () => {
    const check = deferred();
    sb.getAal.mockReturnValue(check.promise);
    const { result } = watch();
    await emit('SIGNED_IN');
    await emit('SIGNED_OUT', null);
    await act(async () => { check.resolve(level('aal1', 'aal1')); });
    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('should drop a profile that arrives after the sign-out', async () => {
    const load = deferred();
    sb.profile.mockReturnValue(load.promise);
    const { result } = watch();
    await emit('SIGNED_IN');
    await act(async () => { await result.current.signOut(); });
    await act(async () => { load.resolve({ data: { id: 'u1' }, error: null }); });
    expect(result.current.profile).toBeNull();
    expect(result.current.user).toBeNull();
  });

  it('should hide the previous account while another one is checked', async () => {
    const { result } = watch();
    await emit('SIGNED_IN');
    sb.getAal.mockReturnValue(new Promise(() => {}));
    await emit('SIGNED_IN', session('u2', 't2'));
    expect(result.current.user).toBeNull();
    expect(result.current.profile).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  const verify = async (result) => {
    await act(async () => { await result.current.verifyMfa('f1', '123456'); });
  };

  it('should be signed in after verifying the code', async () => {
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
    sb.verify.mockImplementation(async () => {
      sb.authListener('MFA_CHALLENGE_VERIFIED', session('u1', 't2'));
      return { error: null };
    });
    const { result } = watch();
    await emit('SIGNED_IN');
    await verify(result);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.mfaRequired).toBe(false);
  });

  it('should keep blocking when the token is refreshed during a rejected code', async () => {
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
    sb.verify.mockImplementation(async () => {
      sb.authListener('TOKEN_REFRESHED', session('u1', 't2'));
      return { error: { message: 'bad code' } };
    });
    const { result } = watch();
    await emit('SIGNED_IN');
    await verify(result);
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
  });
});

// Just enough of the Web Locks API: one list of held locks, shared by all hooks like by tabs
const fakeLocks = () => {
  const held = [];
  return {
    held,
    request: async (name, _options, run) => {
      const lock = { name };
      held.push(lock);
      try { await run(lock); } finally { held.splice(held.indexOf(lock), 1); }
    },
    query: async () => ({ held: [...held], pending: [] }),
  };
};

describe('useAuth 2FA challenge in a second tab', () => {
  let locks;
  beforeEach(() => {
    locks = fakeLocks();
    vi.stubGlobal('navigator', { locks });
    sb.getAal.mockResolvedValue(level('aal1', 'aal2'));
  });
  afterEach(() => vi.unstubAllGlobals());

  // A tab in which the password was just entered and that now asks for the code
  const waitingTab = async () => {
    const tab = watch();
    await emit('INITIAL_SESSION', null);
    await emit('SIGNED_IN');
    return tab;
  };

  it('should ask for the code in the new tab instead of signing out', async () => {
    await waitingTab();
    const { result, renders } = watch();
    await emit('INITIAL_SESSION');
    expect(sb.signOut).not.toHaveBeenCalled();
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.user).toStrictEqual({ id: 'u1' });
    expect(result.current.loading).toBe(false);
    expect(renders.some((auth) => auth.isAuthenticated)).toBe(false);
    expect(locks.held).toHaveLength(2);
  });

  it('should keep the joined session when the same token is announced again', async () => {
    await waitingTab();
    const second = watch();
    await emit('INITIAL_SESSION');
    await emit('SIGNED_IN');
    expect(sb.signOut).not.toHaveBeenCalled();
    expect(second.result.current.mfaRequired).toBe(true);
    expect(second.result.current.isAuthenticated).toBe(false);
  });

  it('should follow when the code is confirmed or the challenge is cancelled elsewhere', async () => {
    await waitingTab();
    const { result } = watch();
    await emit('INITIAL_SESSION');
    sb.getAal.mockResolvedValue(level('aal2', 'aal2'));
    await emit('MFA_CHALLENGE_VERIFIED', session('u1', 't2'));
    expect(result.current.isAuthenticated).toBe(true);
    await emit('SIGNED_OUT', null);
    expect(result.current.user).toBeNull();
  });

  it('should follow a code confirmed elsewhere while its own storage still holds the old session', async () => {
    await waitingTab();
    const { result } = watch();
    await emit('INITIAL_SESSION');
    const token = `header.${btoa(JSON.stringify({ aal: 'aal2' }))}.signature`;
    await emit('MFA_CHALLENGE_VERIFIED', session('u1', token));
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('should release the lock once the challenge is over', async () => {
    await waitingTab();
    expect(locks.held).toHaveLength(1);
    await emit('SIGNED_OUT', null);
    expect(locks.held).toHaveLength(0);
  });

  it('should sign out a reloaded tab when no other tab waits', async () => {
    const tab = renderHook(() => useAuth());
    await emit('INITIAL_SESSION', null);
    await emit('SIGNED_IN');
    await act(async () => { tab.unmount(); });
    expect(locks.held).toHaveLength(0);
    watch();
    await emit('INITIAL_SESSION');
    expect(sb.signOut).toHaveBeenCalledTimes(1);
  });

  it('should not count its own lock or a restored token announced before the initial session', async () => {
    const { result } = watch();
    await emit('SIGNED_IN');
    expect(locks.held).toHaveLength(0);
    await emit('INITIAL_SESSION');
    expect(sb.signOut).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
  });

  it('should work in StrictMode', async () => {
    renderHook(() => useAuth(), { wrapper: StrictMode });
    await emit('INITIAL_SESSION', null);
    await emit('SIGNED_IN');
    expect(locks.held).toHaveLength(1);
  });

  it.each([
    ['is missing', () => vi.stubGlobal('navigator', {})],
    ['throws', () => { locks.query = async () => { throw new Error('denied'); }; }],
  ])('should sign out as before when the Web Locks API %s', async (_label, breakIt) => {
    await waitingTab();
    breakIt();
    watch();
    await emit('INITIAL_SESSION');
    expect(sb.signOut).toHaveBeenCalledTimes(1);
  });
});

describe('useAuth updateEmail', () => {
  const update = async (result) => {
    let value;
    await act(async () => { value = await result.current.updateEmail('new@b.c', 'pw'); });
    return value;
  };

  it('should show the new address without asking for 2FA again', async () => {
    sb.getAal.mockResolvedValue(level('aal2', 'aal2'));
    succeed();
    const { result, renders } = watch();
    await emit('SIGNED_IN', { access_token: 't1', user: { id: 'u1', email: 'old@b.c' } });
    sb.refresh.mockImplementation(async () => {
      sb.authListener('TOKEN_REFRESHED', { access_token: 't2', user: { id: 'u1', email: 'new@b.c' } });
      return { error: null };
    });
    renders.length = 0;
    expect(await update(result)).toStrictEqual({ error: null });
    expect(result.current.user.email).toBe('new@b.c');
    expect(renders.every((auth) => auth.isAuthenticated && !auth.mfaRequired && !auth.loading)).toBe(true);
  });

  it.each([
    ['returns an error', () => sb.refresh.mockResolvedValue({ error: new Error('offline') })],
    ['throws', () => sb.refresh.mockRejectedValue(new Error('offline'))],
  ])('should still succeed when renewing the session %s', async (_label, fail) => {
    succeed();
    fail();
    const { result } = watch();
    await emit('SIGNED_IN');
    expect(await update(result)).toStrictEqual({ error: null });
    expect(sb.refresh).toHaveBeenCalledTimes(1);
  });

  it('should not renew the session when the change is rejected', async () => {
    dataError();
    const { result } = watch();
    await emit('SIGNED_IN');
    await update(result);
    expect(sb.refresh).not.toHaveBeenCalled();
  });
});
