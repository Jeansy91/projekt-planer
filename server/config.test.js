import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';

const upstreams = {
  AUTH_UPSTREAM: 'http://auth:9999',
  REST_UPSTREAM: 'http://rest:3000',
  REALTIME_UPSTREAM: 'http://realtime:4000',
};
const keys = { ANON_KEY: 'eyJ.a.b', SERVICE_ROLE_KEY: 'eyJ.c.d' };
const complete = { ...upstreams, ...keys, DATABASE_URL: 'postgresql://db' };

describe('config', () => {
  it('only serves the app without upstream variables, whatever the keys say', () => {
    expect(readConfig({ ANON_KEY: 'change-me' })).toMatchObject({ port: 80, gateway: null });
  });

  it('passes nothing but the two public values to the browser', () => {
    const { publicEnv } = readConfig({ ...complete, SMTP_PASSWORD: 'secret' });
    expect(publicEnv).toEqual({ SUPABASE_PROJECT_URL: '', SUPABASE_PUBLISHABLE_KEY: '' });
  });

  it('reads all upstreams', () => {
    const { gateway } = readConfig(complete);
    expect(gateway.upstreams.rest.href).toBe('http://rest:3000/');
  });

  it('names the missing upstream variables', () => {
    expect(() => readConfig({ AUTH_UPSTREAM: 'http://auth:9999', REST_UPSTREAM: 'http://rest:3000', ...keys }))
      .toThrow('Missing REALTIME_UPSTREAM');
  });

  it('rejects an upstream that is not plain HTTP', () => {
    expect(() => readConfig({ ...complete, AUTH_UPSTREAM: 'https://auth' })).toThrow('AUTH_UPSTREAM');
  });

  it('needs the database for the account functions and reminders', () => {
    expect(() => readConfig({ ...upstreams, ...keys })).toThrow('DATABASE_URL is not set');
  });

  it.each(['FUNCTIONS_UPSTREAM', 'STORAGE_UPSTREAM'])('ignores %s of a removed service', (name) => {
    expect(readConfig({ [name]: 'http://gone:9000' }).gateway).toBeNull();
    expect(Object.keys(readConfig({ ...complete, [name]: 'x' }).gateway.upstreams))
      .toEqual(['auth', 'rest', 'realtime']);
  });

  it('reads the folder of the profile pictures', () => {
    expect(readConfig({ ...complete, OLD_STORAGE_DIR: '/old-storage' }).gateway.oldStorageDir).toBe('/old-storage');
    expect(readConfig(complete).gateway.avatarsDir).toBeNull();
    expect(readConfig({ ...complete, AVATARS_DIR: '/avatars' }).gateway.avatarsDir).toBe('/avatars');
  });

  it('reads the mail settings and the URL of the app', () => {
    const { gateway } = readConfig({
      ...complete, SMTP_HOSTNAME: 'mail', SMTP_PORT: '587', SMTP_USERNAME: 'u', SMTP_PASSWORD: 'p',
      SMTP_FROM: 'a@b.de', PROJEKT_PLANER_URL: 'https://app.example',
    });
    expect(gateway.smtp).toEqual({ host: 'mail', port: 587, user: 'u', pass: 'p', from: 'a@b.de' });
    expect(gateway.appUrl).toBe('https://app.example');
    expect(readConfig(complete).gateway.smtp.port).toBe(465);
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
