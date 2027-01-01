import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer, request } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { close, listen, send } from '../testServers.js';
import { createOriginCheck } from '../auth/origin.js';
import { SANDBOX_CSP } from '../responses.js';
import { createAvatarHandler, MAX_AVATAR_BYTES } from './handler.js';
import { createAvatarStore } from './store.js';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PNG = Buffer.from('\x89PNG\r\n\x1a\nfirst', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let dir;
let store;
let profiles;
let failDatabase;
let server;
let port;

const db = {
  query: async (sql, [id, url]) => {
    if (failDatabase) throw new Error('database down');
    if (!(id in profiles)) return [];
    profiles[id] = sql.includes('= null') ? null : url;
    return [{ id }];
  },
};
// The session token is the id of the user
const GHOST = '33333333-3333-4333-8333-333333333333';
const login = {
  sessionOf: async (cookie) => {
    const token = /^session=(.+)$/.exec(cookie ?? '')?.[1];
    const id = token === 'ghost' ? GHOST : token;
    return id && (id in profiles || id === GHOST) ? { user: { id } } : null;
  },
};
const APP_URL = 'https://app.example';
const origins = createOriginCheck(APP_URL);

const start = async (options) => {
  const handler = createAvatarHandler({ store, login, origins, db, ...options });
  const instance = createServer((req, res) => {
    if (!handler(req, res)) res.writeHead(418).end();
  });
  return { instance, port: await listen(instance) };
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'avatars-'));
  store = createAvatarStore(dir);
  profiles = { [ME]: null, [OTHER]: null };
  failDatabase = false;
  ({ instance: server, port } = await start());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  close(server);
  rmSync(dir, { recursive: true, force: true });
});

const as = (user) => ({ cookie: `session=${user}`, origin: APP_URL });
const upload = (body, user = ME, headers = {}) => send(port, '/avatars/v1/', { method: 'POST', body, headers: { ...as(user), ...headers } });
const files = (user = ME) => (existsSync(join(dir, user)) ? readdirSync(join(dir, user)) : []);
const temps = () => (existsSync(join(dir, '.tmp')) ? readdirSync(join(dir, '.tmp')) : []);

