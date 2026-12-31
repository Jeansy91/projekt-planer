import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './server.js';
import { close, createUpstream, listen, send } from './testServers.js';

const ANON = 'anon-key';
const SERVICE = 'service-key';
const NAMES = ['auth', 'realtime'];
const SANDBOX = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

let root;
let upstream;
let server;
let port;

const startServer = async (upstreams, timeoutMs) => {
  const instance = createServer({
    webRoot: root,
    publicEnv: { SUPABASE_PROJECT_URL: 'https://app.example', SUPABASE_PUBLISHABLE_KEY: ANON },
    gateway: { upstreams, anonKey: ANON, serviceRoleKey: SERVICE, smtp: {}, timeoutMs },
  });
  return { instance, port: await listen(instance) };
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'web-root-'));
  writeFileSync(join(root, 'index.html'), '<html>app</html>');
});

afterAll(() => rmSync(root, { recursive: true }));

beforeEach(async () => {
  upstream = Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, await createUpstream()])));
  ({ instance: server, port } = await startServer(Object.fromEntries(NAMES.map((name) => [name, upstream[name].url]))));
});

afterEach(() => {
  vi.restoreAllMocks();
  close(server);
  for (const name of NAMES) close(upstream[name].server);
});

const received = () => NAMES.flatMap((name) => upstream[name].requests.map((req) => [name, req.url]));
const withKey = { apikey: ANON };

describe('routes', () => {
  it.each([
    ['/auth/v1/verify?token=a%20b&redirect_to=https%3A%2F%2Fapp.example', {}, 'auth', '/verify?token=a%20b&redirect_to=https%3A%2F%2Fapp.example'],
    ['/auth/v1/token?grant_type=password', withKey, 'auth', '/token?grant_type=password'],
    ['/auth/v1/admin/users', { apikey: SERVICE }, 'auth', '/admin/users'],
  ])('forwards %s', async (path, headers, name, forwarded) => {
    expect((await send(port, path, { headers })).body).toBe('upstream');
    expect(received()).toEqual([[name, forwarded]]);
  });

  it.each([
    // The former data API: a tab of an older app version must see an error
    ['/rest/v1/', 410],
    ['/rest/v1/tasks?select=*', 410],
    ['/rest/v1/rpc/invite_member', 410],
    ['/api/', 404],
    ['/api/v2/projects', 404],
    ['/realtime/v1/websocket?apikey=anon-key', 404],
    ['/realtime/v1/api/tenants', 404],
    ['/realtime/v1/', 404],
    // The URLs of the removed storage service must not be answered with the app
    ['/storage/v1/object/public/avatars/u/avatar.png', 404],
  ])('does not forward %s', async (path, status) => {
    const r = await send(port, path, { headers: { apikey: SERVICE } });
    expect(r.status).toBe(status);
    expect(r.headers['content-type']).toContain('application/json');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(received()).toEqual([]);
  });

  it.each([
    '/auth/v1/verify/../admin/users',
    '/auth/v1/verify/%2e%2e/admin/users',
    '/auth/v1/%2E./token',
    '/rest/v1/./',
    '/rest/v1//',
    '/rest/v1/%2f',
    '/rest/v1/a%2F..%2F',
    '/storage/v1/..%5cadmin',
    '/storage/v1/a\\b',
    '/functions/v1/../../rest/v1/',
    '/functions/v1/%2e%2e/change-password',
  ])('rejects %s', async (path) => {
    expect((await send(port, path, { headers: withKey })).status).toBe(400);
    expect(received()).toEqual([]);
  });

  // Without it the browser may load the old page from its cache again
  it('tells the browser of an old app version to drop its cache', async () => {
    const r = await send(port, '/rest/v1/projects', { headers: withKey });
    expect(r.headers['clear-site-data']).toBe('"cache"');
  });

  it.each(['/api/v1/unknown', '/api/v1/'])('answers %s itself, sandboxed and never cached', async (path) => {
    const r = await send(port, path, { headers: withKey });
    expect(r.status).toBe(404);
    expect(r.headers['content-security-policy']).toBe(SANDBOX);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(received()).toEqual([]);
  });

  it('serves the app for everything that does not literally start with a prefix', async () => {
    for (const path of ['//rest/v1/tasks', '/x/../rest/v1/tasks', '/REST/v1/tasks', '/rest/v1', '/%72est/v1/tasks', '/project/1']) {
      expect((await send(port, path, { headers: withKey })).body).toBe('<html>app</html>');
    }
    expect(received()).toEqual([]);
  });
});

