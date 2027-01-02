import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, fakeLogin, post, seen, reply, FACTOR, ME, SESSION, VICTIM } from './testServices.js';

let login;
let answers;

beforeEach(() => {
  answers = {};
  login = fakeLogin(answers);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const call = async (body) => seen(await post(createApp({ login }), 'enroll-mfa', { body: JSON.stringify(body) }));
const called = (name) => login.log.filter(([n]) => n === name);

describe('enroll-mfa', () => {
  it('enroll gives the secret and a QR code of the calling user', async () => {
    const answer = await call({ action: 'enroll', password: 'pw' });
    const body = JSON.parse(answer.body);
    expect(body).toMatchObject({ factorId: FACTOR, secret: 'SECRET' });
    expect(body.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(Buffer.from(body.qr.split(',')[1], 'base64').toString()).toContain('<svg');
    expect(called('enroll')).toEqual([['enroll', ME, 'me@x.de']]);
    expect(called('passwordMatches')).toEqual([['passwordMatches', ME, 'pw']]);
  });

  it.each([
    ['without a password', {}, undefined, 400, 'password required'],
    ['with a wrong password', { password: 'no' }, { passwordMatches: () => false }, 403, 'invalid_password'],
    ['past the limit of the password', { password: 'pw' }, { take: () => false }, 429, 'rate_limited'],
  ])('enroll %s is refused, without a secret', async (_name, extra, override, status, error) => {
    Object.assign(answers, override);
    expect(await call({ action: 'enroll', ...extra })).toEqual(reply(status, { error }));
    expect(called('enroll')).toEqual([]);
  });

  it('enroll is refused while 2FA is on, without a secret', async () => {
    answers.enroll = () => null;
    expect(await call({ action: 'enroll', password: 'pw' })).toEqual(reply(409, { error: '2FA is already set up' }));
  });

  it('verify switches it on for this session', async () => {
    expect(await call({ action: 'verify', factorId: FACTOR, code: '123456' })).toEqual(reply(200, { success: true }));
    expect(called('activate')).toEqual([['activate', ME, SESSION, FACTOR, '123456']]);
  });

  it.each([
    ['not_found', 404, 'Factor not found'],
    ['invalid_code', 422, 'invalid_code'],
  ])('verify answers %s with %i', async (result, status, error) => {
    answers.activate = () => result;
    expect(await call({ action: 'verify', factorId: FACTOR, code: '123456' })).toEqual(reply(status, { error }));
  });

  it('verify has a limit of its own', async () => {
    answers.take = () => false;
    expect(await call({ action: 'verify', factorId: FACTOR, code: '123456' })).toEqual(reply(429, { error: 'rate_limited' }));
    expect(called('activate')).toEqual([]);
  });

  it.each([{ action: 'verify' }, { action: 'verify', factorId: FACTOR }, { action: 'verify', code: '1' },
    { action: 'verify', factorId: FACTOR, code: 123456 }])('verify needs factor and code: %o', async (body) => {
    expect(await call(body)).toEqual(reply(400, { error: 'factorId and code required' }));
  });

  it('unenroll removes a factor of the calling user only', async () => {
    answers.remove = (userId) => userId === VICTIM;
    expect(await call({ action: 'unenroll', factorId: FACTOR, password: 'pw' }))
      .toEqual(reply(404, { error: 'Factor not found' }));
    expect(called('remove')).toEqual([['remove', ME, FACTOR]]);
  });

  it.each([
    [{ action: 'unenroll' }, 'factorId required'],
    [{ action: 'unenroll', factorId: FACTOR }, 'password required'],
    [{ action: 'unenroll', factorId: '../other', password: 'pw' }, 'Invalid factorId'],
    [{ action: 'verify', factorId: 'x', code: '123456' }, 'Invalid factorId'],
    [{ action: 'other' }, 'Unknown action'],
  ])('answers 400 for %o and removes nothing', async (body, error) => {
    expect(await call(body)).toEqual(reply(400, { error }));
    expect(called('remove')).toEqual([]);
  });

  it('list gives what is set up', async () => {
    answers.list = () => [{ id: FACTOR, factor_type: 'totp', status: 'verified' }];
    expect(await call({ action: 'list' })).toEqual(reply(200, { factors: answers.list() }));
  });

  // A failed lookup must not look like "no factors"
  it('list answers 500 when the lookup fails', async () => {
    answers.list = () => { throw new Error('db down'); };
    expect(await call({ action: 'list' })).toEqual(reply(500, { error: 'Internal error' }));
  });
});
