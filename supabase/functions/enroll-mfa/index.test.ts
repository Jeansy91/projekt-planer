import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, json, seen, reply, preflight, parseError, ME, VICTIM, FACTOR } from '../_test/harness.ts';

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

  const raw = async (body?: string, { method = 'POST', auth = `Bearer ${jwt('aal1')}` as string | null } = {}) => {
    const h = await loadHandler('../enroll-mfa/index.ts', ENV);
    const headers: Record<string, string> = auth === null ? {} : { Authorization: auth };
    return seen(await h(new Request('http://f', { method, headers, body })));
  };
  const answer = (body: unknown, auth?: string) => raw(JSON.stringify(body), { auth });
  const writes = () => calls.filter((c) => c.method !== 'GET');
  // Answers the admin lookup with the factor list and everything else per path
  const gotrue = (routes: Record<string, () => Response>) => vi.stubGlobal('fetch', async (url: string, opts: any = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    const route = Object.keys(routes).find((path) => url.endsWith(path));
    return route ? routes[route]() : json(factors);
  });

  it('should answer the preflight', async () => {
    expect(await raw(undefined, { method: 'OPTIONS', auth: null })).toEqual(preflight);
    expect(calls).toEqual([]);
  });

  it('should reject a missing header, a bad token and a bad body', async () => {
    expect(await raw('{}', { auth: null })).toEqual(reply(401, { error: 'Missing authorization' }));
    // the body is read before the token is checked
    expect(await raw('{nope')).toEqual(reply(500, { error: await parseError('{nope') }));
    for (const result of [{ data: { user: null }, error: null }, { data: { user: { id: ME } }, error: { message: 'x' } }]) {
      (globalThis as any).__createClient = () => ({ auth: { getUser: async () => result } });
      expect(await answer({ action: 'enroll', factorId: 'abc' })).toEqual(reply(401, { error: 'Unauthorized' }));
    }
    expect(calls).toEqual([]);
  });

  it('should answer bad arguments without calling GoTrue', async () => {
    expect(await answer({ action: 'verify', factorId: 'abc' })).toEqual(reply(400, { error: 'Invalid factorId' }));
    expect(await answer({ action: 'verify', code: '1' })).toEqual(reply(400, { error: 'factorId and code required' }));
    expect(await answer({ action: 'verify', factorId: FACTOR })).toEqual(reply(400, { error: 'factorId and code required' }));
    expect(await answer({ action: 'unenroll' })).toEqual(reply(400, { error: 'factorId required' }));
    expect(await answer({ action: 'nope' })).toEqual(reply(400, { error: 'Unknown action' }));
    expect(calls).toEqual([]);
  });

  it.each(['enroll', 'unenroll'])('should change nothing when the aal check of %s fails', async (action) => {
    const body = { action, factorId: FACTOR };
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    expect(await answer(body)).toEqual(reply(403, { error: 'MFA verification required' }));
    expect(await answer(body, 'Bearer junk')).toEqual(reply(401, { error: 'Invalid token' }));
    factorsOk = false;
    expect(await answer(body)).toEqual(reply(503, { error: 'MFA check failed' }));
    expect(writes()).toEqual([]);
  });

  it('should return the new factor, turning a raw SVG into a data URI', async () => {
    expect(await answer({ action: 'enroll' })).toEqual(reply(200, { factorId: FACTOR, qr: 'data:x', secret: 's' }));
    for (const [totp, qr] of [
      [{ qr_code: '<svg/>' }, `data:image/svg+xml;base64,${btoa('<svg/>')}`],
      [{ uri: 'http://q' }, 'http://q'],
    ] as const) {
      gotrue({ '/auth/v1/factors': () => json({ id: FACTOR, totp }) });
      expect(await answer({ action: 'enroll' })).toEqual(reply(200, { factorId: FACTOR, qr }));
    }
  });

  const failures = (fallback: string) => [
    [{ error_description: 'why', msg: 'other' }, 'why'],
    [{ msg: 'other' }, 'other'],
    [{}, fallback],
  ] as const;

  it('should pass on a refused enrollment', async () => {
    for (const [data, error] of failures('Enrollment failed')) {
      gotrue({ '/auth/v1/factors': () => json(data, 422) });
      expect(await answer({ action: 'enroll' })).toEqual(reply(422, { error }));
    }
  });

  it('should verify a code and pass on a refused challenge or code', async () => {
    const body = { action: 'verify', factorId: FACTOR, code: '123456' };
    const challenge = `/factors/${FACTOR}/challenge`;
    const verify = `/factors/${FACTOR}/verify`;
    gotrue({ [challenge]: () => json({ id: 'c' }), [verify]: () => json({}) });
    expect(await answer(body)).toEqual(reply(200, { success: true }));
    for (const [data, error] of failures('Challenge failed')) {
      calls = [];
      gotrue({ [challenge]: () => json(data, 429) });
      expect(await answer(body)).toEqual(reply(429, { error }));
      expect(calls).toHaveLength(1);
    }
    for (const [data, error] of failures('Verification failed')) {
      gotrue({ [challenge]: () => json({ id: 'c' }), [verify]: () => json(data, 422) });
      expect(await answer(body)).toEqual(reply(422, { error }));
    }
  });

  it('should answer unenroll with exactly these responses', async () => {
    const own = `/admin/users/${ME}/factors/${FACTOR}`;
    const body = { action: 'unenroll', factorId: FACTOR };
    factors = [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    expect(await answer(body, `Bearer ${jwt('aal2')}`)).toEqual(reply(200, { success: true }));
    expect(await answer({ ...body, factorId: VICTIM }, `Bearer ${jwt('aal2')}`)).toEqual(reply(404, { error: 'Factor not found' }));
    for (const [data, error] of failures('Unenroll failed')) {
      gotrue({ [own]: () => json(data, 422) });
      expect(await answer(body, `Bearer ${jwt('aal2')}`)).toEqual(reply(422, { error }));
    }
    calls = [];
    let lookups = 0;
    gotrue({ [`/admin/users/${ME}/factors`]: () => (lookups++ ? json({}, 500) : json([])) });
    expect(await answer(body)).toEqual(reply(503, { error: 'Factor lookup failed' }));
    expect(writes()).toEqual([]);
  });

  it('should answer list with exactly these responses', async () => {
    expect(await answer({ action: 'list' })).toEqual(reply(200, { factors: [] }));
    factorsOk = false;
    expect(await answer({ action: 'list' })).toEqual(reply(503, { error: 'MFA check failed' }));
  });

  it('should answer 500 when GoTrue cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('boom'); });
    expect(await answer({ action: 'enroll' })).toEqual(reply(500, { error: 'boom' }));
  });
});
