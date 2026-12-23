// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAuth } from './useAuth';

const sb = vi.hoisted(() => ({ getSession: vi.fn(), invoke: vi.fn(), authListener: null }));

vi.mock('../data/supabase', () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { id: 'u1' }, error: null }),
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
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: null }) },
      },
      functions: { invoke: sb.invoke },
      from: () => query,
    },
  };
});

const withSession = () => sb.getSession.mockResolvedValue({ data: { session: { access_token: 'tok' } } });
const withoutSession = () => sb.getSession.mockResolvedValue({ data: { session: null } });

const succeed = (data = { success: true }) => sb.invoke.mockResolvedValue({ data, error: null });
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
