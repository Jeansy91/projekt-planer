import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, fakeLogin, post, seen, reply, ME } from './testServices.js';

let login;
let deleted;
let removed;
let deleteResult;
let removeResult;

const db = {
  query: async (sql, [id]) => {
    // Both accounts hold the address
    expect(sql).toContain('delete from auth.users where id = $1');
    expect(sql).toContain('delete from login.users where id = $1');
    deleteResult();
    deleted.push(id);
    return [];
  },
};
const avatars = { remove: async (userId) => { removeResult(); removed.push(userId); } };

beforeEach(() => {
  login = fakeLogin({ passwordMatches: (_id, password) => password === 'secret' });
  deleted = [];
  removed = [];
  deleteResult = () => {};
  removeResult = () => {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const call = async (body, raw = false) =>
  seen(await post(createApp({ login, db, avatars }), 'delete-account', { body: raw ? body : JSON.stringify(body) }));

describe('delete-account', () => {
  it('invalid JSON gives 400 and no deletion', async () => {
    expect(await call('{nope', true)).toEqual(reply(400, { error: 'Invalid JSON' }));
    expect(deleted).toEqual([]);
  });

  it('missing or empty password gives 400 and no deletion', async () => {
    for (const body of [null, {}, { password: '' }, { password: 123 }]) {
      expect(await call(body)).toEqual(reply(400, { error: 'password required' }));
    }
    expect(deleted).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('wrong password gives 403 invalid_password and no deletion', async () => {
    expect(await call({ password: 'wrong' })).toEqual(reply(403, { error: 'invalid_password' }));
    expect(deleted).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('correct password deletes the calling user', async () => {
    expect(await call({ password: 'secret' })).toEqual(reply(200, { success: true }));
    expect(deleted).toEqual([ME]);
    expect(removed).toEqual([ME]);
    expect(login.log).toContainEqual(['revoke', ME]);
  });

  it('should delete the account even if the picture cannot be removed', async () => {
    removeResult = () => { throw new Error('read-only file system'); };
    expect((await call({ password: 'secret' })).status).toBe(200);
    expect(deleted).toEqual([ME]);
    expect(removed).toEqual([]);
  });

  it('should keep the picture of an account that could not be deleted', async () => {
    deleteResult = () => { throw new Error('db down'); };
    expect((await call({ password: 'secret' })).status).toBe(500);
    expect(removed).toEqual([]);
  });
});
