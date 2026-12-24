import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, seen, reply, ME } from '../_test/harness.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
let deleted: string[];
let removed: string[][];
let signIns: { email: string; password: string }[];
let validPassword: string;
let deleteResult: () => { error: null | { message: string } };

beforeEach(() => {
  deleted = [];
  removed = [];
  signIns = [];
  validPassword = 'secret';
  deleteResult = () => ({ error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  (globalThis as any).__createClient = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: ME, email: 'me@x.de' } }, error: null }),
      signInWithPassword: async (creds: { email: string; password: string }) => {
        signIns.push(creds);
        return { error: creds.password === validPassword ? null : { message: 'bad' } };
      },
      admin: { deleteUser: async (id: string) => { deleted.push(id); return deleteResult(); } },
    },
    storage: {
      from: () => ({
        list: async () => ({ data: [{ name: 'a.png' }] }),
        remove: async (paths: string[]) => { removed.push(paths); return {}; },
      }),
    },
  });
  (globalThis as any).fetch = async () => json([]);
});

const call = async (body: unknown, raw = false) => {
  const h = await loadHandler('../delete-account/index.ts', ENV);
  return h(new Request('http://f', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt('aal1')}` },
    body: raw ? (body as string) : JSON.stringify(body),
  }));
};

describe('delete-account', () => {
  it('invalid JSON gives 400 and no deletion', async () => {
    const res = await call('{nope', true);
    expect(res.status).toBe(400);
    expect(deleted).toEqual([]);
  });

  it('missing or empty password gives 400 and no deletion', async () => {
    for (const body of [{}, { password: '' }, { password: 123 }]) {
      const res = await call(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'password required' });
    }
    expect(signIns).toEqual([]);
    expect(deleted).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('wrong password gives 403 invalid_password and no deletion', async () => {
    const res = await call({ password: 'wrong' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'invalid_password' });
    expect(deleted).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('correct password deletes the calling user', async () => {
    const res = await call({ password: 'secret' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(signIns).toEqual([{ email: 'me@x.de', password: 'secret' }]);
    expect(deleted).toEqual([ME]);
    expect(removed).toEqual([[`${ME}/a.png`]]);
  });

  it('should answer with exactly these responses', async () => {
    expect(await seen(await call('{nope', true))).toEqual(reply(400, { error: 'Invalid JSON' }));
    expect(await seen(await call(null))).toEqual(reply(400, { error: 'password required' }));
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(200, { success: true }));
  });

  it('should report a failed deletion', async () => {
    deleteResult = () => ({ error: { message: 'db down' } });
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(500, { error: 'db down' }));
    expect(console.error).not.toHaveBeenCalled();
  });

  it('should log and report an exception', async () => {
    deleteResult = () => { throw new Error('boom'); };
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(500, { error: 'boom' }));
    expect(console.error).toHaveBeenCalledWith('delete-account error:', 'boom');
  });
});
