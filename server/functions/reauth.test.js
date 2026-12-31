import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createApp, post, jwt, json, seen, reply, preflight, stubServices, factorsPath, ME,
} from './testServices.js';

// The checks before any write, shared by the functions that ask for the password again
const USER = { id: ME, email: 'me@x.de' };

let log;
let calls;
let session;
let signIn;
let factors;

beforeEach(() => {
  log = [];
  session = () => json(USER);
  signIn = () => json({ access_token: 'x' });
  factors = () => json([]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const route = (name, respond) => (call) => {
    log.push(typeof name === 'function' ? name(call) : name);
    return respond();
  };
  calls = stubServices({
    'GET /user': route('getUser', () => session()),
    [`GET ${factorsPath}`]: route('factors', () => factors()),
    'POST /token': route(({ body }) => `signIn ${body.email} ${body.password}`, () => signIn()),
    [`PUT /admin/users/${ME}`]: route('updateUser', () => json({})),
    [`DELETE /admin/users/${ME}`]: route('deleteUser', () => json({})),
    'POST /object/list/avatars': route('listAvatars', () => json([{ name: 'a.png' }])),
    'DELETE /object/avatars': route('removeAvatars', () => json([])),
  });
});

afterEach(() => vi.unstubAllGlobals());

const verified = () => json([{ factor_type: 'totp', status: 'verified' }]);
const db = { query: async () => { log.push('updateProfile'); return []; } };

describe.each([
  ['change-email', { newEmail: 'new@x.de', password: 'pw' }, ['updateUser', 'updateProfile']],
  ['change-password', { oldPassword: 'pw', newPassword: 'next' }, ['updateUser']],
  ['delete-account', { password: 'pw' }, ['listAvatars', 'removeAvatars', 'deleteUser']],
])('%s: checks before writing', (name, body, writes) => {
  const call = async ({ method = 'POST', auth = `Bearer ${jwt('aal1')}` } = {}) => seen(await post(createApp({ db }), name, {
    method, auth, body: method === 'POST' ? JSON.stringify(body) : undefined,
  }));
  const checked = ['getUser', 'factors', 'signIn me@x.de pw'];

  it('should answer the preflight without touching anything', async () => {
    expect(await call({ method: 'OPTIONS', auth: null })).toEqual(preflight);
    expect(log).toEqual([]);
  });

  it('should check session, second factor and password in this order, then write', async () => {
    expect(await call()).toEqual(reply(200, { success: true }));
    expect(log).toEqual([...checked, ...writes]);
    // Only the session check acts with the token of the user
    expect(calls[0].headers.authorization).toBe(`Bearer ${jwt('aal1')}`);
    for (const { headers } of calls.slice(1)) expect(headers.authorization).toBe('Bearer svc');
  });

  it('should reject a request without Authorization header', async () => {
    expect(await call({ auth: null })).toEqual(reply(401, { error: 'Missing authorization' }));
    expect(log).toEqual([]);
  });

  it.each([
    ['the token is rejected', () => json({ msg: 'jwt expired' }, 401)],
    ['there is no user', () => json(null)],
    ['the user has no address', () => json({ id: ME })],
  ])('should answer 401 when %s', async (_label, result) => {
    session = result;
    expect(await call()).toEqual(reply(401, { error: 'Unauthorized' }));
    expect(log).toEqual(['getUser']);
  });

  it('should require aal2 from a user with a verified factor', async () => {
    factors = verified;
    expect(await call()).toEqual(reply(403, { error: 'MFA verification required' }));
    expect(log).toEqual(['getUser', 'factors']);
  });

  it('should accept an aal2 token from a user with a verified factor', async () => {
    factors = verified;
    expect(await call({ auth: `Bearer ${jwt('aal2')}` })).toEqual(reply(200, { success: true }));
  });

  it('should reject a token it cannot decode', async () => {
    factors = verified;
    expect(await call({ auth: 'Bearer junk' })).toEqual(reply(401, { error: 'Invalid token' }));
    expect(log).toEqual(['getUser', 'factors']);
  });

  it('should fail closed when the factors cannot be read', async () => {
    factors = () => json({}, 500);
    expect(await call()).toEqual(reply(503, { error: 'MFA check failed' }));
    expect(log).toEqual(['getUser', 'factors']);
  });

  it('should answer 403 for a wrong password', async () => {
    signIn = () => json({ error_description: 'Invalid login credentials' }, 400);
    expect(await call()).toEqual(reply(403, { error: 'invalid_password' }));
    expect(log).toEqual(checked);
  });

  it.each([
    ['the session check', () => { session = () => { throw new Error('boom'); }; }],
    ['the factor lookup', () => { factors = () => { throw new Error('boom'); }; }],
    ['the password check', () => { signIn = () => { throw new Error('boom'); }; }],
  ])('should answer 500 when %s throws', async (_label, arrange) => {
    arrange();
    expect(await call()).toEqual(reply(500, { error: 'Internal error' }));
    expect(log).not.toEqual(expect.arrayContaining([writes[0]]));
  });
});
