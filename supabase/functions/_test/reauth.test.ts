import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, seen, reply, preflight, ME } from './harness.ts';

// The checks before any write, shared by the functions that ask for the password again
const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
const ADMIN_OPTIONS = { auth: { autoRefreshToken: false, persistSession: false } };
const USER = { id: ME, email: 'me@x.de' };

let log: string[];
let clients: unknown[][];
let session: () => unknown;
let signIn: () => unknown;
let factors: () => Response;

beforeEach(() => {
  log = [];
  clients = [];
  session = () => ({ data: { user: USER }, error: null });
  signIn = () => ({ error: null });
  factors = () => json([]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const write = (name: string, result: unknown = { error: null }) => async () => { log.push(name); return result; };
  (globalThis as any).__createClient = (...args: unknown[]) => {
    clients.push(args);
    return {
      auth: {
        getUser: async () => { log.push('getUser'); return session(); },
        signInWithPassword: async (c: { email: string; password: string }) => {
          log.push(`signIn ${c.email} ${c.password}`);
          return signIn();
        },
        admin: { updateUserById: write('updateUser'), deleteUser: write('deleteUser') },
      },
      from: () => ({ update: () => ({ eq: write('updateProfile') }) }),
      storage: { from: () => ({ list: write('listAvatars', { data: [{ name: 'a.png' }] }), remove: write('removeAvatars') }) },
    };
  };
  vi.stubGlobal('fetch', async () => { log.push('factors'); return factors(); });
});

const verified = () => json([{ factor_type: 'totp', status: 'verified' }]);

describe.each([
  ['change-email', { newEmail: 'new@x.de', password: 'pw' }, ['updateUser', 'updateProfile']],
  ['change-password', { oldPassword: 'pw', newPassword: 'next' }, ['updateUser']],
  ['delete-account', { password: 'pw' }, ['listAvatars', 'removeAvatars', 'deleteUser']],
])('%s: checks before writing', (name, body, writes) => {
  const call = async ({ method = 'POST', auth = `Bearer ${jwt('aal1')}` as string | null } = {}) => {
    const h = await loadHandler(`../${name}/index.ts`, ENV);
    return seen(await h(new Request('http://f', {
      method,
      headers: auth === null ? {} : { Authorization: auth },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
    })));
  };
  const checked = ['getUser', 'factors', 'signIn me@x.de pw'];

  it('should answer the preflight without touching anything', async () => {
    expect(await call({ method: 'OPTIONS', auth: null })).toEqual(preflight);
    expect(log).toEqual([]);
    expect(clients).toEqual([]);
  });

  it('should check session, second factor and password in this order, then write', async () => {
    expect(await call()).toEqual(reply(200, { success: true }));
    expect(log).toEqual([...checked, ...writes]);
    expect(clients).toEqual([
      ['http://k', 'anon', { global: { headers: { Authorization: `Bearer ${jwt('aal1')}` } } }],
      ['http://k', 'anon'],
      ['http://k', 'svc', ADMIN_OPTIONS],
    ]);
  });

  it('should reject a request without Authorization header', async () => {
    expect(await call({ auth: null })).toEqual(reply(401, { error: 'Missing authorization' }));
    expect(log).toEqual([]);
  });

  it.each([
    ['the token is rejected', { data: { user: USER }, error: { message: 'jwt expired' } }],
    ['there is no user', { data: { user: null }, error: null }],
    ['the user has no address', { data: { user: { id: ME } }, error: null }],
  ])('should answer 401 when %s', async (_label, result) => {
    session = () => result;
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
    signIn = () => ({ error: { message: 'Invalid login credentials' } });
    expect(await call()).toEqual(reply(403, { error: 'invalid_password' }));
    expect(log).toEqual(checked);
  });

  it.each([
    ['the session check', () => { session = () => { throw new Error('boom'); }; }],
    ['the factor lookup', () => { factors = () => { throw new Error('boom'); }; }],
    ['the password check', () => { signIn = () => { throw new Error('boom'); }; }],
  ])('should answer 500 when %s throws', async (_label, arrange) => {
    arrange();
    expect(await call()).toEqual(reply(500, { error: 'boom' }));
    expect(log).not.toEqual(expect.arrayContaining([writes[0]]));
  });
});
