import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PASSWORD, uniqueEmail } from './helpers';

// Backend of the push reminders against the local Supabase. Nothing is sent to
// a push service.
const url = process.env.SUPABASE_PROJECT_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
const dbUrl = process.env.SUPABASE_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

// Runs a query as the service role and rolls it back, so that nothing is claimed for real
const asServiceRole = async (query) => {
  const commands = ['begin', 'set local role service_role', query, 'rollback'];
  const { stdout } = await promisify(execFile)('psql',
    [dbUrl, '-X', '-qtA', '-v', 'ON_ERROR_STOP=1', ...commands.flatMap(command => ['-c', command])]);
  return stdout.trim();
};

const claimedEndpoints = () =>
  asServiceRole("select endpoint from public.claim_push_subscriptions('2030-01-01 10:00Z')");

test('a signed-in user registers a device for reminders', async ({ request }) => {
  expect(url && key, 'SUPABASE_PROJECT_URL and SUPABASE_PUBLISHABLE_KEY are set').toBeTruthy();
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: signUp, error: signUpError } = await supabase.auth.signUp({ email: uniqueEmail('push'), password: PASSWORD });
  expect(signUpError).toBeNull();

  const { data, error: keyError } = await supabase.functions.invoke('push-public-key');
  expect(keyError).toBeNull();
  expect(data.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);

  const { publicKey } = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`;
  const { error: saveError } = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'),
    p_auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
    p_time_zone: 'UTC',
    p_language: 'de',
  });
  expect(saveError).toBeNull();

  const { data: rows, error: selectError } = await supabase.from('push_subscriptions').select('endpoint');
  expect(selectError).toBeNull();
  expect(rows).toEqual([{ endpoint }]);

  const response = await request.post(`${url}/functions/v1/send-reminders`, { headers: { apikey: key } });
  expect(response.status()).toBe(401);
  // The answer of the function, not of the gateway
  expect(await response.json()).toEqual({ error: 'Unauthorized' });

  const summary = JSON.parse(await asServiceRole(`select public.reminder_summary('${signUp.user.id}', '2030-01-01')`));
  expect(summary).toEqual({ items: [], upcoming_count: 0, overdue_count: 0, newly_overdue: false });

  expect(await claimedEndpoints()).toContain(endpoint);
  const { error: signOutError } = await supabase.auth.signOut();
  expect(signOutError).toBeNull();
  expect(await claimedEndpoints()).not.toContain(endpoint);
});
