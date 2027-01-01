import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';

const complete = {
  DATABASE_URL: 'postgresql://db',
  API_DATABASE_URL: 'postgresql://authenticator@db',
  PROJEKT_PLANER_URL: 'https://app.example',
  JWT_SECRET: 's'.repeat(40),
};

describe('config', () => {
  it('only serves the app without a database, whatever else is set', () => {
    expect(readConfig({ JWT_SECRET: 'change-me', PROJEKT_PLANER_URL: 'x' }))
      .toMatchObject({ port: 80, backend: null, publicEnv: { CLOUD: '' } });
  });

  it('passes nothing but the cloud mode to the browser', () => {
    const { publicEnv } = readConfig({ ...complete, SMTP_PASSWORD: 'secret', AUTH_SECRET: 'a'.repeat(40) });
    expect(publicEnv).toEqual({ CLOUD: 'true' });
  });

  it('reads the databases, the secret and the address of the app', () => {
    expect(readConfig(complete).backend).toMatchObject({
      databaseUrl: complete.DATABASE_URL,
      apiDatabaseUrl: complete.API_DATABASE_URL,
      secret: complete.JWT_SECRET,
      appUrl: complete.PROJEKT_PLANER_URL,
      disableSignUp: false,
      autoConfirm: false,
      trustedProxies: null,
    });
    expect(readConfig({ ...complete, AUTH_SECRET: 'a'.repeat(40) }).backend.secret).toBe('a'.repeat(40));
    expect(readConfig({ ...complete, DISABLE_SIGNUP: 'true', ENABLE_EMAIL_AUTOCONFIRM: 'true' }).backend)
      .toMatchObject({ disableSignUp: true, autoConfirm: true });
  });

  it('reads the trusted proxies', () => {
    expect(readConfig({ ...complete, TRUSTED_PROXIES: 'none' }).backend.trustedProxies).not.toBeNull();
    expect(() => readConfig({ ...complete, TRUSTED_PROXIES: 'not-an-address' })).toThrow('TRUSTED_PROXIES');
  });

  it('refuses to run beside GoTrue', () => {
    const old = { ...complete, AUTH_UPSTREAM: 'http://auth:9999' };
    expect(() => readConfig(old)).toThrow('GoTrue');
    expect(() => readConfig(old)).toThrow('docker-compose.self-hosted.yml');
  });

  it.each([
    ['DATABASE_URL'],
    ['API_DATABASE_URL'],
    ['PROJEKT_PLANER_URL'],
  ])('refuses to start without %s', (name) => {
    const env = { ...complete, [name]: '' };
    expect(() => readConfig(env)).toThrow(`Missing ${name}`);
    expect(() => readConfig(env)).toThrow('docker-compose.self-hosted.yml');
  });

  it.each(['app.example', 'ftp://app.example'])('refuses the address %s', (url) => {
    expect(() => readConfig({ ...complete, PROJEKT_PLANER_URL: url })).toThrow('PROJEKT_PLANER_URL');
  });

  it.each(['', 'change-me', 'x'.repeat(31)])('refuses the secret "%s"', (secret) => {
    expect(() => readConfig({ ...complete, JWT_SECRET: secret })).toThrow('scripts/generate-secrets.sh');
    expect(() => readConfig({ ...complete, AUTH_SECRET: secret || 'change-me' })).toThrow('scripts/generate-secrets.sh');
  });

  it.each(['FUNCTIONS_UPSTREAM', 'STORAGE_UPSTREAM', 'REST_UPSTREAM', 'REALTIME_UPSTREAM', 'ANON_KEY', 'SERVICE_ROLE_KEY'])(
    'ignores %s of a removed service', (name) => {
      expect(readConfig({ [name]: 'change-me' }).backend).toBeNull();
      expect(readConfig({ ...complete, [name]: 'change-me' })).toEqual(readConfig(complete));
    });

  it('reads the folder of the profile pictures', () => {
    expect(readConfig({ ...complete, OLD_STORAGE_DIR: '/old-storage' }).backend.oldStorageDir).toBe('/old-storage');
    expect(readConfig(complete).backend.avatarsDir).toBeNull();
    expect(readConfig({ ...complete, AVATARS_DIR: '/avatars' }).backend.avatarsDir).toBe('/avatars');
  });

  it('reads the mail settings', () => {
    const { smtp } = readConfig({
      ...complete, SMTP_HOSTNAME: 'mail', SMTP_PORT: '587', SMTP_USERNAME: 'u', SMTP_PASSWORD: 'p',
      SMTP_FROM: 'a@b.de', SMTP_SENDER_NAME: 'Planer',
    }).backend;
    expect(smtp).toEqual({ host: 'mail', port: 587, user: 'u', pass: 'p', from: 'a@b.de', senderName: 'Planer' });
    expect(readConfig(complete).backend.smtp.port).toBe(465);
  });

  it('makes the server exit with the reason', () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('index.js', import.meta.url))],
      { env: { ...complete, JWT_SECRET: 'change-me' }, encoding: 'utf8', timeout: 10000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('[server] AUTH_SECRET is empty');
    expect(r.stderr).toContain('scripts/generate-secrets.sh');
  });
});
