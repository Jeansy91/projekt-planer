import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('nginx security headers (CF-1)', () => {
  const nginx = read('docker/nginx.conf');
  const headers = read('docker/security-headers.conf');
  const dockerfile = read('Dockerfile');

  it('hides the server version', () => {
    expect(nginx).toMatch(/^server_tokens off;/m);
  });

  it('sets anti-clickjacking and hardening headers with always', () => {
    expect(headers).toMatch(/add_header X-Frame-Options "DENY" always;/);
    expect(headers).toMatch(/add_header Content-Security-Policy "frame-ancestors 'none'" always;/);
    expect(headers).toMatch(/add_header X-Content-Type-Options "nosniff" always;/);
    expect(headers).toMatch(/add_header Referrer-Policy "strict-origin-when-cross-origin" always;/);
  });

  it('includes the headers in the server block and every location with add_header', () => {
    const includePath = '/etc/nginx/snippets/security-headers.conf';
    // server level + location = /env-config.js
    expect(nginx.split(`include ${includePath};`).length - 1).toBe(2);
    expect(nginx).toMatch(/location = \/env-config\.js \{[^}]*add_header Cache-Control "no-store" always;[^}]*include \/etc\/nginx\/snippets\/security-headers\.conf;[^}]*\}/);
    expect(dockerfile).toContain(`COPY docker/security-headers.conf ${includePath}`);
  });
});

describe('entrypoint migrations (CF-3)', () => {
  // Static check: nginx/psql paths in entrypoint.sh are hardcoded, so a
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

describe('kong placeholder secret guard (CF-4)', () => {
  // Run only the guard block of the entrypoint (up to the first top-level "done").
  const script = read('docker/supabase/kong-entrypoint.sh');
  const guard = script.slice(0, script.indexOf('\ndone\n') + 6);
  const run = (env) =>
    spawnSync('sh', ['-c', `${guard}\necho passed`], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

  it('refuses placeholder or empty keys', () => {
    for (const env of [
      { SUPABASE_ANON_KEY: 'change-me', SUPABASE_SERVICE_KEY: 'x' },
      { SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_KEY: 'change-me' },
      { SUPABASE_ANON_KEY: 'x' },
    ]) {
      const r = run(env);
      expect(r.status).toBe(1);
      expect(r.stdout).not.toContain('passed');
    }
  });

  it('starts with generated keys', () => {
    const r = run({ SUPABASE_ANON_KEY: 'eyJ.a.b', SUPABASE_SERVICE_KEY: 'eyJ.c.d' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('passed');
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
