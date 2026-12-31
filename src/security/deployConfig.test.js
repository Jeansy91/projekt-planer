import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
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

describe('entrypoint reminder trigger', () => {
  const script = read('docker/entrypoint.sh');
  const block = script.slice(script.indexOf('functions_url='), script.indexOf('exec node'));
  // Stubs for the three commands of the loop; it ends at the third sleep
  const run = (env, { psql = 'echo s3cret', curl = 'true' } = {}) => spawnSync('sh', ['-c', `
    set -e
    sleeps=0
    sleep() { echo "sleep $1"; sleeps=$((sleeps+1)); [ $sleeps -lt 3 ] || exit 0; }
    psql() { ${psql}; }
    curl() { echo "curl $* stdin=$(cat)"; ${curl}; }
    ${block}
    wait
  `], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).stdout;
  const env = { DATABASE_URL: 'postgresql://db', SUPABASE_PROJECT_URL: 'https://api.example/' };

  it('calls send-reminders after a minute and then every 15, with the secret on stdin only', () => {
    const call = "curl -sS -f -o /dev/null --max-time 150 -H @- -d  https://api.example/functions/v1/send-reminders stdin=x-reminder-secret: s3cret";
    expect(run(env).trim().split('\n')).toEqual(['sleep 60', call, 'sleep 900', call, 'sleep 900']);
  });

  it('prefers the internal URL', () => {
    expect(run({ ...env, SUPABASE_INTERNAL_URL: 'http://localhost' })).toContain(' http://localhost/functions/v1/send-reminders ');
    expect(read('docker-compose.self-hosted.yml')).toContain('SUPABASE_INTERNAL_URL: http://localhost');
  });

  it('keeps running after a failure and does not log the secret', () => {
    const failing = run(env, { curl: 'return 22' });
    expect(failing.match(/Warning: send-reminders failed/g)).toHaveLength(2);
    expect(failing.split('\n').filter(l => l.startsWith('[reminders]')).join()).not.toContain('s3cret');
    expect(run(env, { psql: 'return 2' }).match(/cannot read the trigger secret/g)).toHaveLength(2);
  });

  it('does nothing without a database or an API URL', () => {
    expect(run({ SUPABASE_PROJECT_URL: 'https://api.example' })).toBe('');
    expect(run({ DATABASE_URL: 'postgresql://db' })).toBe('');
  });
});

describe('self-hosted placeholder secret guard (CF-4)', () => {
  const compose = read('docker-compose.self-hosted.yml');

  // The guard of the server (server/config.js) only applies with all of these set
  it('gives the server every upstream and both keys', () => {
    for (const name of ['AUTH', 'REST', 'REALTIME', 'STORAGE', 'FUNCTIONS']) {
      expect(compose).toContain(`${name}_UPSTREAM: http://`);
    }
    expect(compose).toContain('ANON_KEY: ${ANON_KEY}\n      SERVICE_ROLE_KEY: ${SERVICE_ROLE_KEY}');
  });

  it('refuses the placeholders of the example file', () => {
    const example = Object.fromEntries(read('.env.self-hosted.example').match(/^[A-Z_]+=.*$/gm).map((line) => line.split('=')));
    const upstreams = Object.fromEntries([...compose.matchAll(/([A-Z]+_UPSTREAM): (\S+)/g)].map(([, name, url]) => [name, url]));
    expect(() => readConfig({ ...upstreams, ...example })).toThrow('ANON_KEY is empty or still the placeholder');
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
