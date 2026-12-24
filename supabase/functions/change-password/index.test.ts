import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, seen, reply, parseError, ME } from '../_test/harness.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
let updates: unknown[][];
let signIns: unknown[];
let updateResult: () => { error: null | { message: string } };
let clients: number;

beforeEach(() => {
  updates = [];
  signIns = [];
  clients = 0;
  updateResult = () => ({ error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  (globalThis as any).__createClient = () => {
    clients++;
    return {
      auth: {
        getUser: async () => ({ data: { user: { id: ME, email: 'me@x.de' } }, error: null }),
        signInWithPassword: async (c: unknown) => { signIns.push(c); return { error: null }; },
        admin: { updateUserById: async (...args: unknown[]) => { updates.push(args); return updateResult(); } },
      },
    };
  };
  vi.stubGlobal('fetch', async () => json([]));
});

const call = async (body: string) => {
  const h = await loadHandler('../change-password/index.ts', ENV);
  return seen(await h(new Request('http://f', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt('aal1')}` },
    body,
  })));
};
const ok = JSON.stringify({ oldPassword: 'pw', newPassword: 'next' });

describe('change-password', () => {
  it('should set the new password of the calling user', async () => {
    expect(await call(ok)).toEqual(reply(200, { success: true }));
    expect(signIns).toEqual([{ email: 'me@x.de', password: 'pw' }]);
    expect(updates).toEqual([[ME, { password: 'next' }]]);
  });

  it('should only check the old password in verify-only mode', async () => {
    expect(await call(JSON.stringify({ oldPassword: 'pw', verifyOnly: true }))).toEqual(reply(200, { success: true }));
    expect(signIns).toEqual([{ email: 'me@x.de', password: 'pw' }]);
    expect(updates).toEqual([]);
  });

  it.each([
    [{}, 'oldPassword required'],
    [{ newPassword: 'next' }, 'oldPassword required'],
    [{ verifyOnly: true }, 'oldPassword required'],
    [{ oldPassword: 'pw' }, 'newPassword required'],
    [{ oldPassword: 'pw', newPassword: '' }, 'newPassword required'],
  ])('should answer 400 for %o before any lookup', async (body, error) => {
    expect(await call(JSON.stringify(body))).toEqual(reply(400, { error }));
    expect(clients).toBe(0);
  });

  it('should report a rejected update', async () => {
    updateResult = () => ({ error: { message: 'too weak' } });
    expect(await call(ok)).toEqual(reply(500, { error: 'too weak' }));
  });

  it('should answer 500 when the update throws', async () => {
    updateResult = () => { throw new Error('boom'); };
    expect(await call(ok)).toEqual(reply(500, { error: 'boom' }));
  });

  it('should answer 500 for a body that is no JSON', async () => {
    expect(await call('{nope')).toEqual(reply(500, { error: await parseError('{nope') }));
    expect(clients).toBe(0);
  });
});
