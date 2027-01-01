import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, fakeLogin, post, seen, reply, ME, SESSION } from './testServices.js';

let login;

beforeEach(() => {
  login = fakeLogin();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const raw = async (body) => seen(await post(createApp({ login }), 'change-email', { body }));
const call = (newEmail = 'New@B.c') => raw(JSON.stringify({ newEmail, password: 'pw' }));
const changes = () => login.log.filter(([name]) => name === 'changeEmail');

describe('change-email', () => {
  it.each([
    ['sent', 200, { success: true, confirmationSent: true }],
    ['changed', 200, { success: true }],
    ['taken', 422, { error: 'A user with this email address has already been registered' }],
    ['no_mail', 503, { error: 'mail_unavailable' }],
    ['limited', 429, { error: 'rate_limited' }],
  ])('should answer a change that is "%s" with %i', async (outcome, status, body) => {
    login = fakeLogin({ changeEmail: () => outcome });
    expect(await call()).toEqual(reply(status, body));
    expect(changes()).toEqual([['changeEmail', ME, SESSION, 'New@B.c']]);
  });

  it('should refuse an address nobody could sign in with, and change nothing', async () => {
    login = fakeLogin({ acceptsEmail: () => false });
    expect(await call()).toEqual(reply(400, { error: 'Invalid email' }));
    expect(changes()).toEqual([]);
  });

  it('should answer 500 for any other failure', async () => {
    login = fakeLogin({ changeEmail: () => { throw new Error('db down'); } });
    expect(await call()).toEqual(reply(500, { error: 'Internal error' }));
  });

  it.each([
    [{}],
    [{ newEmail: 'new@b.c' }],
    [{ password: 'pw' }],
    [{ newEmail: '', password: 'pw' }],
  ])('should answer 400 for %o and change nothing', async (body) => {
    expect(await raw(JSON.stringify(body))).toEqual(reply(400, { error: 'newEmail and password required' }));
    expect(changes()).toEqual([]);
  });

  it.each(['nope', 'a@@b.de', 'a@b.de c@d.de', 123])('should answer 400 for the address %s', async (newEmail) => {
    expect(await call(newEmail)).toEqual(reply(400, { error: 'Invalid email' }));
    expect(changes()).toEqual([]);
  });

  it('should answer 500 for a body that is no JSON', async () => {
    expect(await raw('{nope')).toEqual(reply(500, { error: 'Internal error' }));
    expect(changes()).toEqual([]);
  });
});
