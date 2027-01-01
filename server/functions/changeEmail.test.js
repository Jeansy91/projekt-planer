import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, fakeLogin, post, seen, reply, ME, SESSION } from './testServices.js';

let login;
let writes;
let failure;

const db = {
  query: async (sql, values) => {
    // One statement for the account and the profile, so that neither changes alone
    expect(sql).toContain('update login.users set email = $1');
    expect(sql).toContain('update public.profiles set email = $1');
    writes.push(values);
    if (failure) throw Object.assign(new Error(failure.message), failure);
    return [];
  },
};

beforeEach(() => {
  login = fakeLogin();
  writes = [];
  failure = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const raw = async (body) => seen(await post(createApp({ db, login }), 'change-email', { body }));
const call = (newEmail = 'New@B.c') => raw(JSON.stringify({ newEmail, password: 'pw' }));
const revoked = () => login.log.filter(([name]) => name === 'revoke');

describe('change-email', () => {
  it('should change the address, in lower case, and end the other sessions', async () => {
    expect(await call()).toEqual(reply(200, { success: true }));
    expect(writes).toEqual([['new@b.c', ME]]);
    expect(revoked()).toEqual([['revoke', ME, SESSION]]);
  });

  it('should refuse an address nobody could sign in with, and change nothing', async () => {
    login = fakeLogin({ acceptsEmail: () => false });
    expect(await call()).toEqual(reply(400, { error: 'Invalid email' }));
    expect(writes).toEqual([]);
    expect(revoked()).toEqual([]);
  });

  it('should refuse the address of another account', async () => {
    failure = { message: 'duplicate key', code: '23505' };
    expect(await call()).toEqual(reply(422, { error: 'A user with this email address has already been registered' }));
    expect(revoked()).toEqual([]);
  });

  it('should answer 500 for any other failure', async () => {
    failure = { message: 'db down' };
    expect(await call()).toEqual(reply(500, { error: 'Internal error' }));
    expect(revoked()).toEqual([]);
  });

  it.each([
    [{}],
    [{ newEmail: 'new@b.c' }],
    [{ password: 'pw' }],
    [{ newEmail: '', password: 'pw' }],
  ])('should answer 400 for %o and change nothing', async (body) => {
    expect(await raw(JSON.stringify(body))).toEqual(reply(400, { error: 'newEmail and password required' }));
    expect(writes).toEqual([]);
  });

  it.each(['nope', 'a@@b.de', 'a@b.de c@d.de', 123])('should answer 400 for the address %s', async (newEmail) => {
    expect(await call(newEmail)).toEqual(reply(400, { error: 'Invalid email' }));
    expect(writes).toEqual([]);
  });

  it('should answer 500 for a body that is no JSON', async () => {
    expect(await raw('{nope')).toEqual(reply(500, { error: 'Internal error' }));
    expect(writes).toEqual([]);
  });
});
