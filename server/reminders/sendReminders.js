import { logError } from '../log.js';
import { reminderMessage } from './message.js';
import { loadVapidKeys } from './vapid.js';
import { sendPush, UnusableKeyError } from './webPush.js';

const CONCURRENCY = 10;
// Well within the lease of 10 minutes. What is left by then is picked up by the next run
const TIME_BUDGET_MS = 60_000;
const MAX_FAILURES = 20;

const forEachLimited = async (values, task) => {
  const queue = values.values();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (const value of queue) await task(value);
  }));
};

// Client errors of the push service will not go away, apart from a timeout and rate limiting
const isPermanent = (status) => status >= 400 && status < 500 && status !== 408 && status !== 429;

const vapidSubject = (appUrl) => (appUrl?.startsWith('https://') ? appUrl : 'mailto:noreply@example.com');

/** Sends the reminders of all devices that are due now (claim_push_subscriptions). */
export const sendReminders = async ({ db, appUrl }) => {
  const vapid = { vapidKeys: await loadVapidKeys(db), subject: vapidSubject(appUrl) };
  const result = { sent: 0, skipped: 0, removed: 0, failed: 0 };
  const summaries = new Map();

  const fetchSummary = async (userId, today) =>
    (await db.query('select public.reminder_summary($1, $2) as summary', [userId, today]))[0].summary;

  const markSent = (device) => db.query(
    'update public.push_subscriptions set last_sent_on = $2 where id = $1', [device.id, device.local_date]);

  const remove = async (device) => {
    await db.query('delete from public.push_subscriptions where id = $1', [device.id]);
    result.removed++;
  };

  // Without a change of last_sent_on the lease runs out and a later run retries
  const deliver = async (device) => {
    try {
      const key = `${device.user_id} ${device.local_date}`;
      if (!summaries.has(key)) summaries.set(key, fetchSummary(device.user_id, device.local_date));
      const message = reminderMessage(await summaries.get(key), device.local_date, device.language);
      if (!message) {
        await markSent(device);
        result.skipped++;
        return;
      }
      let status;
      try {
        status = await sendPush(device, message, vapid);
      } catch (err) {
        if (!(err instanceof UnusableKeyError)) throw err;
      }
      // 404 and 410: the browser has dropped the subscription
      if (status === 404 || status === 410) {
        await remove(device);
      } else if (status !== undefined && status >= 200 && status < 300) {
        await db.query('update public.push_subscriptions set last_sent_on = $2, failures = 0 where id = $1',
          [device.id, device.local_date]);
        result.sent++;
      } else if (status === undefined || isPermanent(status)) {
        if (device.failures + 1 >= MAX_FAILURES) return await remove(device);
        await db.query('update public.push_subscriptions set failures = $2 where id = $1', [device.id, device.failures + 1]);
        throw new Error(status === undefined ? 'unusable subscription key' : `push service answered ${status}`);
      } else {
        throw new Error(`push service answered ${status}`);
      }
    } catch (err) {
      logError('[reminders] delivery failed:', err);
      result.failed++;
    }
  };

  const deadline = Date.now() + TIME_BUDGET_MS;
  while (Date.now() < deadline) {
    // local_date as text: pg would turn a date into a Date in the zone of the server
    const devices = await db.query(
      'select id, user_id, endpoint, p256dh, auth, language, local_date::text, failures from public.claim_push_subscriptions()');
    if (!devices.length) break;
    await forEachLimited(devices, async (device) => {
      if (Date.now() < deadline) await deliver(device);
    });
  }

  return result;
};
