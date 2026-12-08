import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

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
