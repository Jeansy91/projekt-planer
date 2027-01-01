import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PASSWORD, randomClient, uniqueEmail } from './helpers';

// Backend of the push reminders against the self-hosted stack. Nothing is sent
// to a push service.
const dbUrl = process.env.E2E_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const psql = async (...commands) => {
  const { stdout } = await promisify(execFile)('psql',
    [dbUrl, '-X', '-qtA', '-v', 'ON_ERROR_STOP=1', ...commands.flatMap(command => ['-c', command])]);
  return stdout.trim();
};
// Runs a query as the service role and rolls it back, so that nothing is claimed for real
const asServiceRole = (query) => psql('begin', 'set local role service_role', query, 'rollback');

// A morning within the life of the session, which ends after 30 days without use
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const claimedEndpoints = () =>
  asServiceRole(`select endpoint from public.claim_push_subscriptions('${TOMORROW} 10:00Z')`);

test('a signed-in user registers a device for reminders', async ({ request, baseURL }) => {
  // The session cookie stays with `request`; the server wants to know the origin
  const post = (path, data) => request.post(path, { data, headers: { origin: baseURL, ...randomClient() } });
  const signUp = await post('/api/auth/sign-up', { email: uniqueEmail('push'), password: PASSWORD, name: 'Push' });
  expect(signUp.status()).toBe(200);
  const { user } = await signUp.json();

  const key = await post('/functions/v1/push-public-key', {});
  expect(key.status()).toBe(200);
  expect((await key.json()).publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);

  const { publicKey } = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`;
  const saved = await post('/api/v1/push-subscriptions', {
    endpoint,
    p256dh: Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'),
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
    time_zone: 'UTC',
    language: 'de',
  });
  expect(saved.status()).toBe(204);
  expect(await psql(`select endpoint from public.push_subscriptions where user_id = '${user.id}'`)).toBe(endpoint);

  const response = await post('/functions/v1/send-reminders', {});
  // The reminders run on a timer in the server, there is no route to trigger them
  expect(response.status()).toBe(404);

  const summary = JSON.parse(await asServiceRole(`select public.reminder_summary('${user.id}', '2030-01-01')`));
  expect(summary).toEqual({ items: [], upcoming_count: 0, overdue_count: 0, newly_overdue: false });

  expect(await claimedEndpoints()).toContain(endpoint);
  expect((await post('/api/auth/sign-out', {})).status()).toBe(200);
  expect(await claimedEndpoints()).not.toContain(endpoint);
});
