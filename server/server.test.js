import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './server.js';
import { OUTDATED } from './routes.js';
import { close, listen, send } from './testServers.js';

const APP_URL = 'https://app.example';
const SANDBOX = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

let root;
let server;
let port;
let calls;

// Stands for the live updates: takes the upgrade, or has no room for it
const live = { taken: [], full: false };
live.handleUpgrade = (req, socket) => {
  if (live.full) return false;
  live.taken.push(req.url);
  socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  return true;
};

// Nobody is signed in; what reaches the login is recorded
const login = {
  sessionOf: async (cookie) => {
    calls.push(['session', cookie]);
    return null;
  },
  limits: { take: async () => true },
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'web-root-'));
  writeFileSync(join(root, 'index.html'), '<html>app</html>');
});

afterAll(() => rmSync(root, { recursive: true }));

beforeEach(async () => {
  calls = [];
  Object.assign(live, { taken: [], full: false });
  server = createServer({
    webRoot: root,
    publicEnv: { CLOUD: 'true' },
    backend: { appUrl: APP_URL, smtp: {}, trustedProxies: null },
  }, { login, db: {}, avatars: null, apiDatabase: {}, live });
  port = await listen(server);
});

afterEach(() => close(server));

const own = { origin: APP_URL };
const post = (path, headers = own, body = '{}') => send(port, path, {
  method: 'POST', body, headers: { 'content-type': 'application/json', ...headers },
});

describe('former releases', () => {
  const expectOutdated = (r, status) => {
    expect(r.status).toBe(status);
    expect(JSON.parse(r.body)).toMatchObject({ code: 'outdated', message: OUTDATED });
    expect(r.headers['content-type']).toContain('application/json');
    expect(r.headers['x-frame-options']).toBe('DENY');
    // Without it the browser may load the old page from its cache again
    expect(r.headers['clear-site-data']).toBe('"cache"');
  };

  it.each([
    '/rest/v1/', '/rest/v1/tasks?select=*', '/rest/v1/rpc/invite_member',
    '/auth/v1/user', '/auth/v1/signup', '/auth/v1/admin/users', '/auth/v1/logout',
    '/realtime/v1/websocket?apikey=anon-key', '/realtime/v1/api/tenants',
  ])('are told to reload on %s', async (path) => {
    expectOutdated(await send(port, path, { headers: { apikey: 'anon-key' } }), 410);
  });

  // A tab of an older version keeps its session, and with it unsaved changes
  it('get a failure for the refresh of a token that does not sign them out', async () => {
    expectOutdated(await post('/auth/v1/token?grant_type=refresh_token'), 503);
  });

  it.each([{ apikey: 'anon-key' }, { authorization: 'Bearer eyJ.a.b' }])(
    'are refused at the paths which stayed: %o', async (headers) => {
      for (const path of ['/functions/v1/change-password', '/api/v1/projects', '/api/auth/session']) {
        expectOutdated(await post(path, { ...own, ...headers }), 410);
      }
      expect(calls).toEqual([]);
    });

  it('leads the links of old mails to a notice of the app', async () => {
    const r = await send(port, '/auth/v1/verify?token=secret&type=recovery&redirect_to=https%3A%2F%2Fevil.example');
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe('/#link-expired');
  });
});

