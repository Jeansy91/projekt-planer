import { describe, it, expect } from 'vitest';
import { createApp, post, seen, reply } from './testServices.js';

const KEYS = { kty: 'EC', crv: 'P-256', x: 'AQ', y: 'Ag', d: 'secret' };
const db = { query: async () => [{ vapid_keys: KEYS }] };

const call = async (options) => seen(await post(createApp({ db }), 'push-public-key', options));

describe('push-public-key', () => {
  it('should return the public point only', async () => {
    // 0x04, x, y
    expect(await call()).toEqual(reply(200, { publicKey: 'BAEC' }));
  });

  it('should require a session', async () => {
    expect(await call({ cookie: null })).toEqual(reply(401, { error: 'Unauthorized' }));
    expect(await call({ cookie: 'better-auth.session_token=other' })).toEqual(reply(401, { error: 'Unauthorized' }));
  });
});
