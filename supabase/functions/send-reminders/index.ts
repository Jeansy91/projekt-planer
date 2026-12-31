import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/response.ts';
import { loadVapidKeys } from '../_shared/vapid.ts';
import { sendPush, UnusableKeyError } from '../_shared/webPush.ts';
import { reminderMessage, type ReminderSummary } from './message.ts';

const CONCURRENCY = 10;
// The edge runtime drops a request after 150 s. What is left by then is picked
// up by the next run.
const TIME_BUDGET_MS = 60_000;
const MAX_FAILURES = 20;

type Claimed = {
  id: string; user_id: string; endpoint: string; p256dh: string; auth: string;
  language: 'de' | 'en'; local_date: string; failures: number;
};

const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

// Compares digests of equal length without stopping at the first difference
const sameSecret = async (given: string, expected: string) => {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
};

const forEachLimited = async <T>(values: T[], task: (value: T) => Promise<void>) => {
  const queue = values.values();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (const value of queue) await task(value);
  }));
};

// Client errors of the push service will not go away, apart from a timeout and rate limiting
const isPermanent = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

const fetchSummary = async (supabaseAdmin: any, userId: string, today: string): Promise<ReminderSummary> => {
  const { data, error } = await supabaseAdmin.rpc('reminder_summary', { p_user_id: userId, p_today: today });
  if (error) throw new Error(`reminder_summary: ${error.message}`);
  return data;
};

const vapidSubject = () => {
  const url = Deno.env.get('PROJEKT_PLANER_URL');
  return url?.startsWith('https://') ? url : 'mailto:noreply@example.com';
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const secret = req.headers.get('x-reminder-secret');
    // Checked before the database is asked, as anyone can call this function
    if (!secret || !/^[0-9a-f]{64}$/.test(secret)) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    const { data: config, error: configError } = await supabaseAdmin.from('push_config').select('trigger_secret').single();
    if (configError) throw new Error(`push_config: ${configError.message}`);
    if (!await sameSecret(secret, config.trigger_secret)) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const vapid = { vapidKeys: await loadVapidKeys(supabaseAdmin), subject: vapidSubject() };
    const result = { sent: 0, skipped: 0, removed: 0, failed: 0 };
    const summaries = new Map<string, Promise<ReminderSummary>>();

    const update = async (device: Claimed, values: Record<string, unknown>) => {
      const { error } = await supabaseAdmin.from('push_subscriptions').update(values).eq('id', device.id);
      if (error) throw new Error(`update: ${error.message}`);
    };

    const remove = async (device: Claimed) => {
      const { error } = await supabaseAdmin.from('push_subscriptions').delete().eq('id', device.id);
      if (error) throw new Error(`delete: ${error.message}`);
      result.removed++;
    };

    // Without a change of last_sent_on the lease runs out and a later run retries
    const deliver = async (device: Claimed) => {
      try {
        const key = `${device.user_id} ${device.local_date}`;
        if (!summaries.has(key)) summaries.set(key, fetchSummary(supabaseAdmin, device.user_id, device.local_date));
        const message = reminderMessage(await summaries.get(key)!, device.local_date, device.language);
        if (!message) {
          await update(device, { last_sent_on: device.local_date });
          result.skipped++;
          return;
        }
        let status: number | undefined;
        try {
          status = await sendPush(device, message, vapid);
        } catch (err) {
          if (!(err instanceof UnusableKeyError)) throw err;
        }
        // 404 and 410: the browser has dropped the subscription
        if (status === 404 || status === 410) {
          await remove(device);
        } else if (status !== undefined && status >= 200 && status < 300) {
          await update(device, { last_sent_on: device.local_date, failures: 0 });
          result.sent++;
        } else if (status === undefined || isPermanent(status)) {
          if (device.failures + 1 >= MAX_FAILURES) return await remove(device);
          await update(device, { failures: device.failures + 1 });
          throw new Error(status === undefined ? 'unusable subscription key' : `push service answered ${status}`);
        } else {
          throw new Error(`push service answered ${status}`);
        }
      } catch (err) {
        // The message of a failed fetch contains the endpoint
        console.error('send-reminders: delivery failed:', err.message.replace(/https?:\/\/[^\s)'"]+/g, '<url>'));
        result.failed++;
      }
    };

    const deadline = Date.now() + TIME_BUDGET_MS;
    while (Date.now() < deadline) {
      const { data, error } = await supabaseAdmin.rpc('claim_push_subscriptions');
      if (error) throw new Error(`claim_push_subscriptions: ${error.message}`);
      if (!data.length) break;
      await forEachLimited(data as Claimed[], async (device) => {
        if (Date.now() < deadline) await deliver(device);
      });
    }

    return jsonResponse(result);
  } catch (err) {
    console.error('send-reminders error:', err.message);
    return jsonResponse({ error: 'Internal error' }, 500);
  }
});
