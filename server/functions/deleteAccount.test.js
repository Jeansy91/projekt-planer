import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, post, json, seen, reply, stubServices, factorsPath, ME } from './testServices.js';

let deleted;
let removed;
let signIns;
let validPassword;
let deleteResult;
let removeResult;

beforeEach(() => {
  deleted = [];
  removed = [];
  signIns = [];
  validPassword = 'secret';
  deleteResult = () => json({});
  removeResult = () => {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
  stubServices({
    'GET /user': () => json({ id: ME, email: 'me@x.de' }),
    [`GET ${factorsPath}`]: () => json([]),
    'POST /token': ({ body }) => {
      signIns.push(body);
      return body.password === validPassword ? json({}) : json({ msg: 'bad' }, 400);
    },
    [`DELETE /admin/users/${ME}`]: () => { deleted.push(ME); return deleteResult(); },
  });
});

afterEach(() => vi.unstubAllGlobals());

const avatars = { remove: async (userId) => { removeResult(); removed.push(userId); } };

const call = (body, raw = false) =>
  post(createApp({ avatars }), 'delete-account', { body: raw ? body : JSON.stringify(body) });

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
    expect(removed).toEqual([ME]);
  });

  it('should delete the account even if the picture cannot be removed', async () => {
    removeResult = () => { throw new Error('read-only file system'); };
    expect((await call({ password: 'secret' })).status).toBe(200);
    expect(deleted).toEqual([ME]);
    expect(removed).toEqual([]);
  });

  it('should keep the picture of an account that could not be deleted', async () => {
    deleteResult = () => json({ msg: 'db down' }, 500);
    expect((await call({ password: 'secret' })).status).toBe(500);
    expect(removed).toEqual([]);
  });

  it('should answer with exactly these responses', async () => {
    expect(await seen(await call('{nope', true))).toEqual(reply(400, { error: 'Invalid JSON' }));
    expect(await seen(await call(null))).toEqual(reply(400, { error: 'password required' }));
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(200, { success: true }));
  });

  it('should report a failed deletion', async () => {
    deleteResult = () => json({ msg: 'db down' }, 500);
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(500, { error: 'db down' }));
    expect(console.error).not.toHaveBeenCalled();
  });

  it('should log and report an exception', async () => {
    deleteResult = () => { throw new Error('boom'); };
    expect(await seen(await call({ password: 'secret' }))).toEqual(reply(500, { error: 'Internal error' }));
    expect(console.error).toHaveBeenCalledWith('delete-account error:', 'boom');
  });
});
