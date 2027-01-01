import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LoginError } from '../auth/errors.js';
import { createApp, fakeLogin, post, seen, reply, ME, SESSION } from './testServices.js';

let login;
let answers;

beforeEach(() => {
  answers = {};
  login = fakeLogin(answers);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const call = async (body) => seen(await post(createApp({ login }), 'change-password', { body }));
const ok = JSON.stringify({ oldPassword: 'pw', newPassword: 'next-password' });
const writes = () => login.log.filter(([name]) => name === 'setPassword');

describe('change-password', () => {
  it('should set the new password of the calling user and keep this session only', async () => {
    expect(await call(ok)).toEqual(reply(200, { success: true }));
    expect(login.log).toContainEqual(['passwordMatches', ME, 'pw']);
    expect(writes()).toEqual([['setPassword', ME, 'next-password', SESSION]]);
  });

  it('should only check the old password in verify-only mode', async () => {
    expect(await call(JSON.stringify({ oldPassword: 'pw', verifyOnly: true }))).toEqual(reply(200, { success: true }));
    expect(writes()).toEqual([]);
  });

  it.each([
    [{}, 'oldPassword required'],
    [{ newPassword: 'next' }, 'oldPassword required'],
    [{ verifyOnly: true }, 'oldPassword required'],
    [{ oldPassword: 'pw' }, 'newPassword required'],
    [{ oldPassword: 'pw', newPassword: 12 }, 'newPassword required'],
  ])('should answer 400 for %o before any check', async (body, error) => {
    expect(await call(JSON.stringify(body))).toEqual(reply(400, { error }));
    expect(login.names()).toEqual(['sessionOf']);
  });

  it('should report a password the login refuses', async () => {
    answers.setPassword = () => { throw new LoginError(400, 'weak_password', 'too short'); };
    expect(await call(ok)).toEqual(reply(400, { error: 'weak_password', message: 'too short' }));
  });

  it('should answer 500 when the update throws', async () => {
    answers.setPassword = () => { throw new Error('boom'); };
    expect(await call(ok)).toEqual(reply(500, { error: 'Internal error' }));
  });

  it('should answer 500 for a body that is no JSON, without quoting it in the log', async () => {
    expect(await call('{"oldPassword": secret}')).toEqual(reply(500, { error: 'Internal error' }));
    expect(writes()).toEqual([]);
    expect(vi.mocked(console.error).mock.calls.join()).not.toContain('secret');
  });
});
