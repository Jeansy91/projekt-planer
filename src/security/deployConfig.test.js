import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readConfig } from '../../server/config.js';
import { SECURITY_HEADERS } from '../../server/responses.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('server security headers (CF-1)', () => {
  it('sets anti-clickjacking and hardening headers', () => {
    expect(SECURITY_HEADERS).toEqual({
      'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
    });
  });

  it('serves the image with this server', () => {
    expect(read('Dockerfile')).toMatch(/^COPY server server$/m);
    expect(read('Dockerfile')).toContain('workspaces focus @projekt-planer/server --production');
    expect(read('docker/entrypoint.sh')).toMatch(/^exec node \/app\/server\/index\.js$/m);
  });
});

describe('entrypoint migrations (CF-3)', () => {
  // Static check: psql paths in entrypoint.sh are hardcoded, so a
  // behavioural test would need a refactor and a running Postgres.
  const script = read('docker/entrypoint.sh');
  const psqlCalls = script
    .replace(/\\\n\s*/g, ' ')
    .split('\n')
    .filter((l) => /^\s*(applied=\$\()?psql /.test(l) && !/-tAc/.test(l));

  it('finds the migration psql calls', () => {
    expect(psqlCalls.length).toBe(2);
  });

  it('every state-changing psql call stops on error', () => {
    for (const call of psqlCalls) expect(call).toContain('-v ON_ERROR_STOP=1');
  });

  it('applies a migration file and its _migrations insert in one transaction', () => {
    const apply = psqlCalls.find((c) => c.includes('-f "$f"'));
    expect(apply).toContain('--single-transaction');
    expect(apply).toContain('INSERT INTO public._migrations');
    expect(script).not.toMatch(/psql "\$DATABASE_URL" -c "INSERT INTO public\._migrations/);
  });
});

describe('self-hosted placeholder secret guard (CF-4)', () => {
  const compose = read('docker-compose.self-hosted.yml');

  // The guard of the server (server/config.js) only applies with the databases set
  it('has two services, the app and the database', () => {
    const services = compose.slice(compose.indexOf('\nservices:'), compose.indexOf('\nvolumes:'));
    expect(services.match(/^ {2}[a-z]+:$/gm)).toEqual(['  app:', '  db:']);
    expect(compose.replace(/^\s*#.*$/gm, '')).not.toMatch(/gotrue|supabase\/|AUTH_UPSTREAM|ANON_KEY|SERVICE_ROLE_KEY/);
  });

  // Without them there are no mails and the reminders have no link
  it('gives the server the database, the mail settings and the URL of the app', () => {
    const app = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  db:'));
    for (const name of ['DATABASE_URL', 'API_DATABASE_URL', 'AUTH_SECRET', 'JWT_SECRET', 'SMTP_HOSTNAME', 'SMTP_PORT', 'SMTP_USERNAME', 'SMTP_PASSWORD', 'SMTP_FROM', 'SMTP_SENDER_NAME', 'PROJEKT_PLANER_URL', 'DISABLE_SIGNUP', 'ENABLE_EMAIL_AUTOCONFIRM', 'TRUSTED_PROXIES']) {
      expect(app).toMatch(new RegExp(`^ {6}${name}: \\S`, 'm'));
    }
  });

  // Outside of a volume the pictures would be lost with the container
  it('keeps the profile pictures on a volume that the server can write', () => {
    expect(compose).toContain('AVATARS_DIR: /avatars\n');
    expect(compose).toContain('- ${AVATARS_DIR:-avatars}:/avatars\n');
    expect(read('Dockerfile')).toContain('mkdir /avatars && chown node:node /avatars');
    expect(read('docker/entrypoint.sh')).toContain('chown -R node:node "$AVATARS_DIR"');
    // The pictures of earlier versions are only read
    expect(compose).toContain('- storage-data:/old-storage:ro\n');
  });

  const example = Object.fromEntries(read('.env.self-hosted.example').match(/^[A-Z_]+=.*$/gm).map((line) => line.split('=')));
  const database = { DATABASE_URL: 'd', API_DATABASE_URL: 'd' };

  it('refuses the placeholders of the example file', () => {
    expect(example.AUTH_SECRET).toBe('change-me');
    expect(() => readConfig({ ...example, ...database })).toThrow('AUTH_SECRET is empty, the placeholder');
    expect(readConfig({ ...example, ...database, AUTH_SECRET: 's'.repeat(40) }).backend).not.toBeNull();
    // An installation of an earlier release has no AUTH_SECRET
    expect(readConfig({ ...database, PROJEKT_PLANER_URL: 'http://a', JWT_SECRET: 's'.repeat(40) }).backend.secret)
      .toBe('s'.repeat(40));
  });

  // Only a role without rights of its own lets the policies decide every query
  it('connects the data API as authenticator', () => {
    expect(compose).toContain('API_DATABASE_URL: postgresql://authenticator:${POSTGRES_PASSWORD}@db:5432/postgres\n');
  });
});

describe('supply-chain cooldown and release environment (CI-2, CI-3)', () => {
  it('delays dependency updates by a week', () => {
    const dependabot = read('.github/dependabot.yml');
    const ecosystems = dependabot.match(/package-ecosystem:/g).length;
    expect(dependabot.match(/cooldown:\n\s+default-days: 7/g)).toHaveLength(ecosystems);
    expect(read('.yarnrc.yml')).toMatch(/^npmMinimalAgeGate: 10080$/m);
  });

  it('runs the release job in the release environment', () => {
    const workflow = read('.github/workflows/build-image.yml');
    expect(workflow).toMatch(/ {2}release:\n(?: {4}.*\n)*? {4}environment: release\n/);
  });
});
