import { describe, it, expect } from 'vitest';
import { createApp, fakeLogin, post, seen, reply } from './testServices.js';

const NAMES = ['change-email', 'change-password', 'delete-account', 'enroll-mfa', 'invite-user', 'push-public-key'];

describe('functions', () => {
  it.each(NAMES)('%s should only accept POST', async (name) => {
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(await seen(await post(createApp(), name, { method }))).toEqual(reply(405, { error: 'Method not allowed' }));
    }
  });

  // send-reminders was the HTTP trigger of the reminders, which now run on a timer
  it.each(['unknown', 'send-reminders', 'change-password/extra', ''])('should answer 404 for "%s"', async (name) => {
    const login = fakeLogin();
    for (const method of ['POST', 'GET', 'OPTIONS']) {
      const res = await post(createApp({ login }), name, { method, headers: { 'x-reminder-secret': 'a'.repeat(64) } });
      expect(await seen(res)).toEqual(reply(404, { error: 'Not found' }));
    }
    expect(login.log).toEqual([]);
  });

  it.each(NAMES)('%s should require a session, before the body is read', async (name) => {
    const login = fakeLogin();
    expect(await seen(await post(createApp({ login }), name, { cookie: null, body: '{nope' })))
      .toEqual(reply(401, { error: 'Unauthorized' }));
    expect(login.names()).toEqual(['sessionOf']);
  });

  it.each(NAMES)('%s should refuse another site, before the session is read', async (name) => {
    for (const origin of ['https://evil.example', 'null', null]) {
      const login = fakeLogin();
      const res = await post(createApp({ login }), name, { origin, body: '{}' });
      expect([res.status, (await res.json()).error]).toEqual([403, 'invalid_origin']);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(login.log).toEqual([]);
    }
  });

  it.each(NAMES)('%s should refuse a body over 100 kB without reading it further', async (name) => {
    const login = fakeLogin();
    const body = JSON.stringify({ password: 'x'.repeat(100 * 1024) });
    const res = await post(createApp({ login }), name, { body, headers: { 'content-length': String(body.length) } });
    expect(await seen(res)).toEqual(reply(413, { error: 'Request too large' }));
    expect(login.log).toEqual([]);
  });
});

// The checks before any write, shared by the functions that ask for the password again
describe.each([
  ['change-email', { newEmail: 'new@x.de', password: 'pw' }, ['acceptsEmail', 'changeEmail']],
  ['change-password', { oldPassword: 'pw', newPassword: 'next-password' }, ['setPassword']],
  ['delete-account', { password: 'pw' }, ['query', 'revoke', 'removeAvatar']],
  ['enroll-mfa', { action: 'unenroll', factorId: '33333333-3333-4333-8333-333333333333', password: 'pw' }, ['remove']],
])('%s: checks before writing', (name, body, writes) => {
  const call = async (answers) => {
    const login = fakeLogin(answers);
    const record = (what) => async () => {
      login.log.push([what]);
      return [];
    };
    const app = createApp({ login, db: { query: record('query') }, avatars: { remove: record('removeAvatar') } });
    const answer = await seen(await post(app, name, { body: JSON.stringify(body) }));
    return { answer, log: login.names() };
  };
  const checked = ['sessionOf', 'take', 'passwordMatches'];

  it('should check session, limit and password in this order, then write', async () => {
    const success = { success: true, ...(name === 'change-email' && { confirmationSent: true }) };
    expect(await call()).toEqual({ answer: reply(200, success), log: [...checked, ...writes] });
  });

  it('should stop at the limit', async () => {
    expect(await call({ take: () => false }))
      .toEqual({ answer: reply(429, { error: 'rate_limited' }), log: ['sessionOf', 'take'] });
  });

  it('should answer 403 for a wrong password', async () => {
    expect(await call({ passwordMatches: () => false }))
      .toEqual({ answer: reply(403, { error: 'invalid_password' }), log: checked });
  });

  it.each(checked)('should answer 500 when %s throws, and write nothing', async (step) => {
    const { answer, log } = await call({ [step]: () => { throw new Error('boom'); } });
    expect(answer).toEqual(reply(500, { error: 'Internal error' }));
    expect(log).toEqual(checked.slice(0, checked.indexOf(step) + 1));
  });
});
