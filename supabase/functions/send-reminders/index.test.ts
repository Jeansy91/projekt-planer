import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadHandler, seen, reply, ME, VICTIM } from '../_test/harness.ts';
import { toBase64Url } from '../_shared/webPush.ts';

const ENV = { SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', PROJEKT_PLANER_URL: 'https://app.example' };
const SECRET = 'a'.repeat(64);
const TODAY = '2026-03-10';

let batches: any[][];
let summaries: Record<string, any>;
let deleted: string[], summaryCalls: string[], pushed: string[];
let updates: Record<string, unknown>;
let status: Record<string, number | Error>;
let clients: number;
let vapidKeys: JsonWebKey;
let p256dh: string;

const upcoming = { items: [{ title: 'a', parent_title: null, project_title: null, due_date: TODAY }], upcoming_count: 1, overdue_count: 0, newly_overdue: false };
const nothing = { items: [], upcoming_count: 0, overdue_count: 0, newly_overdue: false };

beforeEach(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  vapidKeys = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const client = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  p256dh = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', client.publicKey)));
  batches = [];
  summaries = { [ME]: upcoming, [VICTIM]: nothing };
  deleted = [];
  updates = {};
  summaryCalls = [];
  pushed = [];
  status = {};
  clients = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    const id = url.split('/').pop()!;
    pushed.push(id);
    const result = status[id] ?? 201;
    if (result instanceof Error) throw result;
    return new Response(null, { status: result });
  });
  (globalThis as any).__createClient = () => (clients++, {
    from: (table: string) => ({
      select: () => ({
        single: async () => ({
          data: table === 'push_config' ? { trigger_secret: SECRET, vapid_keys: vapidKeys } : null, error: null,
        }),
      }),
      delete: () => ({ eq: async (_: string, id: string) => { deleted.push(id); return { error: null }; } }),
      update: (values: unknown) => ({ eq: async (_: string, id: string) => { updates[id] = values; return { error: null }; } }),
    }),
    rpc: async (name: string, args: any) => {
      if (name === 'claim_push_subscriptions') return { data: batches.shift() ?? [], error: null };
      summaryCalls.push(`${args.p_user_id} ${args.p_today}`);
      return { data: summaries[args.p_user_id], error: null };
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const device = (id: string, extra: Record<string, unknown> = {}) => ({
  id, user_id: ME, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  language: 'de', local_date: TODAY, failures: 0, ...extra,
});

const call = async (secret: string | null = SECRET, method = 'POST') => {
  const h = await loadHandler('../send-reminders/index.ts', ENV);
  return seen(await h(new Request('http://f', { method, headers: secret === null ? {} : { 'x-reminder-secret': secret } })));
};

const done = { last_sent_on: TODAY, failures: 0 };

describe('send-reminders', () => {
  it.each([null, '', 'wrong', `${SECRET}a`, SECRET.slice(1), SECRET.toUpperCase()])(
    'should answer 401 for the malformed secret %j without asking the database', async (secret) => {
      expect(await call(secret)).toEqual(reply(401, { error: 'Unauthorized' }));
      expect(clients).toBe(0);
    });

  it('should answer 401 for a wrong secret', async () => {
    batches = [[device('d1')]];
    expect(await call('b'.repeat(64))).toEqual(reply(401, { error: 'Unauthorized' }));
    expect(batches).toHaveLength(1);
    expect(pushed).toEqual([]);
  });

  it('should only accept POST', async () => {
    expect(await call(SECRET, 'GET')).toEqual(reply(405, { error: 'Method not allowed' }));
  });

  it('should push once per device and mark sent and skipped devices', async () => {
    batches = [[device('d1'), device('d2', { failures: 3 })], [device('d3'), device('d4', { user_id: VICTIM })]];
    expect(await call()).toEqual(reply(200, { sent: 3, skipped: 1, removed: 0, failed: 0 }));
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
    expect(await call()).toEqual(reply(200, { sent: 1, skipped: 0, removed: 2, failed: 4 }));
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
    expect(await call()).toEqual(reply(200, { sent: 0, skipped: 0, removed: 1, failed: 3 }));
    expect(updates).toEqual({ rejected: { failures: 1 }, invalid: { failures: 6 }, badkey: { failures: 1 } });
    expect(deleted).toEqual(['last']);
  });

  it('should keep running with more devices than the concurrency limit', async () => {
    batches = [Array.from({ length: 35 }, (_, i) => device(`d${i}`))];
    expect(await call()).toEqual(reply(200, { sent: 35, skipped: 0, removed: 0, failed: 0 }));
  });

  it('should stop between devices when the time budget is used up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('fetch', async () => {
      vi.advanceTimersByTime(61_000);
      return new Response(null, { status: 201 });
    });
    batches = [Array.from({ length: 35 }, (_, i) => device(`d${i}`)), [device('next')]];
    const { body } = await call();
    // Only what was already in flight is finished
    expect(JSON.parse(body).sent).toBeLessThanOrEqual(10);
    expect(batches).toHaveLength(1);
  });
});
