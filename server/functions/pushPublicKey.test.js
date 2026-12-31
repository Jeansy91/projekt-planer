import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, post, jwt, json, seen, reply, preflight, stubServices, ME } from './testServices.js';

const KEYS = { kty: 'EC', crv: 'P-256', x: 'AQ', y: 'Ag', d: 'secret' };
const db = { query: async () => [{ vapid_keys: KEYS }] };
let user;

beforeEach(() => {
  user = { id: ME };
  stubServices({ 'GET /user': () => json(user) });
});

afterEach(() => vi.unstubAllGlobals());

const call = async ({ method = 'POST', auth = `Bearer ${jwt('aal1')}` } = {}) =>
  seen(await post(createApp({ db }), 'push-public-key', { method, auth }));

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
