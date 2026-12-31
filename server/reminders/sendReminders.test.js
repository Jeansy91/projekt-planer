import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendReminders } from './sendReminders.js';
import { toBase64Url } from './webPush.js';

const ME = '11111111-1111-4111-8111-111111111111';
const VICTIM = '22222222-2222-4222-8222-222222222222';
const TODAY = '2026-03-10';

let batches;
let summaries;
let deleted, summaryCalls, pushed;
let updates;
let status;
let vapidKeys;
let p256dh;

const db = {
  query: async (sql, values) => {
    if (sql.includes('from public.push_config')) return [{ vapid_keys: vapidKeys }];
    if (sql.includes('claim_push_subscriptions')) {
      expect(sql).toContain('local_date::text');
      return batches.shift() ?? [];
    }
    if (sql.includes('reminder_summary')) {
      summaryCalls.push(`${values[0]} ${values[1]}`);
      return [{ summary: summaries[values[0]] }];
    }
    const [id, second] = values;
    if (sql.startsWith('delete')) deleted.push(id);
    else if (sql.includes('last_sent_on')) updates[id] = { last_sent_on: second, ...(sql.includes('failures = 0') && { failures: 0 }) };
    else updates[id] = { failures: second };
    return [];
  },
};

const upcoming = { items: [{ title: 'a', parent_title: null, project_title: null, due_date: TODAY }], upcoming_count: 1, overdue_count: 0, newly_overdue: false };
const nothing = { items: [], upcoming_count: 0, overdue_count: 0, newly_overdue: false };

beforeEach(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  vapidKeys = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const client = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  p256dh = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', client.publicKey)));
  batches = [];
  summaries = { [ME]: upcoming, [VICTIM]: nothing };
  deleted = [];
  updates = {};
  summaryCalls = [];
  pushed = [];
  status = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url) => {
    const id = url.split('/').pop();
    pushed.push(id);
    const result = status[id] ?? 201;
    if (result instanceof Error) throw result;
    return new Response(null, { status: result });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const device = (id, extra = {}) => ({
  id, user_id: ME, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  language: 'de', local_date: TODAY, failures: 0, ...extra,
});

const call = () => sendReminders({ db, appUrl: 'https://app.example' });

const done = { last_sent_on: TODAY, failures: 0 };

describe('sendReminders', () => {
  it('should push once per device and mark sent and skipped devices', async () => {
    batches = [[device('d1'), device('d2', { failures: 3 })], [device('d3'), device('d4', { user_id: VICTIM })]];
    expect(await call()).toEqual({ sent: 3, skipped: 1, removed: 0, failed: 0 });
    expect(pushed.sort()).toEqual(['d1', 'd2', 'd3']);
    expect(summaryCalls.sort()).toEqual([`${ME} ${TODAY}`, `${VICTIM} ${TODAY}`]);
    expect(updates).toEqual({ d1: done, d2: done, d3: done, d4: { last_sent_on: TODAY } });
  });

  it('should remove gone subscriptions and leave temporary failures to a later run', async () => {
    status = {
      gone: 410, missing: 404, broken: 500, limited: 429, moved: 301,
      offline: new Error('error sending request for url (https://fcm.googleapis.com/fcm/send/offline)'),
    };
    batches = [['gone', 'missing', 'broken', 'limited', 'moved', 'offline', 'fine'].map(id => device(id, { failures: 19 }))];
    expect(await call()).toEqual({ sent: 1, skipped: 0, removed: 2, failed: 4 });
    expect(deleted.sort()).toEqual(['gone', 'missing']);
    expect(updates).toEqual({ fine: done });
    expect(vi.mocked(console.error).mock.calls.join('\n')).not.toContain('fcm.googleapis.com');
  });

  it('should count permanent failures and remove the device at the twentieth', async () => {
    status = { rejected: 403, invalid: 400, last: 401 };
    batches = [[
      device('rejected'), device('invalid', { failures: 5 }), device('badkey', { p256dh: 'B'.repeat(87) }),
      device('last', { failures: 19 }),
    ]];
    expect(await call()).toEqual({ sent: 0, skipped: 0, removed: 1, failed: 3 });
    expect(updates).toEqual({ rejected: { failures: 1 }, invalid: { failures: 6 }, badkey: { failures: 1 } });
    expect(deleted).toEqual(['last']);
  });

  it('should keep running with more devices than the concurrency limit', async () => {
    batches = [Array.from({ length: 35 }, (_, i) => device(`d${i}`))];
    expect(await call()).toEqual({ sent: 35, skipped: 0, removed: 0, failed: 0 });
  });

  it('should stop between devices when the time budget is used up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('fetch', async () => {
      vi.advanceTimersByTime(61_000);
      return new Response(null, { status: 201 });
    });
    batches = [Array.from({ length: 35 }, (_, i) => device(`d${i}`)), [device('next')]];
    const { sent } = await call();
    // Only what was already in flight is finished
    expect(sent).toBeLessThanOrEqual(10);
    expect(batches).toHaveLength(1);
  });
});
