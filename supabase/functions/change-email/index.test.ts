import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, seen, reply, parseError, ME } from '../_test/harness.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
const OLD = 'old@b.c';
const NEW = 'new@b.c';
let authUpdates: string[];
let authResults: (null | { message: string })[];
let profileUpdates: { email: string }[];
let profileResults: (null | { message: string })[];

beforeEach(() => {
  authUpdates = [];
  authResults = [];
  profileUpdates = [];
  profileResults = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  (globalThis as any).__createClient = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: ME, email: OLD } }, error: null }),
      signInWithPassword: async () => ({ error: null }),
      admin: {
        updateUserById: async (_id: string, { email }: { email: string }) => {
          authUpdates.push(email);
          return { error: authResults.shift() ?? null };
        },
      },
    },
    from: () => ({
      update: (values: { email: string }) => ({
        eq: async () => {
          profileUpdates.push(values);
          return { error: profileResults.shift() ?? null };
        },
      }),
    }),
  });
  vi.stubGlobal('fetch', async () => json([]));
});

const call = async () => {
  const h = await loadHandler('../change-email/index.ts', ENV);
  return h(new Request('http://f', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt('aal1')}` },
    body: JSON.stringify({ newEmail: NEW, password: 'pw' }),
  }));
};
const broken = { message: 'db down' };

describe('change-email', () => {
  it('should change the address in auth and in the profile', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(authUpdates).toEqual([NEW]);
    expect(profileUpdates).toEqual([{ email: NEW }]);
  });

  it('should retry a failed profile update once', async () => {
    profileResults = [broken];
    const res = await call();
    expect(res.status).toBe(200);
    expect(authUpdates).toEqual([NEW]);
    expect(profileUpdates).toHaveLength(2);
  });

  it('should restore the old address when the profile cannot be updated', async () => {
    profileResults = [broken, broken];
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'db down' });
    expect(authUpdates).toEqual([NEW, OLD]);
    expect(profileUpdates).toHaveLength(2);
  });

  it('should report and log when the old address cannot be restored', async () => {
    profileResults = [broken, broken];
    authResults = [null, { message: 'auth down' }];
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Email changed, but the profile could not be updated' });
    expect(console.error).toHaveBeenCalledWith('Restoring the old email failed:', ME, 'auth down');
  });

  it('should leave the profile alone when auth rejects the change', async () => {
    authResults = [{ message: 'taken' }];
    const res = await call();
    expect(res.status).toBe(500);
    expect(profileUpdates).toEqual([]);
  });

  const raw = async (body: string) => {
    const h = await loadHandler('../change-email/index.ts', ENV);
    return seen(await h(new Request('http://f', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt('aal1')}` },
      body,
    })));
  };

  it.each([
    [{}],
    [{ newEmail: NEW }],
    [{ password: 'pw' }],
    [{ newEmail: '', password: 'pw' }],
  ])('should answer 400 for %o and change nothing', async (body) => {
    expect(await raw(JSON.stringify(body))).toEqual(reply(400, { error: 'newEmail and password required' }));
    expect(authUpdates).toEqual([]);
    expect(profileUpdates).toEqual([]);
  });

  it('should answer 500 for a body that is no JSON', async () => {
    expect(await raw('{nope')).toEqual(reply(500, { error: await parseError('{nope') }));
    expect(authUpdates).toEqual([]);
  });

  it('should answer with the same headers on success and on failed writes', async () => {
    expect(await seen(await call())).toEqual(reply(200, { success: true }));
    authResults = [{ message: 'taken' }];
    expect(await seen(await call())).toEqual(reply(500, { error: 'taken' }));
    profileResults = [broken, broken];
    expect(await seen(await call())).toEqual(reply(500, { error: 'db down' }));
  });
});
