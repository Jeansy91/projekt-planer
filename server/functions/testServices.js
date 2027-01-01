// Helpers for the tests of the functions, not part of the image
import { createOriginCheck } from '../auth/origin.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
import { createFunctions } from './index.js';

export const ME = '11111111-1111-4111-8111-111111111111';
export const VICTIM = '22222222-2222-4222-8222-222222222222';
export const FACTOR = '33333333-3333-4333-8333-333333333333';
export const PROJECT = '44444444-4444-4444-8444-444444444444';
export const SESSION = '55555555-5555-4555-8555-555555555555';

export const APP_URL = 'https://app.example';
export const COOKIE = 'better-auth.session_token=t.s';
const USER = { id: ME, email: 'me@x.de' };

/**
 * The login as the functions use it. `log` records what is called; each name in
 * `answers` replaces what that call returns, or throws.
 */
export const fakeLogin = (answers = {}) => {
  const log = [];
  const call = (name, fallback) => async (...args) => {
    log.push([name, ...args]);
    return name in answers ? answers[name](...args) : fallback;
  };
  return {
    log,
    names: () => log.map(([name]) => name),
    sessionOf: async (cookie) => {
      log.push(['sessionOf']);
      if ('sessionOf' in answers) return answers.sessionOf(cookie);
      return cookie === COOKIE ? { user: USER, sessionId: SESSION } : null;
    },
    limits: { take: call('take', true) },
    passwordMatches: call('passwordMatches', true),
    setPassword: call('setPassword'),
    acceptsEmail: call('acceptsEmail', true),
    changeEmail: call('changeEmail', 'sent'),
    revoke: call('revoke'),
    factors: {
      list: call('list', []),
      enroll: call('enroll', { factorId: FACTOR, secret: 'SECRET', uri: 'otpauth://totp/x' }),
      activate: call('activate', 'ok'),
      remove: call('remove', true),
    },
  };
};

export const createApp = ({ login = fakeLogin(), db, avatars, smtp = {}, appUrl = APP_URL } = {}) => createFunctions({
  login, db, avatars, smtp, appUrl, origins: createOriginCheck(appUrl),
});

export const post = (app, name, { method = 'POST', cookie = COOKIE, origin = APP_URL, body, headers = {} } = {}) =>
  app.request(`/functions/v1/${name}`, {
    method,
    headers: { ...(origin !== null && { origin }), ...(cookie !== null && { cookie }), ...headers },
    body,
  });

const HEADERS = { ...SECURITY_HEADERS, 'content-security-policy': SANDBOX_CSP, 'cache-control': 'no-store' };

// Everything a caller can see of a response, with the body as raw text
export const seen = async (res) => ({
  status: res.status,
  headers: Object.fromEntries(res.headers),
  body: await res.text(),
});
export const reply = (status, body) => ({
  status,
  headers: { ...HEADERS, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