describe('API key', () => {
  it.each([{}, { apikey: 'wrong' }, { apikey: `${ANON}x` }, { authorization: `Bearer ${ANON}` }])(
    'is required: %o', async (headers) => {
      for (const path of ['/auth/v1/token', '/auth/v1/user', '/auth/v1/verify/x']) {
        const r = await send(port, path, { headers });
        expect(r.status).toBe(401);
        expect(JSON.parse(r.body)).toEqual({ message: 'Invalid API key' });
        expect(r.headers['access-control-allow-origin']).toBe('*');
      }
      expect(received()).toEqual([]);
    });

  it('becomes the Authorization header if there is none', async () => {
    await send(port, '/auth/v1/user', { headers: withKey });
    await send(port, '/auth/v1/user', { headers: { ...withKey, authorization: 'Bearer user-token' } });
    await send(port, '/auth/v1/verify', { headers: withKey });
    expect(upstream.auth.requests.map((req) => req.headers.authorization))
      .toEqual([`Bearer ${ANON}`, 'Bearer user-token', undefined]);
  });
});

describe('forwarded headers', () => {
  it('names the upstream as host and tells who asked', async () => {
    await send(port, '/auth/v1/user', { headers: { ...withKey, host: 'planner.example', connection: 'x-private', 'x-private': '1' } });
    const { headers } = upstream.auth.requests[0];
    expect(headers.host).toBe(upstream.auth.url.host);
    expect(headers['x-forwarded-host']).toBe('planner.example');
    expect(headers['x-forwarded-proto']).toBe('http');
    expect(headers['x-forwarded-for']).toBe('127.0.0.1');
    expect(headers['x-private']).toBeUndefined();
  });

  it('keeps what a proxy in front has set', async () => {
    await send(port, '/auth/v1/user', { headers: { ...withKey, 'x-forwarded-proto': 'https', 'x-forwarded-for': '10.0.0.1' } });
    const { headers } = upstream.auth.requests[0];
    expect(headers['x-forwarded-proto']).toBe('https');
    expect(headers['x-forwarded-for']).toBe('10.0.0.1, 127.0.0.1');
  });

  it('frames the body even if Connection names Content-Length', async () => {
    const body = 'GET /admin HTTP/1.1\r\n\r\n';
    await send(port, '/auth/v1/user', {
      method: 'DELETE', body, headers: { ...withKey, connection: 'content-length', 'content-length': String(body.length) },
    });
    await send(port, '/auth/v1/user', { method: 'DELETE', body, headers: { ...withKey, 'transfer-encoding': 'chunked' } });
    await vi.waitFor(() => expect(upstream.auth.requests.map((req) => req.body)).toEqual([body, body]));
  });
});

describe('responses of an upstream', () => {
  const answer = (name, headers, body = 'x') => {
    upstream[name].handler = (req, res) => {
      res.writeHead(200, headers);
      res.end(body);
    };
  };

  it('from auth are not sniffed', async () => {
    answer('auth', { 'content-type': 'text/html' });
    const r = await send(port, '/auth/v1/verify');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBeUndefined();
  });

  it('get one set of CORS headers that keeps the exposed ones', async () => {
    answer('auth', {
      'access-control-allow-origin': 'https://other.example',
      'access-control-allow-credentials': 'true',
      'access-control-expose-headers': 'Content-Range',
      'content-range': '0-1/2',
    });
    const { headers } = await send(port, '/auth/v1/user', { headers: withKey });
    expect(headers['access-control-allow-origin']).toBe('*');
    expect(headers['access-control-allow-credentials']).toBeUndefined();
    expect(headers['access-control-expose-headers']).toBe('Content-Range');
    expect(headers['content-range']).toBe('0-1/2');
  });
});