describe('upload', () => {
  it('should store the picture and point the profile at it', async () => {
    const r = await upload(PNG, ME, { 'content-type': 'text/html' });
    expect(r.status).toBe(200);
    const { url } = JSON.parse(r.body);
    expect(url).toMatch(new RegExp(`^/avatars/v1/${ME}/[0-9a-f-]{36}\\.png$`));
    expect(profiles[ME]).toBe(url);
    expect(files()).toEqual([url.split('/').pop()]);
    expect(temps()).toEqual([]);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('should replace the old picture under a new name', async () => {
    const first = JSON.parse((await upload(PNG)).body).url;
    const second = JSON.parse((await upload(SVG)).body).url;
    expect(second).not.toBe(first);
    expect(second.endsWith('.svg')).toBe(true);
    expect(files()).toEqual([second.split('/').pop()]);
    expect((await send(port, first)).status).toBe(404);
  });

  it('should leave one picture, the one of the profile, after concurrent uploads', async () => {
    await Promise.all(Array.from({ length: 8 }, () => upload(PNG)));
    expect(files()).toEqual([profiles[ME].split('/').pop()]);
  });

  it('should never touch the picture of another user', async () => {
    const mine = JSON.parse((await upload(PNG)).body).url;
    await send(port, `/avatars/v1/?user=${ME}`, { method: 'POST', body: SVG, headers: { ...as(OTHER), 'x-user-id': ME } });
    await send(port, `/avatars/v1/?user=${ME}`, { method: 'DELETE', headers: as(OTHER) });
    expect((await send(port, mine, { method: 'DELETE', headers: as(OTHER) })).status).toBe(405);
    expect((await send(port, mine, { method: 'PUT', body: SVG, headers: as(OTHER) })).status).toBe(405);
    expect(profiles[ME]).toBe(mine);
    expect(files()).toEqual([mine.split('/').pop()]);
  });

  it.each([
    [{ origin: APP_URL }, 'Unauthorized'],
    [{ origin: APP_URL, authorization: `Bearer ${ME}` }, 'Unauthorized'],
    [as('nobody'), 'Unauthorized'],
  ])('should need a session: %o', async (headers, error) => {
    for (const method of ['POST', 'DELETE']) {
      const r = await send(port, '/avatars/v1/', { method, body: method === 'POST' ? PNG : undefined, headers });
      expect([r.status, JSON.parse(r.body)]).toEqual([401, { error }]);
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each([Buffer.from('<html>'), Buffer.from('MZ'), Buffer.alloc(0), Buffer.from('BM-bitmap')])(
    'should refuse what is no accepted picture: %s', async (body) => {
      const r = await upload(body, ME, { 'content-type': 'image/png' });
      expect([r.status, JSON.parse(r.body)]).toEqual([415, { error: 'unsupported_type' }]);
      expect(files()).toEqual([]);
      expect(temps()).toEqual([]);
    });

  it('should accept exactly the limit and refuse one byte more, however it is framed', async () => {
    const picture = (size) => Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]);
    expect(MAX_AVATAR_BYTES).toBe(10 * 1024 * 1024);
    expect((await upload(picture(MAX_AVATAR_BYTES))).status).toBe(200);
    const before = profiles[ME];
    const body = picture(MAX_AVATAR_BYTES + 1);
    for (const headers of [{ 'content-length': String(body.length) }, { 'transfer-encoding': 'chunked' }]) {
      const r = await upload(body, ME, headers);
      expect([r.status, JSON.parse(r.body)]).toEqual([413, { error: 'file_too_large' }]);
    }
    expect(profiles[ME]).toBe(before);
    expect(files()).toHaveLength(1);
    expect(temps()).toEqual([]);
  });

  it('should keep the old picture when the upload is aborted', async () => {
    const before = JSON.parse((await upload(PNG)).body).url;
    const req = request({ host: '127.0.0.1', port, path: '/avatars/v1/', method: 'POST', agent: false, headers: { ...as(ME), 'content-length': 1000 } });
    req.on('error', () => {});
    req.write(PNG);
    await vi.waitFor(() => expect(temps()).toHaveLength(1));
    req.destroy();
    await vi.waitFor(() => expect(temps()).toEqual([]));
    expect(profiles[ME]).toBe(before);
    expect(files()).toEqual([before.split('/').pop()]);
  });

  it('should not break the picture when the database fails', async () => {
    const before = JSON.parse((await upload(PNG)).body).url;
    failDatabase = true;
    const r = await upload(SVG);
    expect([r.status, JSON.parse(r.body)]).toEqual([500, { error: 'Internal error' }]);
    expect((await send(port, before)).status).toBe(200);
    expect(temps()).toEqual([]);
  });

  it('should remove the new file of an account without profile', async () => {
    const r = await upload(PNG, 'ghost');
    expect(r.status).toBe(404);
    expect(files('33333333-3333-4333-8333-333333333333')).toEqual([]);
  });

  it('should be refused without a folder', async () => {
    const without = await start({ store: null });
    for (const method of ['POST', 'DELETE']) {
      const r = await send(without.port, '/avatars/v1/', { method, body: method === 'POST' ? PNG : undefined, headers: as(ME) });
      expect([r.status, JSON.parse(r.body)]).toEqual([503, { error: 'avatars_disabled' }]);
    }
    expect((await send(without.port, `/avatars/v1/${ME}/${ME}.png`)).status).toBe(404);
    close(without.instance);
  });
});

describe('delete', () => {
  it('should clear the profile and remove the files', async () => {
    await upload(PNG);
    const r = await send(port, '/avatars/v1/', { method: 'DELETE', headers: as(ME) });
    expect([r.status, JSON.parse(r.body)]).toEqual([200, { success: true }]);
    expect(profiles[ME]).toBeNull();
    expect(existsSync(join(dir, ME))).toBe(false);
  });

  it('should keep the files when the database fails', async () => {
    await upload(PNG);
    failDatabase = true;
    expect((await send(port, '/avatars/v1/', { method: 'DELETE', headers: as(ME) })).status).toBe(500);
    expect(files()).toHaveLength(1);
  });
});

describe('GET', () => {
  it('should serve an SVG sandboxed, cacheable and without a session', async () => {
    const { url } = JSON.parse((await upload(SVG)).body);
    const r = await send(port, `${url}?x=1`);
    expect(r.status).toBe(200);
    expect(r.body).toBe(SVG.toString());
    expect(r.headers).toMatchObject({
      'content-type': 'image/svg+xml',
      'content-length': String(SVG.length),
      'content-security-policy': SANDBOX_CSP,
      'x-content-type-options': 'nosniff',
      'cache-control': 'public, max-age=31536000, immutable',
    });
    expect((await send(port, url, { method: 'HEAD' })).body).toBe('');
  });

  it('should serve nothing but pictures of the pattern', async () => {
    await upload(PNG);
    const name = profiles[ME].split('/').pop();
    for (const path of [
      `/avatars/v1/${ME}`,
      `/avatars/v1/${ME}/`,
      `/avatars/v1/${ME}/${name}/x`,
      `/avatars/v1/${ME}/${name.replace('.png', '.html')}`,
      `/avatars/v1/${ME}/../${ME}/${name}`,
      `/avatars/v1/${OTHER}/../${ME}/${name}`,
      `/avatars/v1/${ME}%2f${name}`,
      `/avatars/v1/%2e%2e/${name}`,
      `/avatars/v1/.tmp/${name}`,
      '/avatars/v1/../../etc/passwd',
      `/avatars/v1/${OTHER}/${name}`,
    ]) {
      expect([path, (await send(port, path)).status]).toEqual([path, 404]);
    }
  });

  it('should leave other paths to the rest of the server', async () => {
    for (const path of ['/avatars', '/avatars/v1', '/avatars/v2/x', '/x/avatars/v1/']) {
      expect((await send(port, path)).status).toBe(418);
    }
  });

  it('should give other origins no permission to write', async () => {
    const r = await send(port, '/avatars/v1/', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'DELETE' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    expect(r.headers['access-control-allow-methods']).toBeUndefined();
  });

  it.each([
    [{ origin: 'https://evil.example' }],
    [{ origin: 'null' }],
    [{ 'sec-fetch-site': 'cross-site' }],
    [{}],
  ])('should refuse a write from another origin: %o', async (headers) => {
    await upload(PNG);
    const before = profiles[ME];
    for (const method of ['POST', 'DELETE']) {
      const r = await send(port, '/avatars/v1/', { method, body: method === 'POST' ? SVG : undefined, headers: { cookie: `session=${ME}`, ...headers } });
      expect([r.status, JSON.parse(r.body)]).toEqual([403, { error: 'invalid_origin' }]);
    }
    expect(profiles[ME]).toBe(before);
    expect(files()).toHaveLength(1);
  });
});
