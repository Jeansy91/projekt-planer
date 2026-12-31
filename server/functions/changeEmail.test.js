import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, post, json, seen, reply, stubServices, factorsPath, ME } from './testServices.js';

const OLD = 'old@b.c';
const NEW = 'new@b.c';
let authUpdates;
let authResults;
let profileUpdates;
let profileResults;

const db = {
  query: async (sql, [email, id]) => {
    expect(sql).toBe('update public.profiles set email = $1 where id = $2');
    expect(id).toBe(ME);
    profileUpdates.push({ email });
    const failure = profileResults.shift();
    if (failure) throw new Error(failure.message);
    return [];
  },
};

beforeEach(() => {
  authUpdates = [];
  authResults = [];
  profileUpdates = [];
  profileResults = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  stubServices({
    'GET /user': () => json({ id: ME, email: OLD }),
    [`GET ${factorsPath}`]: () => json([]),
    'POST /token': () => json({}),
    [`PUT /admin/users/${ME}`]: ({ body }) => {
      authUpdates.push(body.email);
      const failure = authResults.shift();
      return failure ? json({ msg: failure.message }, 422) : json({});
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const raw = async (body) => seen(await post(createApp({ db }), 'change-email', { body }));
const call = () => post(createApp({ db }), 'change-email', { body: JSON.stringify({ newEmail: NEW, password: 'pw' }) });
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
    expect(await res.json()).toEqual({ error: 'Internal error' });
    expect(authUpdates).toEqual([NEW, OLD]);
    expect(profileUpdates).toHaveLength(2);
  });

  it('should report and log when the old address cannot be restored', async () => {
    profileResults = [broken, broken];
    authResults = [null, { message: 'auth down' }];
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Email changed, but the profile could not be updated' });
    expect(console.error).toHaveBeenCalledWith(`Restoring the old email failed: ${ME}`, 'auth down');
  });

  it('should leave the profile alone when auth rejects the change', async () => {
    authResults = [{ message: 'taken' }];
    const res = await call();
    expect(res.status).toBe(500);
    expect(profileUpdates).toEqual([]);
  });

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
    expect(await raw('{nope')).toEqual(reply(500, { error: 'Internal error' }));
    expect(authUpdates).toEqual([]);
  });

  it('should answer with the same headers on success and on failed writes', async () => {
    expect(await seen(await call())).toEqual(reply(200, { success: true }));
    authResults = [{ message: 'taken' }];
    expect(await seen(await call())).toEqual(reply(500, { error: 'taken' }));
    profileResults = [broken, broken];
    expect(await seen(await call())).toEqual(reply(500, { error: 'Internal error' }));
  });
});
