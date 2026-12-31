import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';

const upstreams = {
  AUTH_UPSTREAM: 'http://auth:9999',
  REST_UPSTREAM: 'http://rest:3000',
  REALTIME_UPSTREAM: 'http://realtime:4000',
  STORAGE_UPSTREAM: 'http://storage:5000',
  FUNCTIONS_UPSTREAM: 'http://functions:9000',
};
const keys = { ANON_KEY: 'eyJ.a.b', SERVICE_ROLE_KEY: 'eyJ.c.d' };

describe('config', () => {
  it('only serves the app without upstream variables, whatever the keys say', () => {
    expect(readConfig({ ANON_KEY: 'change-me' })).toMatchObject({ port: 80, gateway: null });
  });

  it('passes nothing but the two public values to the browser', () => {
    const { publicEnv } = readConfig({ ...upstreams, ...keys, DATABASE_URL: 'postgresql://db' });
    expect(publicEnv).toEqual({ SUPABASE_PROJECT_URL: '', SUPABASE_PUBLISHABLE_KEY: '' });
  });

  it('reads all upstreams', () => {
    const { gateway } = readConfig({ ...upstreams, ...keys });
    expect(gateway.upstreams.rest.href).toBe('http://rest:3000/');
  });

  it('names the missing upstream variables', () => {
    expect(() => readConfig({ AUTH_UPSTREAM: 'http://auth:9999', REST_UPSTREAM: 'http://rest:3000', ...keys }))
      .toThrow('Missing REALTIME_UPSTREAM, STORAGE_UPSTREAM, FUNCTIONS_UPSTREAM');
  });

  it('rejects an upstream that is not plain HTTP', () => {
    expect(() => readConfig({ ...upstreams, ...keys, AUTH_UPSTREAM: 'https://auth' })).toThrow('AUTH_UPSTREAM');
  });

  it('refuses placeholder or missing keys', () => {
    for (const env of [{ ANON_KEY: 'change-me', SERVICE_ROLE_KEY: 'x' }, { ANON_KEY: 'x', SERVICE_ROLE_KEY: 'change-me' }, { ANON_KEY: 'x' }]) {
      expect(() => readConfig({ ...upstreams, ...env })).toThrow("is empty or still the placeholder 'change-me'");
    }
  });

  it('makes the server exit with the reason', () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('index.js', import.meta.url))],
      { env: { ...upstreams, ANON_KEY: 'change-me' }, encoding: 'utf8', timeout: 10000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("[server] ANON_KEY is empty or still the placeholder 'change-me'.");
    expect(r.stderr).toContain('scripts/generate-supabase-secrets.sh');
  });
});
