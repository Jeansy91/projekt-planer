// The login below /api/auth. This is the whole list: anything else, and any
// field not named here, is refused.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { logError } from '../log.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
import { LoginError } from './errors.js';
import { requestInfo, requireOwnOrigin } from './request.js';

const HEADERS = { ...SECURITY_HEADERS, 'content-security-policy': SANDBOX_CSP, 'cache-control': 'no-store' };
const MAX_BODY_BYTES = 4 * 1024;
const FIELD = { email: 254, password: 1024, name: 100, code: 6, token: 128 };

// Exactly these fields, all text; those ending with ? may be missing
const readFields = async (c, names) => {
  // A form of another site cannot send this type without asking first
  if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) {
    throw new LoginError(400, 'invalid_body');
  }
  let body;
  try {
    body = await c.req.json();
  } catch {
    throw new LoginError(400, 'invalid_body');
  }
  const wanted = names.map((name) => name.replace('?', ''));
  const valid = body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).every((key) => wanted.includes(key))
    && names.every((name) => {
      const key = name.replace('?', '');
      const value = body[key];
      if (value === undefined) return name.endsWith('?');
      return typeof value === 'string' && value.length > 0 && value.length <= FIELD[key];
    });
  if (!valid) throw new LoginError(400, 'invalid_body');
  return body;
};

export const ROUTES = [
  'session', 'sign-in', 'sign-in/code', 'sign-up', 'sign-out', 'request-reset', 'reset', 'confirm',
  'confirm-change',
];

export const createAuthRoutes = ({ login, origins, clientAddress }) => {
  const app = new Hono().basePath('/api/auth');

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(HEADERS)) c.res.headers.set(name, value);
  });
  app.use('*', requireOwnOrigin(origins));
  app.use('*', bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw new LoginError(413, 'request_too_large');
    },
  }));

  const limit = async (name, key) => {
    if (!await login.limits.take(name, key)) throw new LoginError(429, 'rate_limited');
  };
  const answer = (c, { cookies = [], ...body }) => {
    for (const cookie of cookies) c.header('set-cookie', cookie, { append: true });
    return c.json(body);
  };
  const post = (path, handle) => app.post(`/${path}`, async (c) => handle(c, requestInfo(c, clientAddress)));

  // A POST, because it moves the end of the session
  post('session', async (c, request) => {
    const session = await login.sessionOf(request.cookie, { refresh: true });
    return answer(c, session
      ? { user: session.user, sessionId: session.sessionId, cookies: session.cookies }
      : { user: null });
  });

  post('sign-in', async (c, request) => {
    await limit('signIn', request.address);
    return answer(c, await login.signIn(await readFields(c, ['email', 'password']), request));
  });

  post('sign-in/code', async (c, request) => {
    await limit('code', request.address);
    return answer(c, await login.signInCode(await readFields(c, ['code']), request));
  });

  post('sign-up', async (c, request) => {
    await limit('signUp', request.address);
    const fields = await readFields(c, ['email', 'password', 'name']);
    await limit('mailAddress', request.address);
    return answer(c, await login.signUp(fields, request));
  });

  // Every device of the user, as before
  post('sign-out', async (c, request) => {
    const session = await login.sessionOf(request.cookie);
    if (session) await login.revoke(session.user.id);
    const { authCookies } = await login.library.$context;
    for (const { name, attributes } of [authCookies.sessionToken, authCookies.sessionData]) {
      const secure = attributes.secure ? '; Secure' : '';
      c.header('set-cookie', `${name}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`, { append: true });
    }
    return c.json({ ok: true });
  });

  post('request-reset', async (c, request) => {
    await limit('mailAddress', request.address);
    const { email } = await readFields(c, ['email']);
    await login.requestReset(email);
    return c.json({ ok: true });
  });

  post('reset', async (c, request) => {
    await limit('token', request.address);
    await login.reset(await readFields(c, ['token', 'password', 'code?']));
    return c.json({ ok: true });
  });

  post('confirm', async (c, request) => {
    await limit('token', request.address);
    return answer(c, await login.confirm(await readFields(c, ['token', 'password']), request));
  });

  post('confirm-change', async (c, request) => {
    await limit('token', request.address);
    return c.json(await login.confirmChange(await readFields(c, ['token', 'password']), request));
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((error, c) => {
    if (error instanceof LoginError) {
      return c.json({ error: error.code, message: error.message }, error.status);
    }
    // The message stays in the log: a database error can reveal details
    logError(`[login] ${c.req.path}:`, error);
    return c.json({ error: 'internal' }, 500);
  });

  return app;
};
