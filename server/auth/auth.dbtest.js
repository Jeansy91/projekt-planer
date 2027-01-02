// The login against a real Postgres, through the server as the app calls it
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { connectionString, createAdmin, seed, SECRET, startApp, USERS } from '../api/testDatabase.js';
import { runAdmin } from './admin.js';
import { convertAccounts, CONVERSION } from './convert.js';
import { ROUTES } from './routes.js';
import { openSecret, sealSecret } from './totp.js';

const PASSWORD = 'correct-horse-1';

// The mails of the functions; those of the login are caught by startApp
const invites = vi.hoisted(() => ({ mails: [], during: null }));
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: async (message) => {
        await invites.during?.();
        invites.mails.push(message);
      },
    }),
  },
}));

let admin;
let app;
let apps = [];

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  admin = await createAdmin();
});
afterAll(() => admin.end());

const start = async (options) => {
  const started = await startApp(options);
  apps.push(started);
  return started;
};

beforeEach(async () => {
  await seed(admin);
  await admin.query('delete from login.limits');
  app = await start();
});
afterEach(async () => {
  await Promise.all(apps.map((a) => a.stop()));
  apps = [];
});

const rows = async (sql, values) => (await admin.query(sql, values)).rows;

// A browser: keeps the cookies and sends its Origin
const browser = (target = app) => {
  const cookies = new Map();
  const send = async (path, body, { method = 'POST', headers, raw } = {}) => {
    const response = await fetch(`${target.origin}${path}`, {
      method,
      headers: {
        // Behind a proxy that ends TLS the browser's address is not the server's
        origin: target.browserOrigin ?? target.origin,
        ...(cookies.size && { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') }),
        ...(method !== 'GET' && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: method === 'GET' ? undefined : raw ?? JSON.stringify(body ?? {}),
      redirect: 'manual',
    });
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(name.length + 1);
      if (value && !/max-age=0/i.test(set)) cookies.set(name, value);
      else cookies.delete(name);
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch { /* not JSON */ }
    return { status: response.status, body: json, text, headers: response.headers, setCookies: response.headers.getSetCookie() };
  };
  const api = (name, body, options) => send(`/api/auth/${name}`, body, options);
  const fn = (name, body, options) => send(`/functions/v1/${name}`, body, options);
  const who = async () => (await api('session')).body.user?.email ?? null;
  return { cookies, send, api, fn, who };
};

const addUser = async (email, { verified = true, password = PASSWORD, hash } = {}) => {
  const [{ id }] = await rows('insert into login.users (email, name, email_verified) values ($1, $2, $3) returning id',
    [email, email.split('@')[0], verified]);
  if (password) {
    await admin.query(
      `insert into login.accounts (user_id, account_id, provider_id, password) values ($1, $2, 'credential', $3)`,
      [id, id, hash ?? await bcrypt.hash(password, 10)]);
  }
  return id;
};

const signIn = async (email, password = PASSWORD, target = app) => {
  const client = browser(target);
  const answer = await client.api('sign-in', { email, password });
  return { client, answer };
};

// As an authenticator app computes it (RFC 6238), `steps` of 30 s from now
const codeAt = (secret, steps = 0) => {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
  const hash = createHmac('sha1', key).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

// The code of the next step is accepted too: one that has not been used yet
const codesOf = (secret) => [codeAt(secret), codeAt(secret, 1)];

const enable2fa = async (client) => {
  const enrolled = await client.fn('enroll-mfa', { action: 'enroll', password: PASSWORD });
  const { factorId, secret } = enrolled.body;
  const [first, second] = codesOf(secret);
  const verified = await client.fn('enroll-mfa', { action: 'verify', factorId, code: first });
  expect(verified.status).toBe(200);
  return { factorId, secret, code: second };
};

const linkIn = (mail) => /#(confirm|reset|change)=([\w-]+)/.exec(mail.html);
const mailed = async (target = app) => {
  await target.login.settled();
  return target.mails;
};

describe('what can be reached', () => {
  // A new name here means the library has a new endpoint. It stays unreachable
  // (routes.js calls single ones), but look at what the update changed
  const LIBRARY = [
    '/account-info', '/callback/:id', '/change-email', '/change-password', '/delete-user', '/delete-user/callback', '/error',
    '/get-access-token', '/get-session', '/link-social', '/list-accounts', '/list-sessions', '/ok', '/refresh-token',
    '/request-password-reset', '/reset-password', '/reset-password/:token', '/revoke-other-sessions', '/revoke-session',
    '/revoke-sessions', '/send-verification-email', '/sign-in/email', '/sign-in/social', '/sign-out', '/sign-up/email',
    '/two-factor/disable', '/two-factor/enable', '/two-factor/generate-backup-codes', '/two-factor/get-totp-uri',
    '/two-factor/send-otp', '/two-factor/verify-backup-code', '/two-factor/verify-otp', '/two-factor/verify-totp',
    '/unlink-account', '/update-session', '/update-user', '/verify-email', '/verify-password',
  ];
  const paths = () => [...new Set(Object.values(app.login.library.api).map((e) => e.path).filter(Boolean))].sort();

  it('is what this list of routes says', async () => {
    expect(paths()).toEqual(LIBRARY);
  });

  it('is none of the paths of the library, signed in or not', async () => {
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    for (const path of paths()) {
      if (ROUTES.includes(path.slice(1))) continue;
      for (const method of ['GET', 'POST']) {
        const answer = await client.send(`/api/auth${path.replace(/:\w+/, 'x')}`, {}, { method });
        expect([method, path, answer.status]).toEqual([method, path, 404]);
      }
    }
  });

  it('changes nothing with a GET', async () => {
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    for (const name of ROUTES) expect((await client.api(name, null, { method: 'GET' })).status).toBe(404);
    expect(await client.who()).toBe('a@example.test');
  });

  it.each([
    ['sign-in', { email: 'a@example.test', password: PASSWORD, callbackURL: 'https://evil.example' }],
    ['sign-in', { email: 'a@example.test', password: PASSWORD, rememberMe: false }],
    ['sign-in', { email: ['a@example.test'], password: PASSWORD }],
    ['sign-in/code', { code: '123456', trustDevice: true }],
    ['sign-in/code', { code: '123456', trustDevice: 'true' }],
    ['sign-up', { email: 'b@example.test', password: PASSWORD, name: 'b', emailVerified: true }],
    ['sign-up', { email: 'b@example.test', password: PASSWORD, name: 'b', two_factor_enabled: 'false' }],
    ['request-reset', { email: 'a@example.test', redirectTo: 'https://evil.example' }],
    ['reset', { token: 't', password: PASSWORD, userId: 'x' }],
    ['confirm', { token: 't', autoSignIn: 'true' }],
  ])('refuses %s with a field it does not name', async (name, body) => {
    await addUser('a@example.test');
    const answer = await browser().api(name, body);
    expect([answer.status, answer.body.error]).toEqual([400, 'invalid_body']);
    expect(answer.setCookies).toEqual([]);
  });

  it('answers without tokens, sessions of others or secrets', async () => {
    const id = await addUser('a@example.test');
    await signIn('a@example.test');
    const { client, answer } = await signIn('a@example.test');
    const tokens = (await rows('select token from login.sessions where user_id = $1', [id])).map((r) => r.token);
    const session = await client.api('session');
    for (const { body, text } of [answer, session]) {
      expect(Object.keys(body).sort()).toEqual(['sessionId', 'user']);
      expect(Object.keys(body.user).sort()).toEqual(['email', 'id', 'user_metadata']);
      for (const token of tokens) expect(text).not.toContain(token);
    }
    await enable2fa(client);
    const again = await client.fn('enroll-mfa', { action: 'list' });
    expect(Object.keys(again.body.factors[0]).sort()).toEqual(['factor_type', 'id', 'status']);
    // Not a second time, and not with another enrollment
    expect((await client.fn('enroll-mfa', { action: 'enroll', password: PASSWORD })).status).toBe(409);
  });
});

describe('sessions', () => {
  beforeEach(() => addUser('a@example.test'));

  it('are a cookie no script can read, for 30 days of no use', async () => {
    const { answer } = await signIn('a@example.test');
    const [cookie] = answer.setCookies;
    expect(cookie).toMatch(/^better-auth\.session_token=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/);
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('have a Secure cookie where the app is opened with https', async () => {
    const appUrl = 'https://planner.test';
    const target = { ...await start({ appUrl }), browserOrigin: appUrl };
    const { client, answer } = await signIn('a@example.test', PASSWORD, target);
    expect(answer.setCookies[0]).toMatch(/^__Secure-better-auth\.session_token=.*; HttpOnly; Secure; SameSite=Lax/);
    const out = await client.api('sign-out');
    expect(out.setCookies[0]).toMatch(/^__Secure-better-auth\.session_token=; Max-Age=0; .*Secure/);
  });

  it('move their end when the app is opened, and only then', async () => {
    const { client } = await signIn('a@example.test');
    const end = "update login.sessions set expires_at = now() + interval '2 days' where user_id <> all($1)";
    await admin.query(end, [Object.values(USERS).map((u) => u.id)]);
    const expiry = async () => (await rows(`select expires_at > now() + interval '29 days' as moved from login.sessions s
      join login.users u on u.id = s.user_id where u.email = 'a@example.test'`))[0].moved;
    await client.send('/api/v1/projects', null, { method: 'GET' });
    expect(await expiry()).toBe(false);
    await client.api('session');
    expect(await expiry()).toBe(true);
  });

  it('all end with signing out', async () => {
    const [one, two] = [(await signIn('a@example.test')).client, (await signIn('a@example.test')).client];
    await one.api('sign-out');
    expect([await one.who(), await two.who()]).toEqual([null, null]);
  });

  it('replace a bcrypt hash at the first sign-in, and only after the right password', async () => {
    const hash = async () => (await rows(`select password from login.accounts a join login.users u on u.id = a.user_id
      where u.email = 'a@example.test'`))[0].password;
    const before = await hash();
    await signIn('a@example.test', 'wrong-password');
    expect(await hash()).toBe(before);
    await signIn('a@example.test');
    expect(await hash()).not.toMatch(/^\$2/);
    expect((await signIn('a@example.test')).answer.status).toBe(200);
  });

  it('are none for a banned account', async () => {
    await admin.query("update login.users set banned_until = now() + interval '1 day' where email = 'a@example.test'");
    const { answer, client } = await signIn('a@example.test');
    expect([answer.status, answer.body.error]).toEqual([401, 'invalid_credentials']);
    expect(await client.who()).toBeNull();
  });
});

describe('sign-up and confirmation', () => {
  const account = { email: 'New.Person@Example.test', password: PASSWORD, name: 'New' };

  it('needs the link of the mail, used with a button and only once', async () => {
    const client = browser();
    const answer = await client.api('sign-up', account);
    expect(answer.body).toEqual({ confirmationSent: true });
    expect(await client.who()).toBeNull();
    expect((await signIn(account.email)).answer.body.error).toBe('email_not_confirmed');

    const [mail] = await mailed();
    expect(mail.to).toBe('new.person@example.test');
    expect(mail.html).toContain('http://planner.test/#confirm=');
    const [, , token] = linkIn(mail);
    const done = await client.api('confirm', { token, password: PASSWORD });
    expect([done.status, done.body.user.email]).toEqual([200, 'new.person@example.test']);
    expect(await client.who()).toBe('new.person@example.test');
    expect((await client.api('confirm', { token, password: PASSWORD })).body.error).toBe('invalid_token');
    expect((await signIn(account.email)).answer.body.user.email).toBe('new.person@example.test');
    expect(await rows("select display_name from public.profiles where email = 'new.person@example.test'"))
      .toEqual([{ display_name: 'New' }]);
  });

  it('refuses a link after its time', async () => {
    await browser().api('sign-up', account);
    const [, , token] = linkIn((await mailed())[0]);
    await admin.query('update login.mail_tokens set expires_at = now()');
    expect((await browser().api('confirm', { token, password: PASSWORD })).body.error).toBe('invalid_token');
  });

  const signUpAsStranger = async () => {
    await browser().api('sign-up', { ...account, password: 'password-of-a-stranger' });
    return linkIn((await mailed())[0])[2];
  };

  it('is no account for whoever signed up with the address of somebody else', async () => {
    const token = await signUpAsStranger();
    const owner = browser();
    // The owner of the mailbox clicks, but does not know the password
    expect((await owner.api('confirm', { token })).body.error).toBe('invalid_body');
    const wrong = await owner.api('confirm', { token, password: 'a-guess-of-mine' });
    expect([wrong.status, wrong.body.error, wrong.setCookies]).toEqual([401, 'invalid_password', []]);
    expect((await signIn(account.email, 'password-of-a-stranger')).answer.body.error).toBe('email_not_confirmed');
    // The link is not used up
    expect(await rows("select 1 from login.mail_tokens where kind = 'confirm'")).not.toEqual([]);

    await owner.api('request-reset', { email: account.email });
    const reset = linkIn((await mailed()).findLast((mail) => mail.html.includes('#reset=')))[2];
    expect((await owner.api('reset', { token: reset, password: 'password-of-the-owner' })).status).toBe(200);
    expect((await signIn(account.email, 'password-of-a-stranger')).answer.status).toBe(401);
    expect((await signIn(account.email, 'password-of-the-owner')).answer.body.user).toBeDefined();
    expect((await owner.api('confirm', { token, password: 'password-of-a-stranger' })).body.error).toBe('invalid_token');
  });

  it('limits the guesses per account, also across links', async () => {
    const first = await signUpAsStranger();
    const guess = (token, password = 'a-guess-of-mine') => browser().api('confirm', { token, password },
      { headers: { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 250)}` } });
    for (let i = 0; i < 10; i += 1) expect((await guess(first)).status).toBe(401);
    // A further sign-up sends a further link, which gives no further attempts
    await browser().api('sign-up', account);
    const second = linkIn((await mailed()).at(-1))[2];
    expect(second).not.toBe(first);
    for (const token of [first, second]) {
      const answer = await guess(token, 'password-of-a-stranger');
      expect([answer.status, answer.body.error]).toEqual([429, 'rate_limited']);
    }
  });

  it('refuses an address the library cannot sign in with', async () => {
    for (const email of ['a@müller.de', 'x#y@example.test', 'a..b@example.test']) {
      const answer = await browser().api('sign-up', { ...account, email });
      expect([answer.status, answer.body.error], email).toEqual([400, 'invalid_email']);
    }
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    const change = await client.fn('change-email', { newEmail: 'x#y@example.test', password: PASSWORD });
    expect([change.status, change.body.error]).toEqual([400, 'Invalid email']);
    expect((await signIn('a@example.test')).answer.status).toBe(200);
  });

  it('does not tell whether an address has an account', async () => {
    const first = await browser().api('sign-up', account);
    const again = await browser().api('sign-up', { ...account, password: 'another-password' });
    const existing = await browser().api('sign-up', { ...account, email: USERS.owner.email });
    for (const answer of [again, existing]) expect([answer.status, answer.text]).toEqual([first.status, first.text]);
    // The first password stays
    expect((await signIn(account.email)).answer.body.error).toBe('email_not_confirmed');
  });

  it('signs in at once where no mails confirm', async () => {
    const target = await start({ login: { autoConfirm: true } });
    const client = browser(target);
    expect((await client.api('sign-up', account)).body.user.email).toBe('new.person@example.test');
    expect(await client.who()).toBe('new.person@example.test');
    expect(await rows("select email_verified from login.users where email = 'new.person@example.test'"))
      .toEqual([{ email_verified: true }]);
    expect((await browser(target).api('sign-up', account)).body.error).toBe('user_exists');
    expect(await mailed(target)).toEqual([]);
  });

  it('can be closed', async () => {
    const target = await start({ login: { disableSignUp: true } });
    const answer = await browser(target).api('sign-up', account);
    expect([answer.status, answer.body.error]).toEqual([403, 'signup_disabled']);
    expect(await rows("select 1 from login.users where email = 'new.person@example.test'")).toEqual([]);
  });
});

describe('password reset', () => {
  const ask = async (email, client = browser()) => {
    const answer = await client.api('request-reset', { email });
    await app.login.settled();
    return answer;
  };
  const newest = () => linkIn(app.mails.at(-1))[2];

  it('sets a new password once and ends every session', async () => {
    await addUser('a@example.test');
    const { client: open } = await signIn('a@example.test');
    await ask('a@example.test');
    const token = newest();
    const done = await browser().api('reset', { token, password: 'a-new-password' });
    expect([done.status, done.setCookies]).toEqual([200, []]);
    expect(await open.who()).toBeNull();
    expect((await browser().api('reset', { token, password: 'one-more-password' })).body.error).toBe('invalid_token');
    expect((await signIn('a@example.test')).answer.status).toBe(401);
    expect((await signIn('a@example.test', 'a-new-password')).answer.status).toBe(200);
  });

  it('answers the same for an unknown address and sends nothing', async () => {
    const known = await ask(USERS.owner.email);
    const unknown = await ask('nobody@example.test');
    expect([unknown.status, unknown.text]).toEqual([known.status, known.text]);
    expect(app.mails).toHaveLength(1);
  });

  it.each([
    ['a user without a password, as an invited one', { password: null, verified: false }],
    ['a user who has not confirmed', { verified: false }],
  ])('lets in %s', async (_name, options) => {
    await addUser('a@example.test', options);
    await ask('a@example.test');
    await browser().api('reset', { token: newest(), password: 'a-new-password' });
    expect((await signIn('a@example.test', 'a-new-password')).answer.status).toBe(200);
  });

  it('asks for the 2FA code and leaves 2FA on', async () => {
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    const { code } = await enable2fa(client);
    await ask('a@example.test');
    const token = newest();
    const reset = (extra) => browser().api('reset', { token, password: 'a-new-password', ...extra });
    expect((await reset()).body.error).toBe('code_required');
    expect((await reset({ code: code === '000000' ? '111111' : '000000' })).body.error).toBe('invalid_code');
    expect((await signIn('a@example.test')).answer.body).toEqual({ mfaRequired: true });
    expect((await reset({ code })).status).toBe(200);
    expect((await signIn('a@example.test', 'a-new-password')).answer.body).toEqual({ mfaRequired: true });
  });

  it('stops guesses of the code', async () => {
    await addUser('a@example.test');
    await enable2fa((await signIn('a@example.test')).client);
    await ask('a@example.test');
    const answers = [];
    for (let i = 0; i < 12; i += 1) {
      answers.push((await browser().api('reset', { token: newest(), password: 'a-new-password', code: '000000' })).status);
    }
    expect(answers.filter((s) => s === 429).length).toBeGreaterThan(0);
  });
});

describe('switching 2FA on', () => {
  it('needs the password', async () => {
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    const enroll = (extra) => client.fn('enroll-mfa', { action: 'enroll', ...extra });
    expect((await enroll()).status).toBe(400);
    const wrong = await enroll({ password: 'wrong-password' });
    expect([wrong.status, wrong.body.error]).toEqual([403, 'invalid_password']);
    expect(await rows('select 1 from login.two_factors')).toEqual([]);
    expect((await enroll({ password: PASSWORD })).status).toBe(200);
  });
});

describe('2FA', () => {
  let unused;
  beforeEach(async () => {
    await addUser('a@example.test');
    ({ code: unused } = await enable2fa((await signIn('a@example.test')).client));
  });

  const wrong = (code) => (code === '000000' ? '111111' : '000000');

  it('gives no session before the code', async () => {
    const { client, answer } = await signIn('a@example.test');
    expect(answer.body).toEqual({ mfaRequired: true });
    expect(await client.who()).toBeNull();
    expect((await client.send('/api/v1/projects', null, { method: 'GET' })).status).toBe(401);
    expect((await client.fn('change-password', { oldPassword: PASSWORD, verifyOnly: true })).status).toBe(401);
    const refused = await client.api('sign-in/code', { code: wrong(unused) });
    expect(refused.body.error).toBe('invalid_code');
    const done = await client.api('sign-in/code', { code: unused });
    expect(done.body.user.email).toBe('a@example.test');
    expect(await client.who()).toBe('a@example.test');
  });

  it('does not accept a code twice', async () => {
    const first = (await signIn('a@example.test')).client;
    expect((await first.api('sign-in/code', { code: unused })).status).toBe(200);
    const second = (await signIn('a@example.test')).client;
    expect((await second.api('sign-in/code', { code: unused })).body.error).toBe('code_used');
    expect(await second.who()).toBeNull();
  });

  it('gives one of two requests with the same code a session', async () => {
    const clients = [(await signIn('a@example.test')).client, (await signIn('a@example.test')).client];
    const answers = await Promise.all(clients.map((client) => client.api('sign-in/code', { code: unused })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 401]);
    expect((await Promise.all(clients.map((c) => c.who()))).filter(Boolean)).toHaveLength(1);
  });

  it('locks the account after wrong codes, and the lock ends by itself', async () => {
    const target = await start({ login: { lockAttempts: 3, lockSeconds: 2, limits: undefined } });
    for (let i = 0; i < 3; i += 1) {
      const { client } = await signIn('a@example.test', PASSWORD, target);
      await client.api('sign-in/code', { code: wrong(unused) });
    }
    const { client } = await signIn('a@example.test', PASSWORD, target);
    const locked = await client.api('sign-in/code', { code: unused });
    expect([locked.status, locked.body.error]).toEqual([429, 'locked']);
    await new Promise((resolve) => { setTimeout(resolve, 2100); });
    await admin.query('delete from login.limits');
    const again = await signIn('a@example.test', PASSWORD, target);
    expect((await again.client.api('sign-in/code', { code: unused })).status).toBe(200);
  });

  it.each([
    ['a new password', async () => {
      const client = (await signIn('a@example.test')).client;
      await client.api('sign-in/code', { code: unused });
      await client.fn('change-password', { oldPassword: PASSWORD, newPassword: 'a-new-password' });
    }],
    ['a reset', async () => {
      await browser().api('request-reset', { email: 'a@example.test' });
      const token = linkIn((await mailed()).at(-1))[2];
      expect((await browser().api('reset', { token, password: 'a-new-password', code: unused })).status).toBe(200);
    }],
  ])('drops a sign-in that waits for its code after %s', async (_name, change) => {
    const waiting = (await signIn('a@example.test')).client;
    await change();
    await admin.query('delete from login.used_codes');
    const late = await waiting.api('sign-in/code', { code: unused });
    expect([late.status, late.body.error]).toEqual([401, 'challenge_expired']);
    expect(await waiting.who()).toBeNull();
  });

  it('answers a broken cookie of the first step like an old one', async () => {
    const client = browser();
    client.cookies.set('better-auth.two_factor', '%E0%A4%A');
    const answer = await client.api('sign-in/code', { code: '123456' });
    expect([answer.status, answer.body.error]).toEqual([401, 'challenge_expired']);
  });

  it('cannot be locked by someone without the password', async () => {
    const stranger = browser();
    stranger.cookies.set('better-auth.two_factor', encodeURIComponent('2fa-guessed.c2lnbmF0dXJl'));
    for (let i = 0; i < 30; i += 1) {
      await admin.query('delete from login.limits');
      await stranger.api('sign-in', { email: 'a@example.test', password: 'wrong-password' });
      expect((await stranger.api('sign-in/code', { code: '000000' })).status).toBe(401);
    }
    expect(await rows(`select failed_verification_count, locked_until from login.two_factors t
      join login.users u on u.id = t.user_id where u.email = 'a@example.test'`))
      .toEqual([{ failed_verification_count: 0, locked_until: null }]);
    const { client } = await signIn('a@example.test');
    expect((await client.api('sign-in/code', { code: unused })).status).toBe(200);
  });

  it('stays on with a confirmation link', async () => {
    await admin.query("update login.users set email_verified = false where email = 'a@example.test'");
    await signIn('a@example.test');
    const [, , token] = linkIn((await mailed()).at(-1));
    await admin.query('delete from login.sessions');
    const client = browser();
    const done = await client.api('confirm', { token, password: PASSWORD });
    expect([done.status, done.body, done.setCookies]).toEqual([200, { confirmed: true }, []]);
    expect(await rows('select 1 from login.sessions')).toEqual([]);
    expect((await signIn('a@example.test')).answer.body).toEqual({ mfaRequired: true });
  });

  it('is switched off only with the password', async () => {
    const { client } = await signIn('a@example.test');
    await client.api('sign-in/code', { code: unused });
    const [{ id }] = (await client.fn('enroll-mfa', { action: 'list' })).body.factors;
    const off = (extra) => client.fn('enroll-mfa', { action: 'unenroll', factorId: id, ...extra });
    expect((await off()).status).toBe(400);
    expect((await off({ password: 'wrong-password' })).status).toBe(403);
    expect((await off({ password: PASSWORD })).status).toBe(200);
    expect((await signIn('a@example.test')).answer.body.user).toBeDefined();
  });

  it('is not changed for another account', async () => {
    const [{ id }] = await rows('select id from login.two_factors');
    await addUser('b@example.test');
    const { client } = await signIn('b@example.test');
    expect((await client.fn('enroll-mfa', { action: 'unenroll', factorId: id, password: PASSWORD })).status).toBe(404);
    expect(await rows('select 1 from login.two_factors')).toHaveLength(1);
  });
});

describe('changes to an account', () => {
  const devices = async () => {
    await addUser('a@example.test');
    return [(await signIn('a@example.test')).client, (await signIn('a@example.test')).client];
  };

  it.each([
    ['switching 2FA on', (client) => enable2fa(client)],
    ['a new password', (client) => client.fn('change-password', { oldPassword: PASSWORD, newPassword: 'a-new-password' })],
    ['a new address, once confirmed,', async (client, target) => {
      await client.fn('change-email', { newEmail: 'b@example.test', password: PASSWORD });
      const [, , token] = linkIn((await mailed(target)).at(-1));
      expect((await client.api('confirm-change', { token, password: PASSWORD })).status).toBe(200);
    }],
  ])('%s ends every other session and its live updates', async (_name, change) => {
    const target = await start({ live: {} });
    const [own, other] = await devices();
    await other.api('session');
    const socket = new WebSocket(`ws://127.0.0.1:${target.port}/api/v1/live`, {
      headers: { origin: target.origin, cookie: [...other.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    const opened = new Promise((resolve) => { socket.onopen = resolve; });
    const closed = new Promise((resolve) => { socket.onclose = (event) => resolve(event.code); });
    const project = await other.send('/api/v1/projects', { title: 'Mine' });
    await opened;
    const ready = new Promise((resolve) => { socket.onmessage = resolve; });
    socket.send(JSON.stringify({ type: 'auth', projectId: project.body.id }));
    await ready;
    // The change is made on the server of the socket
    const client = browser(target);
    own.cookies.forEach((v, k) => client.cookies.set(k, v));
    await change(client, target);
    expect(await closed).toBe(4001);
    expect(await other.who()).toBeNull();
    expect(await client.who()).not.toBeNull();
  });

  it('asks for the password before each of them, with a limit of its own', async () => {
    const [own] = await devices();
    const attempts = [
      ['change-password', { oldPassword: 'wrong-password', newPassword: 'a-new-password' }],
      ['change-email', { newEmail: 'b@example.test', password: 'wrong-password' }],
      ['delete-account', { password: 'wrong-password' }],
    ];
    for (const [name, body] of attempts) expect((await own.fn(name, body)).body.error).toBe('invalid_password');
    for (let i = 0; i < 7; i += 1) await own.fn('delete-account', { password: 'wrong-password' });
    const limited = await own.fn('delete-account', { password: PASSWORD });
    expect([limited.status, limited.body.error]).toEqual([429, 'rate_limited']);
  });

  it('takes no address of another account', async () => {
    const [own] = await devices();
    const answer = await own.fn('change-email', { newEmail: USERS.owner.email.toUpperCase(), password: PASSWORD });
    expect([answer.status, answer.body.error]).toEqual([422, 'A user with this email address has already been registered']);
  });

  it('removes the account with everything', async () => {
    const [own, other] = await devices();
    await own.send('/api/v1/projects', { title: 'Mine' });
    expect((await own.fn('delete-account', { password: PASSWORD })).status).toBe(200);
    expect(await other.who()).toBeNull();
    for (const sql of ["select 1 from login.users where email = 'a@example.test'",
      "select 1 from public.profiles where email = 'a@example.test'", "select 1 from public.projects where title = 'Mine'"]) {
      expect(await rows(sql)).toEqual([]);
    }
  });
});

describe('invitations', () => {
  let target;
  let own;
  let project;

  beforeEach(async () => {
    invites.mails.length = 0;
    invites.during = null;
    target = await start({ smtp: { host: 'mail.test', from: 'planner@planner.test' } });
    await addUser('a@example.test');
    own = (await signIn('a@example.test', PASSWORD, target)).client;
    project = (await own.send('/api/v1/projects', { title: 'Mine' })).body.id;
  });

  const invite = (email) => own.fn('invite-user', { email, projectId: project });
  const accounts = (id) => rows(`select 'login' as kind from login.users where id = $1
    union all select 'auth' from auth.users where id = $1 order by 1`, [id]);

  // As the conversion left an account that GoTrue made for an invitation
  const addGhost = async (email) => {
    const id = await addUser(email, { verified: false, password: null });
    // The trigger of auth.users makes the profile again
    await admin.query('delete from public.profiles where id = $1', [id]);
    await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
    return id;
  };

  afterEach(() => admin.query('delete from auth.users'));

  it('keep an unconfirmed account with a password', async () => {
    const id = await addUser('b@example.test', { verified: false });
    const answer = await invite('b@example.test');
    expect([answer.status, answer.body]).toEqual([200, { success: true, emailSent: true }]);
    expect(invites.mails.map((mail) => mail.to)).toEqual(['b@example.test']);
    expect(await accounts(id)).toEqual([{ kind: 'login' }]);
    expect(await rows('select 1 from login.accounts where user_id = $1', [id])).toHaveLength(1);
  });

  it('remove an account without a password, here and in the tables of GoTrue', async () => {
    const id = await addGhost('b@example.test');
    expect((await invite('b@example.test')).body).toEqual({ success: true, emailSent: true });
    expect(await accounts(id)).toEqual([]);
    expect(await rows('select 1 from public.profiles where id = $1', [id])).toEqual([]);
  });

  it.each([
    ['has set a password', (id) => admin.query(
      `insert into login.accounts (user_id, account_id, provider_id, password) values ($1, $2, 'credential', 'hash')`,
      [id, id])],
    ['is confirmed', (id) => admin.query('update login.users set email_verified = true where id = $1', [id])],
    ['has signed in', (id) => admin.query(
      `insert into login.sessions (user_id, token, expires_at) values ($1, 'late', now() + interval '1 hour')`, [id])],
  ])('keep an account that %s while the mail went out', async (_name, change) => {
    const id = await addGhost('b@example.test');
    invites.during = () => change(id);
    expect((await invite('b@example.test')).status).toBe(200);
    expect(await accounts(id)).toEqual([{ kind: 'auth' }, { kind: 'login' }]);
  });

  it('stop at the limit of a mailbox, and delete nothing then', async () => {
    for (let i = 0; i < 3; i += 1) expect((await invite('b@example.test')).status).toBe(200);
    const id = await addGhost('b@example.test');
    const limited = await invite('B@Example.test');
    expect([limited.status, limited.body]).toEqual([429, { error: 'rate_limited' }]);
    expect(invites.mails).toHaveLength(3);
    expect(await accounts(id)).toHaveLength(2);
    expect((await invite('c@example.test')).status).toBe(200);
  });

  it('stop at the limit of the inviting account', async () => {
    for (let i = 0; i < 30; i += 1) expect((await invite(`guest${i}@example.test`)).status).toBe(200);
    expect((await invite('one-more@example.test')).status).toBe(429);
    expect(invites.mails).toHaveLength(30);
  });
});

describe('a new address', () => {
  const OLD = 'a@example.test';
  const NEW = 'b@example.test';
  // seed() invites this address into P1, nobody has it
  const INVITED = 'new@example.test';
  let id;
  let own;

  beforeEach(async () => {
    id = await addUser(OLD);
    await admin.query('insert into public.profiles (id, email) values ($1, $2) on conflict (id) do nothing', [id, OLD]);
    own = (await signIn(OLD)).client;
  });

  const ask = (newEmail = NEW, client = own, password = PASSWORD) => client.fn('change-email', { newEmail, password });
  const newest = async (target = app) => linkIn((await mailed(target)).at(-1))[2];
  const confirm = (token, { client = browser(), password = PASSWORD } = {}) =>
    client.api('confirm-change', { token, password });
  const account = async () => (await rows(
    `select u.email, u.email_verified as verified, p.email as profile from login.users u
     join public.profiles p on p.id = u.id where u.id = $1`, [id]))[0];
  const unchanged = { email: OLD, verified: true, profile: OLD };
  const changed = (email = NEW) => ({ email, verified: true, profile: email });
  const pending = () => rows(`select email from login.mail_tokens where user_id = $1 and kind = 'change'`, [id]);
  const resolve = (client, email) => client.send('/api/v1/invitations/resolve', { user_id: id, email });
  const memberships = () => rows('select project_id from public.project_members where user_id = $1', [id]);

  it('gives no claim to its invitations before it is confirmed', async () => {
    const answer = await ask(INVITED);
    expect(answer.body).toEqual({ success: true, confirmationSent: true });
    expect(await account()).toEqual(unchanged);
    await resolve(own, INVITED);
    expect(await memberships()).toEqual([]);
    expect(await rows('select 1 from public.pending_invites where email = $1', [INVITED])).toHaveLength(1);
    // Also an invitation made now waits for whoever has the address
    const owner = (await signIn(OLD)).client;
    await admin.query('update public.projects set owner_id = $1 where title = $2', [id, 'Other']);
    const [{ id: other }] = await rows(`select id from public.projects where title = 'Other'`);
    await admin.query('delete from public.project_members where project_id = $1', [other]);
    await owner.send(`/api/v1/projects/${other}/invitations`, { email: INVITED });
    expect(await rows('select 1 from public.pending_invites where email = $1', [INVITED])).toHaveLength(2);
    // The link alone, or with a password that is not the account's, does nothing
    const token = await newest();
    expect((await browser().api('confirm-change', { token })).status).toBe(400);
    expect((await confirm(token, { password: 'a-guess-of-mine' })).body.error).toBe('invalid_password');
    expect(await account()).toEqual(unchanged);
  });

  it('is mailed to it, while the old one stays in use', async () => {
    await ask('B@Example.test');
    const [mail] = await mailed();
    expect([mail.to, mail.subject]).toEqual([NEW, 'Neue E-Mail-Adresse bestätigen']);
    expect(mail.html).toContain('http://planner.test/#change=');
    expect(mail.html).not.toContain('{{');
    expect((await signIn(OLD)).answer.status).toBe(200);
    expect((await signIn(NEW)).answer.status).toBe(401);
    expect(await own.who()).toBe(OLD);
    await browser().api('request-reset', { email: OLD });
    expect((await mailed()).at(-1).to).toBe(OLD);
  });

  it('counts once confirmed, and keeps only the session of the browser that did it', async () => {
    const other = (await signIn(OLD)).client;
    await ask(INVITED);
    const token = await newest();
    const answer = await confirm(token, { client: own });
    expect([answer.status, answer.body, answer.setCookies]).toEqual([200, { changed: true }, []]);
    expect(await account()).toEqual(changed(INVITED));
    expect([await own.who(), await other.who()]).toEqual([INVITED, null]);
    expect((await signIn(OLD)).answer.status).toBe(401);
    expect((await signIn(INVITED)).answer.status).toBe(200);
    // Now the invitation is the account's
    await resolve(own, INVITED);
    expect(await memberships()).toHaveLength(1);
    expect((await confirm(token)).body.error).toBe('invalid_token');
  });

  it('can be confirmed without being signed in, which signs nobody in', async () => {
    await ask();
    const elsewhere = browser();
    const answer = await confirm(await newest(), { client: elsewhere });
    expect([answer.status, answer.setCookies]).toEqual([200, []]);
    expect(await account()).toEqual(changed());
    expect([await elsewhere.who(), await own.who()]).toEqual([null, null]);
  });

  it('leaves the session of another account alone', async () => {
    await ask();
    await addUser('c@example.test');
    const stranger = (await signIn('c@example.test')).client;
    await confirm(await newest(), { client: stranger });
    expect([await stranger.who(), await own.who()]).toEqual(['c@example.test', null]);
  });

  it('gives an account with 2FA no session, and leaves 2FA on', async () => {
    const { secret } = await enable2fa(own);
    await ask();
    const elsewhere = browser();
    const answer = await confirm(await newest(), { client: elsewhere });
    expect([answer.status, answer.setCookies]).toEqual([200, []]);
    expect(await elsewhere.who()).toBeNull();
    const { client, answer: first } = await signIn(NEW);
    expect(first.body).toEqual({ mfaRequired: true });
    await admin.query('delete from login.used_codes');
    expect((await client.api('sign-in/code', { code: codeAt(secret) })).status).toBe(200);
  });

  it('keeps the link after a wrong password, with a limit per account', async () => {
    await ask();
    const token = await newest();
    for (let i = 0; i < 9; i += 1) {
      expect((await confirm(token, { password: 'a-guess' })).status).toBe(401);
    }
    expect((await confirm(token)).status).toBe(200);
    // The tenth guess was the right one, further links give no further attempts
    await ask('d@example.test', (await signIn(NEW)).client);
    expect((await confirm(await newest())).body.error).toBe('rate_limited');
    expect(await account()).toEqual(changed());
  });

  it('is not changed by a link after its time, a replaced one or one of another kind', async () => {
    await ask('first@example.test');
    const first = await newest();
    await ask();
    const second = await newest();
    expect(await pending()).toEqual([{ email: NEW }]);
    expect((await confirm(first)).body.error).toBe('invalid_token');
    await browser().api('request-reset', { email: OLD });
    const reset = await newest();
    expect((await confirm(reset)).body.error).toBe('invalid_token');
    expect((await browser().api('confirm', { token: second, password: PASSWORD })).body.error).toBe('invalid_token');
    expect((await browser().api('reset', { token: second, password: 'a-new-password' })).body.error).toBe('invalid_token');
    const [{ hours }] = await rows(`select extract(epoch from expires_at - now()) / 3600 as hours
      from login.mail_tokens where kind = 'change'`);
    expect(Math.round(Number(hours))).toBe(24);
    await admin.query(`update login.mail_tokens set expires_at = now() where kind = 'change'`);
    expect((await confirm(second)).body.error).toBe('invalid_token');
    expect(await account()).toEqual(unchanged);
  });

  it('says so if another account has it by now, and changes nothing', async () => {
    await ask();
    const token = await newest();
    await addUser(NEW);
    const answer = await confirm(token, { client: own });
    expect([answer.status, answer.body.error]).toEqual([422, 'address_taken']);
    expect(await account()).toEqual(unchanged);
    expect(await pending()).toEqual([{ email: NEW }]);
    expect(await own.who()).toBe(OLD);
  });

  it.each([
    ['a new password', () => own.fn('change-password', { oldPassword: PASSWORD, newPassword: PASSWORD })],
    ['a password reset', async () => {
      await browser().api('request-reset', { email: OLD });
      await browser().api('reset', { token: await newest(), password: PASSWORD });
    }],
    ['an address set by the administrator', () => runAdmin({
      connectionString: connectionString('postgres'), appUrl: 'http://planner.test', secret: SECRET,
      command: 'change-address', email: OLD, newEmail: 'admin-set@example.test',
    })],
  ])('is forgotten with %s', async (_name, change) => {
    await ask();
    const token = await newest();
    await change();
    expect(await pending()).toEqual([]);
    expect((await confirm(token)).body.error).toBe('invalid_token');
  });

  it('takes few mails per account, and a refused request keeps the link before', async () => {
    for (let i = 0; i < 5; i += 1) expect((await ask(`n${i}@example.test`)).status).toBe(200);
    const token = await newest();
    const refused = await ask('n5@example.test');
    expect([refused.status, refused.body.error]).toEqual([429, 'rate_limited']);
    expect(await mailed()).toHaveLength(5);
    expect((await confirm(token)).status).toBe(200);
    expect(await account()).toEqual(changed('n4@example.test'));
  });

  it('takes few mails per mailbox, whoever asks', async () => {
    const answers = [];
    for (let i = 0; i < 5; i += 1) {
      await addUser(`s${i}@example.test`);
      answers.push((await ask(NEW, (await signIn(`s${i}@example.test`)).client)).status);
    }
    expect(answers).toEqual([200, 200, 200, 429, 429]);
    expect(await mailed()).toHaveLength(3);
    expect(await rows(`select 1 from login.mail_tokens where kind = 'change'`)).toHaveLength(3);
  });

  it('is set at once where no mails confirm addresses', async () => {
    const target = await start({ login: { autoConfirm: true } });
    const client = (await signIn(OLD, PASSWORD, target)).client;
    const answer = await ask(NEW, client);
    expect([answer.status, answer.body]).toEqual([200, { success: true }]);
    expect(await account()).toEqual(changed());
    expect([await client.who(), await own.who()]).toEqual([NEW, null]);
    expect((await ask(USERS.owner.email, client)).status).toBe(422);
    expect(await mailed(target)).toEqual([]);
  });

  it('is refused where no mail can go out, and nothing is stored', async () => {
    const target = await start({ login: { smtp: {} } });
    const client = (await signIn(OLD, PASSWORD, target)).client;
    const answer = await ask(NEW, client);
    expect([answer.status, answer.body.error]).toEqual([503, 'mail_unavailable']);
    expect(await account()).toEqual(unchanged);
    expect(await pending()).toEqual([]);
  });
});

describe('the Origin', () => {
  it.each(['/api/auth/sign-in', '/api/auth/sign-out', '/functions/v1/change-password', '/avatars/v1/',
    '/api/v1/projects'])('of another site is refused at %s', async (path) => {
    await addUser('a@example.test');
    const { client } = await signIn('a@example.test');
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' },
      { origin: '', 'sec-fetch-site': 'cross-site' }]) {
      const answer = await client.send(path, { email: 'a@example.test', password: PASSWORD }, { headers });
      expect([answer.status, answer.setCookies]).toEqual([403, []]);
    }
    expect(await client.who()).toBe('a@example.test');
  });

  it('is needed to be the app, also for a form of another site', async () => {
    const answer = await browser().api('sign-in', null, {
      raw: 'email=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(answer.body.error).toBe('invalid_body');
  });
});

describe('limits', () => {
  it('slow down sign-ins of an address, not of the account', async () => {
    await addUser('a@example.test');
    const guess = (address, password = 'wrong-password') => browser().api('sign-in', { email: 'a@example.test', password },
      { headers: { 'x-forwarded-for': address } });
    const answers = [];
    for (let i = 0; i < 12; i += 1) answers.push((await guess('203.0.113.9')).status);
    expect(answers).toEqual([...Array(10).fill(401), 429, 429]);
    // The test client is on the host, as a proxy there is
    expect((await guess('198.51.100.7', PASSWORD)).status).toBe(200);
    // For one window only
    await admin.query("update login.limits set reset_at = now() where count > 10");
    expect((await guess('203.0.113.9', PASSWORD)).status).toBe(200);
  });

  it('count 25 attempts at once one by one', async () => {
    const answers = await Promise.all(Array.from({ length: 25 }, () => browser().api('sign-in',
      { email: 'a@example.test', password: 'wrong-password' })));
    expect(answers.filter((a) => a.status === 429)).toHaveLength(15);
  });

  it('keep a mailbox from being flooded, whoever asks', async () => {
    for (let i = 0; i < 8; i += 1) {
      const answer = await browser().api('request-reset', { email: USERS.owner.email },
        { headers: { 'x-forwarded-for': `198.51.100.${i}` } });
      expect(answer.status).toBe(200);
    }
    expect(await mailed()).toHaveLength(3);
  });

  it('have a budget for each kind of mail, and earlier links keep working', async () => {
    await addUser('a@example.test', { verified: false });
    const ask = async (kind, i) => {
      const headers = { 'x-forwarded-for': `198.51.100.${i}` };
      if (kind === 'reset') await browser().api('request-reset', { email: 'a@example.test' }, { headers });
      else await browser().api('sign-up', { email: 'a@example.test', password: PASSWORD, name: 'A' }, { headers });
    };
    for (let i = 0; i < 6; i += 1) await ask('confirm', i);
    await ask('reset', 7);
    const count = async (kind) => (await mailed()).filter((mail) => mail.html.includes(`#${kind}=`)).length;
    expect([await count('confirm'), await count('reset')]).toEqual([3, 1]);
    const first = linkIn((await mailed())[0])[2];
    for (let i = 8; i < 14; i += 1) await ask('reset', i);
    expect([await count('confirm'), await count('reset')]).toEqual([3, 3]);
    expect((await browser().api('confirm', { token: first, password: PASSWORD })).status).toBe(200);
  });

  it('keep an address from sending mails to many', async () => {
    const answers = [];
    for (let i = 0; i < 22; i += 1) {
      answers.push((await browser().api('request-reset', { email: `x${i}@example.test` })).status);
    }
    expect(answers.slice(19)).toEqual([200, 429, 429]);
  });
});

describe('taking over the accounts of GoTrue', () => {
  const uuid = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const SECRETS = { first: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', last: 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU' };
  let lines;

  const convert = async () => {
    lines = [];
    return convertAccounts({ connectionString: connectionString('postgres'), secret: SECRET, log: (line) => lines.push(line) });
  };
  const addOld = async (n, email, extra = {}) => {
    const row = {
      id: uuid(n), email, encrypted_password: await bcrypt.hash(PASSWORD, 10), email_confirmed_at: new Date(), ...extra,
    };
    const keys = Object.keys(row);
    // As GoTrue and its trigger left them
    await admin.query(`insert into auth.users (${keys}) values (${keys.map((_, i) => `$${i + 1}`)})`, Object.values(row));
    return row.id;
  };
  const addFactor = (user, secret, used, status = 'verified') => admin.query(
    `insert into auth.mfa_factors (user_id, factor_type, status, secret, last_challenged_at) values ($1, 'totp', $2, $3, $4)`,
    [user, status, secret, used]);

  // The database of a release with GoTrue: the profiles refer to its accounts
  beforeEach(async () => {
    await admin.query('delete from login.users');
    await admin.query('delete from auth.users');
    await admin.query('drop trigger on_login_user_created on login.users');
    await admin.query('alter table public.profiles drop constraint profiles_id_fkey');
    await admin.query('alter table public.profiles add constraint profiles_id_fkey foreign key (id) references auth.users on delete cascade');
    await admin.query('delete from public._migrations where name = $1', [CONVERSION]);
  });
  afterEach(async () => {
    await admin.query('delete from public._migrations where name = $1', [CONVERSION]);
    await admin.query('delete from login.users where not exists (select 1 from auth.users a where a.id = login.users.id)');
    await convert();
    await admin.query('delete from login.users');
    await admin.query('delete from auth.users');
  });

  it('keeps ids, passwords and 2FA, and gives nobody more than before', async () => {
    await addOld(1, 'plain@example.test', { raw_user_meta_data: { display_name: 'Plain' } });
    await addOld(2, 'two@example.test');
    await addFactor(uuid(2), SECRETS.first, '2026-01-01');
    await addFactor(uuid(2), SECRETS.last, '2026-05-01');
    await addFactor(uuid(1), SECRETS.first, null, 'unverified');
    await addOld(3, 'invited@example.test', { encrypted_password: '', email_confirmed_at: null });
    await addOld(4, 'unconfirmed@example.test', { email_confirmed_at: null });
    await addOld(5, 'banned@example.test', { banned_until: '2126-01-01' });
    await addOld(6, 'hashed-by-gotrue', { deleted_at: new Date(), encrypted_password: null });
    await addOld(7, 'Upper@Example.test', { last_sign_in_at: '2026-01-01' });
    await addOld(8, 'upper@example.TEST', { last_sign_in_at: '2026-06-01' });
    await addOld(9, null);

    expect(await convert()).toEqual({ users: 9, hashes: 7, factors: 1, failed: [] });
    expect(lines.join('\n')).not.toContain('@');
    expect(lines.join('\n')).toContain(uuid(7));
    expect(await rows('select count(*)::int as n from public.profiles')).toEqual([{ n: 9 }]);

    const plain = await signIn('plain@example.test');
    expect(plain.answer.body.user).toEqual({ id: uuid(1), email: 'plain@example.test', user_metadata: { display_name: 'Plain' } });
    await admin.query('delete from login.limits');
    const two = (await signIn('two@example.test')).client;
    expect((await two.api('sign-in/code', { code: codeAt(SECRETS.first) })).body.error).toBe('invalid_code');
    expect((await two.api('sign-in/code', { code: codeAt(SECRETS.last) })).status).toBe(200);
    for (const email of ['invited@example.test', 'banned@example.test']) {
      expect((await signIn(email)).answer.status, email).toBe(401);
    }
    expect((await signIn('unconfirmed@example.test')).answer.body.error).toBe('email_not_confirmed');
    expect((await signIn('upper@example.test')).answer.body.user.id).toBe(uuid(8));
    expect(await rows("select count(*)::int as n from login.users where email like '%@invalid'")).toEqual([{ n: 3 }]);

    // Once only, and a new account gets its profile as before
    expect(await convert()).toBeNull();
    await admin.query("insert into login.users (email, name) values ('later@example.test', 'Later')");
    expect(await rows("select display_name from public.profiles where email = 'later@example.test'"))
      .toEqual([{ display_name: 'Later' }]);
  });

  it('keeps 2FA on where a secret cannot be taken over, and takes over the rest', async () => {
    await addOld(1, 'broken@example.test');
    await addOld(2, 'fine@example.test');
    await addFactor(uuid(1), '{"alg":"aes-gcm"}', null);
    await addFactor(uuid(2), SECRETS.last, null);

    expect(await convert()).toMatchObject({ factors: 2, failed: [uuid(1)] });
    expect(lines.join('\n')).toContain(uuid(1));
    const broken = (await signIn('broken@example.test')).client;
    expect(await broken.who()).toBeNull();
    expect((await broken.api('sign-in/code', { code: '123456' })).status).toBe(401);
    const fine = (await signIn('fine@example.test')).client;
    expect((await fine.api('sign-in/code', { code: codeAt(SECRETS.last) })).status).toBe(200);
  });

  it('does not drop 2FA of another kind', async () => {
    await addOld(1, 'phone@example.test');
    await addOld(2, 'both@example.test');
    const other = (user, type, status = 'verified') => admin.query(
      'insert into auth.mfa_factors (user_id, factor_type, status) values ($1, $2, $3)', [user, type, status]);
    await other(uuid(1), 'phone');
    await other(uuid(2), 'webauthn');
    await addFactor(uuid(2), SECRETS.last, null);

    expect(await convert()).toMatchObject({ factors: 2, failed: [uuid(1)] });
    expect(lines.join('\n')).toMatch(new RegExp(`2FA of user ${uuid(1)} \\(phone\\) cannot be taken over`));
    expect(lines.join('\n')).toMatch(new RegExp(`user ${uuid(2)} also had .*webauthn`));
    const phone = await signIn('phone@example.test');
    expect(phone.answer.body).toEqual({ mfaRequired: true });
    expect((await phone.client.api('sign-in/code', { code: '123456' })).status).toBe(401);
    expect(await phone.client.who()).toBeNull();
    const both = (await signIn('both@example.test')).client;
    expect((await both.api('sign-in/code', { code: codeAt(SECRETS.last) })).status).toBe(200);
  });

  it('names the accounts whose address the login refuses, and changes nothing of them', async () => {
    const refused = ['hash#tag@example.test', 'a/b@example.test', 'why!@example.test'];
    for (const [i, email] of refused.entries()) await addOld(i + 1, email);
    await addOld(4, "o'neil+x@example.test");
    await addOld(5, null);

    lines = [];
    await convertAccounts({
      connectionString: connectionString('postgres'), secret: SECRET, acceptsEmail: app.login.acceptsEmail,
      log: (line) => lines.push(line),
    });

    const named = lines.filter((line) => line.includes('the login refuses'));
    expect(named.map((line) => /user ([\w-]+)/.exec(line)[1])).toEqual([uuid(1), uuid(2), uuid(3)]);
    expect(named[0]).toContain(`admin.js change-address ${uuid(1)} <new address>`);
    expect(lines.join('\n')).not.toContain('@');
    expect(await rows('select email from login.users where id = any($1) order by id', [[uuid(1), uuid(2), uuid(3)]]))
      .toEqual(refused.map((email) => ({ email })));
    expect((await signIn(refused[0])).answer.status).toBe(401);
  });

  it('lets an administrator change such an address, after which password and 2FA work', async () => {
    await addOld(1, 'hash#tag@example.test');
    await addOld(2, 'a/b@example.test');
    await addFactor(uuid(2), SECRETS.last, null);
    await convert();
    const run = (email, newEmail) => runAdmin({
      connectionString: connectionString('postgres'), appUrl: 'http://planner.test', secret: SECRET,
      command: 'change-address', email, newEmail,
    });
    const addresses = () => rows(`select u.email, p.email as profile from login.users u
      join public.profiles p on p.id = u.id where u.id = any($1) order by u.id`, [[uuid(1), uuid(2)]]);
    const before = await addresses();

    await expect(run(uuid(1), 'still#bad@example.test')).rejects.toThrow('not one the login accepts');
    await expect(run(uuid(1), 'not an address')).rejects.toThrow('not one the login accepts');
    await expect(run(uuid(1), undefined)).rejects.toThrow('not one the login accepts');
    await expect(run(uuid(1), 'A/B@example.test')).rejects.toThrow('not one the login accepts');
    await expect(run(uuid(9), 'new@example.test')).rejects.toThrow('No account has this id');
    expect(await addresses()).toEqual(before);

    // By id, as the log names it, and by the old address
    expect(await run(uuid(1), 'First@Example.test')).toContain(uuid(1));
    await expect(run('a/b@example.test', 'first@example.test')).rejects.toThrow('already has the new address');
    await run('A/B@example.test', 'second@example.test');
    expect(await addresses()).toEqual(['first', 'second']
      .map((name) => ({ email: `${name}@example.test`, profile: `${name}@example.test` })));

    const first = await signIn('first@example.test');
    expect(first.answer.body.user.id).toBe(uuid(1));
    const second = (await signIn('second@example.test')).client;
    expect((await second.api('sign-in/code', { code: codeAt(SECRETS.last) })).status).toBe(200);
    // A further change signs the account out
    await run(uuid(1), 'third@example.test');
    expect(await first.client.who()).toBeNull();
  });

  it('changes nothing if it fails, and two at once do it once', async () => {
    await addOld(1, 'plain@example.test');
    await admin.query('alter table login.accounts add constraint refuse check (false)');
    await expect(convert()).rejects.toThrow();
    expect(await rows('select 1 from login.users')).toEqual([]);
    expect(await rows('select 1 from public._migrations where name = $1', [CONVERSION])).toEqual([]);
    await admin.query('alter table login.accounts drop constraint refuse');

    const results = await Promise.all([convert(), convert()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await rows('select 1 from login.users')).toHaveLength(1);
  });

  it('goes back to GoTrue with its script and takes its accounts over again', async () => {
    await addOld(1, 'plain@example.test');
    await convert();
    await admin.query("insert into login.users (email, name) values ('since@example.test', 'Since')");

    const script = readFileSync(new URL('../../scripts/back-to-gotrue.sql', import.meta.url), 'utf8');
    await admin.query(script.replace(/^\\.*$/gm, ''));
    const references = async () => (await rows(
      "select confrelid::regclass::text as t from pg_constraint where conname = 'profiles_id_fkey'"))[0].t;
    expect(await references()).toBe('auth.users');
    expect(await rows("select public.check_email_exists('plain@example.test') as found")).toEqual([{ found: true }]);
    // The old release can create accounts again, and the profile of a newer one stays
    await addOld(2, 'again@example.test');
    expect(await rows('select 1 from public.profiles where id = $1', [uuid(2)])).toHaveLength(1);
    expect(await rows("select 1 from public.profiles where email = 'since@example.test'")).toHaveLength(1);
    // A password changed there
    await admin.query('update auth.users set encrypted_password = $1 where id = $2', [await bcrypt.hash('changed-there', 10), uuid(1)]);

    expect(await convert()).toMatchObject({ users: 2, hashes: 2 });
    expect(await references()).toBe('login.users');
    expect((await signIn('plain@example.test', 'changed-there')).answer.status).toBe(200);
    // Put back for the other tests: the profile of the account that only this release knew
    await admin.query("delete from public.profiles where email = 'since@example.test'");
  });

  it('lets an administrator reset a password and remove 2FA without mails', async () => {
    await addOld(1, 'locked@example.test');
    await addFactor(uuid(1), SECRETS.last, null);
    await convert();
    const run = (command, email = 'Locked@example.test') => runAdmin({
      connectionString: connectionString('postgres'), appUrl: 'http://planner.test/', command, email,
    });

    const link = await run('reset-link');
    expect(link).toMatch(/^http:\/\/planner\.test\/#reset=[\w-]{43}$/);
    await run('remove-2fa');
    expect((await browser().api('reset', { token: link.split('=')[1], password: 'a-new-password' })).status).toBe(200);
    expect((await signIn('locked@example.test', 'a-new-password')).answer.body.user.id).toBe(uuid(1));
    await expect(run('reset-link', 'nobody@example.test')).rejects.toThrow('No account');
    await expect(run('drop')).rejects.toThrow('reset-link|remove-2fa');
  });
});

describe('2FA secrets', () => {
  it('are stored encrypted', async () => {
    const sealed = await sealSecret(SECRET, 'JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(await openSecret(SECRET, sealed)).toBe('JBSWY3DPEHPK3PXP');
    await expect(openSecret('x'.repeat(40), sealed)).rejects.toThrow();
  });
});