describe('functions', () => {
  it('are served by this server, without a key', async () => {
    const r = await send(port, '/functions/v1/change-password', { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    expect(JSON.parse(r.body)).toEqual({ error: 'Missing authorization' });
    expect(r.headers['content-security-policy']).toBe(SANDBOX);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(received()).toEqual([]);
  });

  it.each(['/functions/v1/unknown', '/functions/v1/send-reminders'])('answer 404 for %s', async (path) => {
    expect((await send(port, path, { method: 'POST', body: '{}' })).status).toBe(404);
    expect(received()).toEqual([]);
  });

  it('answer their preflight', async () => {
    const r = await send(port, '/functions/v1/invite-user', { method: 'OPTIONS', headers: { origin: 'https://other.example' } });
    expect(r).toMatchObject({ status: 200, body: 'ok' });
    expect(r.headers['access-control-allow-headers']).toBe('authorization, x-client-info, apikey, content-type');
  });

  it('refuse a large body, however it is framed', async () => {
    const body = 'x'.repeat(100 * 1024 + 1);
    for (const headers of [{ 'content-length': String(body.length) }, { 'transfer-encoding': 'chunked' }]) {
      const r = await send(port, '/functions/v1/change-password', { method: 'POST', body, headers });
      expect(r.status).toBe(413);
    }
    expect((await send(port, '/healthz')).status).toBe(200);
  });

  it('leave the Request and Response of Node to the other routes', async () => {
    const { Request: before } = globalThis;
    await send(port, '/functions/v1/unknown');
    expect(globalThis.Request).toBe(before);
  });
});

describe('CORS preflight', () => {
  const headers = { origin: 'https://other.example', 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'apikey, x-client-info' };

  it.each(['/auth/v1/token', '/api/v1/tasks/x', '/rest/v1/tasks'])('is answered for %s', async (path) => {
    const r = await send(port, path, { method: 'OPTIONS', headers });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.headers['access-control-allow-methods']).toContain('PATCH');
    expect(r.headers['access-control-allow-headers']).toBe('apikey, x-client-info');
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    expect(received()).toEqual([]);
  });
});

describe('proxying', () => {
  const open = (path, options = {}) => request({ host: '127.0.0.1', port, path, agent: false, ...options });

  it('streams both directions without waiting for the end', async () => {
    upstream.auth.handler = (req, res) => req.pipe(res);
    const req = open('/auth/v1/echo', { method: 'POST', headers: withKey });
    req.write('first');
    const [res] = await once(req, 'response');
    expect(String((await once(res, 'data'))[0])).toBe('first');
    req.end('second');
    expect(String((await once(res, 'data'))[0])).toBe('second');
  });

  it('aborts the upstream request when the client leaves', async () => {
    const aborted = new Promise((resolve) => {
      upstream.auth.handler = (req, res) => {
        res.on('close', resolve);
        res.write('started');
      };
    });
    const req = open('/auth/v1/slow', { headers: withKey });
    req.end();
    const [res] = await once(req, 'response');
    await once(res, 'data');
    req.destroy();
    await aborted;
  });

  it('cuts the response off when the upstream dies in the middle', async () => {
    upstream.auth.handler = (req, res) => {
      res.writeHead(200, { 'content-length': 100 });
      res.write('part', () => req.socket.destroy());
    };
    await expect(send(port, '/auth/v1/verify')).rejects.toThrow();
    expect((await send(port, '/healthz')).status).toBe(200);
  });

  it('answers 502 if the upstream is unreachable, without logging secrets', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    close(upstream.auth.server);
    const r = await send(port, '/auth/v1/token?token=secret-query', { method: 'POST', body: 'x'.repeat(100000), headers: withKey });
    expect(r.status).toBe(502);
    expect(JSON.parse(r.body)).toEqual({ message: 'Bad Gateway' });
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(log.mock.calls.join()).toContain('auth upstream failed');
    expect(log.mock.calls.join()).not.toMatch(/secret-query|anon-key/);
  });

  it('answers 504 if the upstream takes too long', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    upstream.auth.handler = () => {};
    const urls = Object.fromEntries(NAMES.map((name) => [name, upstream[name].url]));
    const impatient = await startServer(urls, 50);
    expect((await send(impatient.port, '/auth/v1/verify')).status).toBe(504);
    close(impatient.instance);
  });

  it('serves a request that offers another protocol', async () => {
    await send(port, '/auth/v1/user', { headers: { ...withKey, connection: 'Upgrade', upgrade: 'h2c' } });
    expect(received()).toEqual([['auth', '/user']]);
  });
});

