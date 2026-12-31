import { describe, it, expect, vi, afterEach } from 'vitest';
import { createApp, post, seen, reply, stubServices } from './testServices.js';

afterEach(() => vi.unstubAllGlobals());

const NAMES = ['change-email', 'change-password', 'delete-account', 'enroll-mfa', 'invite-user', 'push-public-key'];

describe('functions', () => {
  it.each(NAMES)('%s should only accept POST and OPTIONS', async (name) => {
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      expect(await seen(await post(createApp(), name, { method }))).toEqual(reply(405, { error: 'Method not allowed' }));
    }
  });

  // send-reminders was the HTTP trigger of the reminders, which now run on a timer
  it.each(['unknown', 'send-reminders', 'change-password/extra', ''])('should answer 404 for "%s"', async (name) => {
    const calls = stubServices({});
    for (const method of ['POST', 'GET', 'OPTIONS']) {
      const res = await post(createApp(), name, { method, headers: { 'x-reminder-secret': 'a'.repeat(64) } });
      expect(await seen(res)).toEqual(reply(404, { error: 'Not found' }));
    }
    expect(calls).toEqual([]);
  });

  it.each(NAMES)('%s should refuse a body over 100 kB without reading it further', async (name) => {
    const calls = stubServices({});
    const body = JSON.stringify({ password: 'x'.repeat(100 * 1024) });
    const res = await post(createApp(), name, { body, headers: { 'content-length': String(body.length) } });
    expect(await seen(res)).toEqual(reply(413, { error: 'Request too large' }));
    expect(calls).toEqual([]);
  });
});
