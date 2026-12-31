import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, seen, reply, preflight, ME } from '../_test/harness.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
const KEYS = { kty: 'EC', crv: 'P-256', x: 'AQ', y: 'Ag', d: 'secret' };
let user: unknown;

beforeEach(() => {
  user = { id: ME };
  (globalThis as any).__createClient = () => ({
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from: () => ({ select: () => ({ single: async () => ({ data: { vapid_keys: KEYS }, error: null }) }) }),
  });
});

const call = async ({ method = 'POST', auth = `Bearer ${jwt('aal1')}` as string | null } = {}) => {
  const h = await loadHandler('../push-public-key/index.ts', ENV);
  return seen(await h(new Request('http://f', { method, headers: auth === null ? {} : { Authorization: auth } })));
};

describe('push-public-key', () => {
  it('should answer the preflight', async () => {
    expect(await call({ method: 'OPTIONS', auth: null })).toEqual(preflight);
  });

  it('should return the public point only', async () => {
    // 0x04, x, y
    expect(await call()).toEqual(reply(200, { publicKey: 'BAEC' }));
  });

  it('should require a session', async () => {
    expect(await call({ auth: null })).toEqual(reply(401, { error: 'Missing authorization' }));
    user = null;
    expect(await call()).toEqual(reply(401, { error: 'Unauthorized' }));
  });

  it('should only accept POST', async () => {
    expect(await call({ method: 'GET' })).toEqual(reply(405, { error: 'Method not allowed' }));
  });
});
