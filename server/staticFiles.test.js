import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './server.js';
import { close, listen, send } from './testServers.js';

const INDEX = '<html>app</html>';
let root;
let server;
let port;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'web-root-'));
  mkdirSync(join(root, 'public', 'assets'), { recursive: true });
  writeFileSync(join(root, 'secret.txt'), 'outside the web root');
  writeFileSync(join(root, 'public', 'index.html'), INDEX);
  writeFileSync(join(root, 'public', 'assets', 'app.js'), 'run()');
  writeFileSync(join(root, 'public', 'manifest.webmanifest'), '{}');
  writeFileSync(join(root, 'public', 'env-config.js'), 'window.__ENV = {};');
  server = createServer({
    webRoot: join(root, 'public'),
    publicEnv: { SUPABASE_PROJECT_URL: 'https://api.example', SUPABASE_PUBLISHABLE_KEY: 'public"key' },
    gateway: null,
  });
  port = await listen(server);
});

afterAll(() => {
  close(server);
  rmSync(root, { recursive: true });
});

const expectSecurityHeaders = ({ headers }) => {
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['content-security-policy']).toBe("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers.server).toBeUndefined();
  expect(headers['x-powered-by']).toBeUndefined();
};

describe('static files', () => {
  it('serves files with their content type and the security headers', async () => {
    const script = await send(port, '/assets/app.js?v=1');
    expect(script).toMatchObject({ status: 200, body: 'run()' });
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expectSecurityHeaders(script);
    expect((await send(port, '/manifest.webmanifest')).headers['content-type']).toContain('application/manifest+json');
  });

  it('answers unknown paths with the app', async () => {
    for (const path of ['/', '/project/abc', '/assets', '/rest/v1/tasks', '/auth/v1/token']) {
      const r = await send(port, path);
      expect(r).toMatchObject({ status: 200, body: INDEX });
      expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    }
  });

  // A cached page of the previous release would call an API that is gone
  it('lets the browser ask again for everything but the hashed assets', async () => {
    for (const path of ['/', '/project/abc', '/manifest.webmanifest']) {
      const r = await send(port, path);
      expect(r.headers['cache-control']).toBe('no-cache');
      const again = await send(port, path, { headers: { 'if-none-match': r.headers.etag } });
      expect(again).toMatchObject({ status: 304, headers: { 'cache-control': 'no-cache' } });
    }
    expect((await send(port, '/assets/app.js')).headers['cache-control']).toBeUndefined();
  });

  it('never leaves the web root', async () => {
    for (const path of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '/..%5csecret.txt']) {
      expect((await send(port, path)).body).toBe(INDEX);
    }
  });

  it('rejects malformed percent-encoding', async () => {
    const r = await send(port, '/%E0%A4%A');
    expect(r.status).toBe(400);
    expectSecurityHeaders(r);
    expect((await send(port, '/')).status).toBe(200);
  });

  it('answers 304 for an unchanged file', async () => {
    const first = await send(port, '/assets/app.js');
    for (const headers of [
      { 'if-none-match': first.headers.etag },
      { 'if-none-match': `"other", W/${first.headers.etag}` },
      { 'if-modified-since': first.headers['last-modified'] },
    ]) {
      const r = await send(port, '/assets/app.js', { headers });
      expect(r).toMatchObject({ status: 304, body: '' });
      expectSecurityHeaders(r);
    }
    expect((await send(port, '/assets/app.js', { headers: { 'if-none-match': '"other"' } })).status).toBe(200);
  });

  it('answers HEAD without a body', async () => {
    const r = await send(port, '/assets/app.js', { method: 'HEAD' });
    expect(r).toMatchObject({ status: 200, body: '' });
    expect(r.headers['content-length']).toBe('5');
  });

  it('allows only GET and HEAD', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const r = await send(port, '/rest/v1/tasks', { method });
      expect(r.status).toBe(405);
      expectSecurityHeaders(r);
    }
  });

  it('generates env-config.js with the two public values only', async () => {
    const r = await send(port, '/env-config.js');
    expect(r.body).toBe('window.__ENV = {"SUPABASE_PROJECT_URL":"https://api.example","SUPABASE_PUBLISHABLE_KEY":"public\\"key"};\n');
    expect(r.headers['cache-control']).toBe('no-store');
    expectSecurityHeaders(r);
  });

  it('reports its health', async () => {
    expect(await send(port, '/healthz')).toMatchObject({ status: 200, body: 'ok' });
  });
});
