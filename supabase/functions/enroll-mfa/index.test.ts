import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, ME, VICTIM, FACTOR } from '../_test/harness.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
let calls: { url: string; method: string }[];
let factors: any[];
let factorsOk: boolean;

beforeEach(() => {
  calls = [];
  factors = [];
  factorsOk = true;
  (globalThis as any).__createClient = () => ({
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
  });
  vi.stubGlobal('fetch', async (url: string, opts: any = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method });
    if (url.endsWith(`/admin/users/${ME}/factors`)) return factorsOk ? json(factors) : json({}, 500);
    if (url.endsWith('/auth/v1/factors')) return json({ id: FACTOR, totp: { qr_code: 'data:x', secret: 's' } });
    return json({});
  });
});

const call = async (aal: string, body: unknown) => {
  const h = await loadHandler('../enroll-mfa/index.ts', ENV);
  return h(new Request('http://f', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt(aal)}` },
    body: JSON.stringify(body),
  }));
};
const deletes = () => calls.filter((c) => c.method === 'DELETE').map((c) => c.url);

describe('enroll-mfa', () => {
  it('EF-1: rejects path traversal factorId on unenroll with 400 and no DELETE', async () => {
    for (const bad of [`../../${VICTIM}`, `%2e%2e/%2e%2e/${VICTIM}`, 'abc']) {
      const res = await call('aal2', { action: 'unenroll', factorId: bad });
      expect(res.status).toBe(400);
    }
    expect(deletes()).toEqual([]);
  });

  it('EF-1: rejects non-uuid factorId on verify', async () => {
    const res = await call('aal1', { action: 'verify', factorId: '../x', code: '123456' });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('EF-1: unenroll of a factor not belonging to the user gives 404', async () => {
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    const res = await call('aal2', { action: 'unenroll', factorId: VICTIM });
    expect(res.status).toBe(404);
    expect(deletes()).toEqual([]);
  });

  it('EF-2: unenroll with aal1 and a verified factor is 403', async () => {
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    const res = await call('aal1', { action: 'unenroll', factorId: FACTOR });
    expect(res.status).toBe(403);
    expect(deletes()).toEqual([]);
  });

  it('EF-2: enroll with aal1 and a verified factor is 403 and deletes nothing', async () => {
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    const res = await call('aal1', { action: 'enroll' });
    expect(res.status).toBe(403);
    expect(deletes()).toEqual([]);
  });

  it('EF-2: enroll with aal2 only deletes unverified factors', async () => {
    factors = [
      { id: FACTOR, factor_type: 'totp', status: 'verified' },
      { id: VICTIM, factor_type: 'totp', status: 'unverified' },
    ];
    const res = await call('aal2', { action: 'enroll' });
    expect(res.status).toBe(200);
    expect(deletes()).toEqual([`http://k/auth/v1/admin/users/${ME}/factors/${VICTIM}`]);
  });

  it('positive: first-time enroll without factors works at aal1', async () => {
    const res = await call('aal1', { action: 'enroll' });
    expect(res.status).toBe(200);
    expect((await res.json()).factorId).toBe(FACTOR);
  });

  it('positive: unenroll of own factor at aal2 deletes it', async () => {
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    const res = await call('aal2', { action: 'unenroll', factorId: FACTOR });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(deletes()).toEqual([`http://k/auth/v1/admin/users/${ME}/factors/${FACTOR}`]);
  });

  it('EF-6: factor lookup failure fails closed with 503', async () => {
    factorsOk = false;
    const res = await call('aal1', { action: 'enroll' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'MFA check failed' });
  });

  it('should answer list with the TOTP factors only', async () => {
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }, { id: VICTIM, factor_type: 'phone' }];
    const res = await call('aal1', { action: 'list' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ factors: [factors[0]] });
  });

  it.each([
    ['answers with an error', async () => json({}, 500)],
    ['is unreachable', async () => { throw new TypeError('fetch failed'); }],
    ['answers with something that is no list', async () => json({ factors: [] })],
    ['answers with something that is no JSON', async () => new Response('<html>')],
  ])('should fail list with 503 when the admin API %s', async (_label, respond) => {
    vi.stubGlobal('fetch', respond);
    const res = await call('aal1', { action: 'list' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'MFA check failed' });
  });
});