describe('WebSocket', () => {
  const handshake = (path) => {
    const socket = connect(port, '127.0.0.1');
    socket.write(`GET ${path} HTTP/1.1\r\nHost: planner.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nx-api-key: spoofed\r\n\r\n`);
    return socket;
  };
  const text = async (socket) => String((await once(socket, 'data'))[0]);
  const echo = () => {
    upstream.realtime.server.on('upgrade', (req, socket) => {
      upstream.realtime.requests.push(req);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\nwelcome');
      socket.on('data', (data) => socket.write(`echo ${data}`));
      socket.on('end', () => socket.end());
    });
  };

  it('is tunnelled to Realtime in both directions', async () => {
    echo();
    const socket = handshake(`/realtime/v1/websocket?apikey=${ANON}&vsn=1.0.0`);
    let answer = await text(socket);
    while (!answer.endsWith('welcome')) answer += await text(socket);
    expect(answer).toContain('101 Switching Protocols');
    socket.write('ping');
    expect(await text(socket)).toBe('echo ping');

    const [{ url, headers }] = upstream.realtime.requests;
    expect(url).toBe(`/socket/websocket?apikey=${ANON}&vsn=1.0.0`);
    expect(headers.host).toBe(upstream.realtime.url.host);
    expect(headers['x-api-key']).toBe(ANON);
    socket.end();
    await once(socket, 'close');
  });

  it.each([
    ['/realtime/v1/websocket', 401],
    ['/realtime/v1/websocket?apikey=wrong', 401],
    [`/realtime/v1/api?apikey=${ANON}`, 404],
    [`/realtime/v1/websocket/../api?apikey=${ANON}`, 404],
    [`/rest/v1/tasks?apikey=${ANON}`, 404],
  ])('rejects %s', async (path, status) => {
    echo();
    expect(await text(handshake(path))).toMatch(new RegExp(`^HTTP/1.1 ${status} `));
    expect(upstream.realtime.requests).toEqual([]);
  });

  it('passes on a refusal and survives an unreachable Realtime', async () => {
    const path = `/realtime/v1/websocket?apikey=${ANON}`;
    upstream.realtime.handler = (req, res) => res.writeHead(403).end();
    expect(await text(handshake(path))).toMatch(/^HTTP\/1.1 403 /);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    close(upstream.realtime.server);
    expect(await text(handshake(path))).toMatch(/^HTTP\/1.1 502 /);
  });

  it('survives a client that resets the connection', async () => {
    echo();
    const socket = handshake(`/realtime/v1/websocket?apikey=${ANON}`);
    await once(socket, 'data');
    socket.resetAndDestroy();
    expect((await send(port, '/healthz')).status).toBe(200);
  });
});