describe('routes', () => {
  it.each(['/api/', '/api/v2/projects', '/storage/v1/object/public/avatars/u/avatar.png', '/api/auth'])(
    'does not answer %s with anything of the server or the app', async (path) => {
      const r = await send(port, path);
      expect(r.status).toBe(404);
      expect(r.headers['content-type']).toContain('application/json');
    });

  it.each([
    '/auth/v1/verify/../admin/users',
    '/auth/v1/%2E./token',
    '/rest/v1/./',
    '/rest/v1//',
    '/rest/v1/%2f',
    '/storage/v1/..%5cadmin',
    '/storage/v1/a\\b',
    '/functions/v1/../../rest/v1/',
    '/functions/v1/%2e%2e/change-password',
    '/api/v1/../auth/sign-in',
  ])('rejects %s', async (path) => {
    expect((await send(port, path)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('serves the app for everything that does not literally start with a prefix', async () => {
    for (const path of ['//rest/v1/tasks', '/x/../rest/v1/tasks', '/REST/v1/tasks', '/rest/v1', '/%72est/v1/tasks', '/project/1']) {
      expect((await send(port, path)).body).toBe('<html>app</html>');
    }
    expect(calls).toEqual([]);
  });

  it.each(['/api/v1/unknown', '/api/v1/', '/api/auth/unknown'])('answers %s itself, sandboxed and never cached', async (path) => {
    const r = await send(port, path);
    expect(r.status).toBe(404);
    expect(r.headers['content-security-policy']).toBe(SANDBOX);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it.each(['/api/v1/tasks/x', '/api/auth/sign-in', '/functions/v1/invite-user'])(
    'gives another origin no permission for %s', async (path) => {
      const r = await send(port, path, {
        method: 'OPTIONS', headers: { origin: 'https://other.example', 'access-control-request-method': 'POST' },
      });
      expect(Object.keys(r.headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
    });

  it.each(['/api/v1/projects', '/api/auth/sign-in', '/api/auth/sign-out', '/functions/v1/change-password'])(
    'refuses a change of another origin on %s before looking at it', async (path) => {
      for (const headers of [{ origin: 'https://evil.example' }, {}]) {
        const r = await post(path, headers);
        expect(r.status).toBe(403);
        expect(r.body).toContain('invalid_origin');
      }
      expect(calls).toEqual([]);
    });
});

describe('functions', () => {
  it('need a session', async () => {
    const r = await post('/functions/v1/change-password');
    expect(r.status).toBe(401);
    expect(JSON.parse(r.body)).toEqual({ error: 'Unauthorized' });
    expect(r.headers['content-security-policy']).toBe(SANDBOX);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(['/functions/v1/unknown', '/functions/v1/send-reminders'])('answer 404 for %s', async (path) => {
    expect((await post(path)).status).toBe(404);
  });

  it('refuse a large body, however it is framed', async () => {
    const body = 'x'.repeat(100 * 1024 + 1);
    for (const headers of [{ 'content-length': String(body.length) }, { 'transfer-encoding': 'chunked' }]) {
      const r = await post('/functions/v1/change-password', { ...own, ...headers }, body);
      expect(r.status).toBe(413);
    }
    expect((await send(port, '/healthz')).status).toBe(200);
  });

  it('leave the Request and Response of Node to the other routes', async () => {
    const { Request: before } = globalThis;
    await post('/functions/v1/unknown');
    expect(globalThis.Request).toBe(before);
  });

  it('serves a request that offers another protocol', async () => {
    const r = await send(port, '/api/v1/unknown', { headers: { connection: 'Upgrade', upgrade: 'h2c' } });
    expect(r.status).toBe(404);
  });
});

describe('WebSocket', () => {
  const handshake = (path, headers = [`Origin: ${APP_URL}`]) => {
    const socket = connect(port, '127.0.0.1');
    socket.write([`GET ${path} HTTP/1.1`, 'Host: planner.example', 'Connection: Upgrade', 'Upgrade: websocket',
      ...headers, '', ''].join('\r\n'));
    return socket;
  };
  const text = async (socket) => String((await once(socket, 'data'))[0]);

  // The second is the name the request itself was sent to
  it.each([APP_URL, 'https://planner.example'])('of the live updates is handed to them from %s', async (origin) => {
    expect(await text(handshake('/api/v1/live', [`Origin: ${origin}`]))).toMatch(/^HTTP\/1.1 101 /);
    expect(live.taken).toEqual(['/api/v1/live']);
  });

  it.each([
    [['Origin: https://evil.example']],
    [['Origin: http://planner.example']],
    [['Origin: null']],
    [[]],
    [['Sec-Fetch-Site: same-origin']],
  ])('is refused for another origin: %o', async (headers) => {
    expect(await text(handshake('/api/v1/live', headers))).toMatch(/^HTTP\/1.1 403 /);
    expect(live.taken).toEqual([]);
  });

  it.each([
    // An old app version has to be refused, not left waiting
    ['/realtime/v1/websocket?apikey=anon-key', 410],
    ['/realtime/v1/websocket/../api', 410],
    ['/api/v1/live/', 404],
    ['/api/v1/projects', 404],
    ['/auth/v1/token', 404],
    ['/rest/v1/tasks', 404],
    ['/', 404],
  ])('is refused on %s', async (path, status) => {
    expect(await text(handshake(path))).toMatch(new RegExp(`^HTTP/1.1 ${status} `));
    expect(live.taken).toEqual([]);
  });

  it('is refused with 503 if the server takes no further one', async () => {
    live.full = true;
    expect(await text(handshake('/api/v1/live'))).toMatch(/^HTTP\/1.1 503 /);
  });

  it('survives a client that resets the connection', async () => {
    const socket = handshake('/api/v1/projects');
    await once(socket, 'connect');
    socket.resetAndDestroy();
    expect((await send(port, '/healthz')).status).toBe(200);
  });
});
