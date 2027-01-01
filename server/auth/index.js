// The login: accounts, sessions, passwords and 2FA, all in the schema `login`.
// routes.js serves it below /api/auth, the account functions, the data API, the
// pictures and the live updates read the session from it.
import pg from 'pg';
import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { CHANGE_ADDRESS_SQL, CHANGE_BY_LINK_SQL } from './address.js';
import { LoginError } from './errors.js';
import { createLibrary } from './library.js';
import { createLimits } from './limits.js';
import { createMails, hashToken } from './mails.js';
import { checkPassword, hashPassword, isOutdated } from './passwords.js';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './settings.js';
import { checkCode, isSecret, newSecret, openSecret, sealSecret, uriOf } from './totp.js';
import { isValidEmail } from '../functions/validate.js';

// The address belongs to another account
const UNIQUE_VIOLATION = '23505';

const clientUser = (user) => ({ id: user.id, email: user.email, user_metadata: { display_name: user.name } });

// What the row level security policies read, as the token of GoTrue carried it
const claimsOf = (user, sessionId) => ({
  sub: user.id,
  role: 'authenticated',
  aud: 'authenticated',
  email: user.email,
  session_id: sessionId,
  user_metadata: { display_name: user.name },
});

export const checkNewPassword = (password) => {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new LoginError(400, 'weak_password',
      `The password needs ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters`);
  }
};

const cookieOf = (header, name) => (header ?? '').split(';').map((part) => part.trim())
  .find((part) => part.startsWith(`${name}=`));

export const createLogin = ({
  db, connectionString, secret, appUrl, smtp = {}, disableSignUp = false, autoConfirm = false, limits: limitValues,
  send = sendMail, lockAttempts, lockSeconds,
}) => {
  const pool = new pg.Pool({
    connectionString, max: 10, connectionTimeoutMillis: 10_000, query_timeout: 30_000, options: '-c search_path=login',
  });
  pool.on('error', (error) => logError('[login] database connection lost:', error));

  const limits = createLimits(db, limitValues);
  const mails = createMails({ db, smtp, appUrl, limits, send });
  const library = createLibrary({
    pool, secret, appUrl, disableSignUp, autoConfirm, lockAttempts, lockSeconds,
    sendConfirmation: async (user) => mails.send('confirm', user),
  });

  const listeners = new Set();
  /** Ends the sessions of a user, apart from `except`. */
  const revoke = async (userId, except = null) => {
    await db.query('delete from login.sessions where user_id = $1 and ($2::uuid is null or id <> $2)', [userId, except]);
    // Also a sign-in that waits for its 2FA code: it knew the old password
    await db.query('delete from login.verifications where value = $1', [userId]);
    listeners.forEach((listener) => listener(userId));
  };

  const headersOf = ({ cookie, address = 'unknown', userAgent = '' }) => new Headers({
    ...(cookie && { cookie }), 'x-client-address': address, 'user-agent': userAgent.slice(0, 300),
  });

  // Calls one endpoint of the library. Returns its body and the cookies to set
  const call = async (endpoint, options) => {
    const response = await library.api[endpoint]({ ...options, asResponse: true });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, cookies: response.headers.getSetCookie() };
  };

  /** The session of the request, or null. Only `refresh` moves its end. */
  const sessionOf = async (cookie, { refresh = false } = {}) => {
    const { authCookies } = await library.$context;
    if (!cookieOf(cookie, authCookies.sessionToken.name)) return null;
    const answer = await call('getSession', { headers: headersOf({ cookie }), query: { disableRefresh: !refresh } });
    if (answer.status >= 500) throw new Error('Reading the session failed');
    if (!answer.body?.user) return null;
    const { user, session } = answer.body;
    return {
      user: clientUser(user),
      sessionId: session.id,
      expiresAt: new Date(session.expiresAt),
      claims: claimsOf(user, session.id),
      cookies: answer.cookies,
    };
  };

  const startedSession = async (answer) => {
    const [row] = await db.query('select id from login.sessions where token = $1', [answer.body.token]);
    return { user: clientUser(answer.body.user), sessionId: row?.id ?? null, cookies: answer.cookies };
  };

  // Replaces a hash taken over from GoTrue, now that the password is known
  const rehash = async (email, password) => {
    const [account] = await db.query(
      `select a.id, a.password from login.accounts a join login.users u on u.id = a.user_id
       where u.email = $1 and a.provider_id = 'credential'`, [email.toLowerCase()]);
    if (!account?.password || !isOutdated(account.password)) return;
    await db.query('update login.accounts set password = $3, updated_at = now() where id = $1 and password = $2',
      [account.id, account.password, await hashPassword(password)]);
  };

  const signIn = async ({ email, password }, request) => {
    if (password.length > MAX_PASSWORD_LENGTH) throw new LoginError(401, 'invalid_credentials');
    const answer = await call('signInEmail', { body: { email, password }, headers: headersOf({ ...request, cookie: '' }) });
    if (answer.status >= 500) throw new Error(`Sign-in failed: ${answer.body?.code}`);
    if (answer.body?.code === 'EMAIL_NOT_VERIFIED') throw new LoginError(403, 'email_not_confirmed');
    if (answer.status !== 200) throw new LoginError(401, 'invalid_credentials');
    await rehash(email, password).catch((error) => logError('[login] replacing a password hash failed:', error));
    if (answer.body.twoFactorRedirect) return { mfaRequired: true, cookies: answer.cookies };
    return startedSession(answer);
  };

  // False if the code has been accepted before. It stays valid for about 90 s
  const spendCode = async (userId, code) => (await db.query(
    `insert into login.used_codes as c (user_id, code) values ($1, $2)
     on conflict (user_id, code) do update set used_at = now() where c.used_at < now() - interval '5 minutes'
     returning code`, [userId, code])).length > 0;

  const isUsed = async (userId, code) => (await db.query(
    `select 1 from login.used_codes where user_id = $1 and code = $2 and used_at >= now() - interval '5 minutes'`,
    [userId, code])).length > 0;

  /**
   * The second step of a sign-in. Only the cookie of the first step counts: who
   * does not know the password gets none, and can neither guess codes nor lock
   * the account.
   */
  const signInCode = async ({ code }, request) => {
    const context = await library.$context;
    const challenge = cookieOf(request.cookie, context.createAuthCookie('two_factor').name);
    const expired = () => new LoginError(401, 'challenge_expired');
    if (!challenge) throw expired();
    let value;
    try {
      value = decodeURIComponent(challenge.slice(challenge.indexOf('=') + 1));
    } catch {
      throw expired();
    }
    const identifier = value.slice(0, value.lastIndexOf('.'));
    const userId = (await context.internalAdapter.findVerificationValue(identifier))?.value;
    if (!userId) throw expired();
    if (await isUsed(userId, code)) throw new LoginError(401, 'code_used');

    const answer = await call('verifyTOTP', { body: { code }, headers: headersOf({ ...request, cookie: challenge }) });
    if (answer.status !== 200) {
      const refusal = answer.body?.code;
      if (refusal === 'ACCOUNT_TEMPORARILY_LOCKED') throw new LoginError(429, 'locked');
      if (refusal === 'INVALID_CODE') throw new LoginError(401, 'invalid_code');
      if (answer.status >= 500) throw new Error(`Checking a 2FA code failed: ${refusal}`);
      throw expired();
    }
    // The same code in two requests at once: the second one ends its session
    if (!await spendCode(userId, code)) {
      await db.query('delete from login.sessions where token = $1', [answer.body.token]);
      throw new LoginError(401, 'code_used');
    }
    return startedSession(answer);
  };

  const signUp = async ({ email, password, name }, request) => {
    if (disableSignUp) throw new LoginError(403, 'signup_disabled');
    if (!isValidEmail(email)) throw new LoginError(400, 'invalid_email');
    checkNewPassword(password);
    // Without confirmation mails the answer cannot hide that an address is taken
    if (autoConfirm && (await db.query('select 1 from login.users where email = $1', [email.toLowerCase()])).length) {
      throw new LoginError(422, 'user_exists');
    }
    const headers = headersOf({ ...request, cookie: '' });
    const answer = await call('signUpEmail', { body: { email, password, name }, headers });
    // The library is stricter about addresses than isValidEmail
    if (answer.status === 400) throw new LoginError(400, 'invalid_email');
    if (answer.status !== 200) throw new Error(`Sign-up failed: ${answer.body?.code}`);
    if (!autoConfirm) return { confirmationSent: true, cookies: [] };
    return signIn({ email, password }, request);
  };

  const requestReset = async (email) => {
    const [user] = await db.query(
      `select id, email from login.users
       where email = $1 and banned_until is distinct from 'infinity' and email not like '%@invalid'`,
      [email.toLowerCase()]);
    if (user) mails.send('reset', user);
  };

  const findLink = async (kind, token) => (await db.query(
    'select user_id from login.mail_tokens where token_hash = $1 and kind = $2 and expires_at > now()',
    [hashToken(token), kind]))[0];

  const factorOf = async (userId) => (await db.query(
    'select id, secret, verified from login.two_factors where user_id = $1', [userId]))[0];

  /** Sets a new password with the link of a reset mail. 2FA stays on and is asked for. */
  const reset = async ({ token, password, code }) => {
    const invalid = () => new LoginError(400, 'invalid_token');
    const link = await findLink('reset', token);
    if (!link) throw invalid();
    checkNewPassword(password);
    const userId = link.user_id;
    const [user] = await db.query('select two_factor_enabled from login.users where id = $1', [userId]);
    if (user.two_factor_enabled) {
      if (!code) throw new LoginError(401, 'code_required');
      if (!await limits.take('resetCode', userId)) throw new LoginError(429, 'locked');
      const factor = await factorOf(userId);
      if (!factor || !await checkCode(await openSecret(secret, factor.secret), code)
        || !await spendCode(userId, code)) {
        throw new LoginError(401, 'invalid_code');
      }
    }
    // One statement: the link is used up together with the change, and every
    // session ends with it
    const [done] = await db.query(
      `with link as (
         delete from login.mail_tokens where token_hash = $1 and kind = 'reset' and expires_at > now() returning user_id
       ), confirmed as (
         update login.users set email_verified = true, updated_at = now() where id in (select user_id from link)
       ), changed as (
         update login.accounts set password = $2, updated_at = now()
         where user_id in (select user_id from link) and provider_id = 'credential' returning user_id
       ), added as (
         insert into login.accounts (user_id, account_id, provider_id, password)
         select user_id, user_id::text, 'credential', $2 from link where user_id not in (select user_id from changed)
       )
       select user_id from link`, [hashToken(token), await hashPassword(password)]);
    if (!done) throw invalid();
    await db.query('delete from login.mail_tokens where user_id = $1', [userId]);
    await revoke(userId);
  };

  /** The account of a link that also asks for its password. Nothing is used up. */
  const accountOfLink = async (kind, token, password) => {
    const link = await findLink(kind, token);
    if (!link) throw new LoginError(400, 'invalid_token');
    // Per account, so that further links give no further attempts
    if (!await limits.take('confirmPassword', link.user_id)) throw new LoginError(429, 'rate_limited');
    if (!await passwordMatches(link.user_id, password)) throw new LoginError(401, 'invalid_password');
    return link.user_id;
  };

  /**
   * Confirms the address of a new account. The link proves the mailbox, the
   * password that the account is one's own: anyone can sign up with the address
   * of somebody else. Signs in, unless the account has 2FA.
   */
  const confirm = async ({ token, password }, request) => {
    await accountOfLink('confirm', token, password);
    const [user] = await db.query(
      `with link as (
         delete from login.mail_tokens where token_hash = $1 and kind = 'confirm' and expires_at > now() returning user_id
       )
       update login.users set email_verified = true, updated_at = now() where id in (select user_id from link)
       returning id, email, two_factor_enabled`, [hashToken(token)]);
    if (!user) throw new LoginError(400, 'invalid_token');
    await db.query(`delete from login.mail_tokens where user_id = $1 and kind = 'confirm'`, [user.id]);
    const confirmed = { confirmed: true, cookies: [] };
    // The normal sign-in asks for the code
    if (user.two_factor_enabled) return confirmed;
    try {
      return await signIn({ email: user.email, password }, request);
    } catch (error) {
      // The address is confirmed all the same, for example of a banned account
      if (!(error instanceof LoginError)) logError('[login] signing in after the confirmation failed:', error);
      return confirmed;
    }
  };

  /**
   * The address a signed-in user wants. It counts once the link sent there is
   * confirmed; only where no mails confirm addresses (autoConfirm) at once.
   * Returns 'changed', 'sent', 'taken', 'no_mail' or 'limited'.
   */
  const changeEmail = async (userId, sessionId, newEmail) => {
    const email = newEmail.toLowerCase();
    if (autoConfirm) {
      try {
        await db.query(CHANGE_ADDRESS_SQL, [email, userId]);
      } catch (error) {
        if (error.code === UNIQUE_VIOLATION) return 'taken';
        throw error;
      }
      await revoke(userId, sessionId);
      return 'changed';
    }
    if (!mails.configured()) return 'no_mail';
    if ((await db.query('select 1 from login.users where email = $1 and id <> $2', [email, userId])).length) {
      return 'taken';
    }
    if (!await limits.take('changeMail', userId) || !await mails.sendChange(userId, email)) return 'limited';
    return 'sent';
  };

  /**
   * Makes the address of the link that of the account. As in `confirm`, the
   * password is asked: whoever owns the mailbox must not hand the address to
   * somebody else's account with one click. Starts no session; that of the
   * browser stays if it is of this account, every other one ends.
   */
  const confirmChange = async ({ token, password }, request) => {
    const userId = await accountOfLink('change', token, password);
    const session = await sessionOf(request.cookie);
    let done;
    try {
      [done] = await db.query(CHANGE_BY_LINK_SQL, [hashToken(token)]);
    } catch (error) {
      if (error.code === UNIQUE_VIOLATION) {
        throw new LoginError(422, 'address_taken', 'Another account has this address by now');
      }
      throw error;
    }
    if (!done) throw new LoginError(400, 'invalid_token');
    await revoke(userId, session?.user.id === userId ? session.sessionId : null);
    return { changed: true };
  };

  /** Whether the library can sign in with this address. It is stricter than isValidEmail. */
  const acceptsEmail = async (email) => {
    const answer = await call('signInEmail', { body: { email, password: 'no-password' }, headers: headersOf({}) });
    return answer.body?.code !== 'INVALID_EMAIL';
  };

  // ─── For the account functions ──────────────────────────────────────

  const passwordMatches = async (userId, password) => {
    const [account] = await db.query(
      `select password from login.accounts where user_id = $1 and provider_id = 'credential'`, [userId]);
    return Boolean(account?.password) && password.length <= MAX_PASSWORD_LENGTH
      && checkPassword({ hash: account.password, password });
  };

  const setPassword = async (userId, password, keepSession) => {
    checkNewPassword(password);
    await db.query(
      `update login.accounts set password = $2, updated_at = now() where user_id = $1 and provider_id = 'credential'`,
      [userId, await hashPassword(password)]);
    await db.query('delete from login.mail_tokens where user_id = $1', [userId]);
    await revoke(userId, keepSession);
  };

  const factors = {
    list: async (userId) => (await db.query(
      'select id from login.two_factors where user_id = $1 and verified', [userId]))
      .map(({ id }) => ({ id, factor_type: 'totp', status: 'verified' })),
    /** A new secret, not yet in use. Null if 2FA is on already. */
    enroll: async (userId, email) => {
      const key = newSecret();
      const [row] = await db.query(
        `insert into login.two_factors as f (user_id, secret, backup_codes, verified) values ($1, $2, $3, false)
         on conflict (user_id) do update set secret = excluded.secret, failed_verification_count = 0, locked_until = null
           where not f.verified
         returning id`, [userId, await sealSecret(secret, key), await sealSecret(secret, '')]);
      return row ? { factorId: row.id, secret: key, uri: uriOf(key, email) } : null;
    },
    /** Switches 2FA on with a first code; every other session ends. */
    activate: async (userId, sessionId, factorId, code) => {
      const factor = await factorOf(userId);
      if (factor?.id !== factorId || factor.verified) return 'not_found';
      const key = await openSecret(secret, factor.secret);
      if (!isSecret(key) || !await checkCode(key, code) || !await spendCode(userId, code)) return 'invalid_code';
      await db.query(
        `with factor as (update login.two_factors set verified = true where id = $1 returning user_id)
         update login.users set two_factor_enabled = true, updated_at = now() where id in (select user_id from factor)`,
        [factorId]);
      await revoke(userId, sessionId);
      return 'ok';
    },
    remove: async (userId, factorId) => (await db.query(
      `with factor as (delete from login.two_factors where id = $1 and user_id = $2 returning user_id)
       update login.users set two_factor_enabled = false, updated_at = now()
       where id in (select user_id from factor) returning id`, [factorId, userId])).length > 0,
  };

  const prune = async () => {
    await limits.prune();
    await db.query('delete from login.mail_tokens where expires_at <= now()');
    await db.query(`delete from login.used_codes where used_at < now() - interval '5 minutes'`);
    await db.query('delete from login.sessions where expires_at <= now()');
    await db.query('delete from login.verifications where expires_at <= now()');
  };

  return {
    appUrl,
    limits,
    sessionOf,
    signIn,
    signInCode,
    signUp,
    requestReset,
    reset,
    confirm,
    changeEmail,
    confirmChange,
    acceptsEmail,
    revoke,
    onRevoke: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Those of `ids` that are still sessions. */
    alive: async (ids) => new Set((await db.query(
      'select id from login.sessions where id = any($1::uuid[]) and expires_at > now()', [ids])).map(({ id }) => id)),
    passwordMatches,
    setPassword,
    factors,
    prune,
    settled: mails.settled,
    library,
    end: () => pool.end(),
  };
};
