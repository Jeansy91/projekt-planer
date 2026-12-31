import { Hono } from 'hono';
import { routePath } from 'hono/route';
import { logError } from '../log.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
import { createHolds, LIMITS, readBody, unlimited } from './bodies.js';
import { ApiError, describeError } from './errors.js';
import { projectRoutes } from './projects.js';
import { checkObject } from './sql.js';
import { createTokenVerifier } from './token.js';
import { userRoutes } from './users.js';

const HEADERS = {
  ...SECURITY_HEADERS,
  'content-security-policy': SANDBOX_CSP,
  'cache-control': 'no-store',
  'access-control-allow-origin': '*',
};

const ANONYMOUS = { role: 'anon' };
// How old the answer of /status may be
const STATUS_AGE_MS = 2000;

const answer = (c, body) => (body === undefined
  ? c.body(null, 204)
  : c.body(body, 200, { 'content-type': 'application/json; charset=utf-8' }));

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'invalid_body', 'Invalid JSON');
  }
};

/** The data API the app calls below /api/v1/. */
export const createDataApi = ({ database, jwtSecret, limits = LIMITS }) => {
  const app = new Hono().basePath('/api/v1');
  const verify = createTokenVerifier(jwtSecret);
  const holds = createHolds(limits);
  const log = (c) => (error) => logError(`[api] ${c.req.method} ${routePath(c)} ${error.code ?? ''}:`, error);

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(HEADERS)) c.res.headers.set(name, value);
  });

  const claimsOf = (c) => {
    const header = c.req.header('authorization') ?? '';
    if (!header.startsWith('Bearer ')) throw new ApiError(401, 'unauthorized', 'Not signed in');
    try {
      return verify(header.slice('Bearer '.length));
    } catch (error) {
      throw new ApiError(401, 'unauthorized', error.message);
    }
  };
  // Before the body is read: nobody without a session makes the server buffer one
  const signedIn = async (c, next) => {
    c.set('claims', claimsOf(c));
    await next();
  };

  // `prepare` checks the request and returns the work of the transaction.
  // `large` is for the upload, everything else shares the budget of writes.
  const add = (method, path, prepare, { readOnly, large = false }) => {
    // The body of a GET or DELETE is never read
    const hasBody = method !== 'get' && method !== 'delete';
    const receive = (c, userId) => readBody(c, {
      maxValues: limits.values,
      ...(large
        ? { maxBytes: limits.largeBytes, readMs: limits.largeReadMs, take: holds.large(userId) }
        : { maxBytes: limits.writeBytes, readMs: limits.writeReadMs, take: holds.write(userId) }),
    });

    app.on(method.toUpperCase(), path, signedIn, async (c) => {
      const claims = c.get('claims');
      const received = hasBody ? await receive(c, claims.sub) : null;
      try {
        const body = received ? parse(received.text) : undefined;
        const work = prepare({ body, userId: claims.sub, email: claims.email, params: c.req.param(), search: c.req.query() });
        const result = await database.run({ claims, readOnly }, (query) => work({ query, logError: log(c) }));
        return answer(c, result);
      } finally {
        received?.release();
      }
    });
  };
  const route = {
    read: (path, prepare) => add('get', path, prepare, { readOnly: true }),
    write: (method, path, prepare, options = {}) => add(method, path, prepare, { ...options, readOnly: false }),
  };

  // One check of the database for everyone who asks: what failed it, or null
  let checked = null;
  let checkedUntil = 0;
  const checkDatabase = (c) => {
    if (Date.now() < checkedUntil) return checked;
    checkedUntil = Infinity;
    checked = database.run({ claims: ANONYMOUS, readOnly: true, mayRefuse: false }, (query) => query('select 1'))
      .then(() => null, (error) => {
        log(c)(error);
        return error;
      })
      .finally(() => { checkedUntil = Date.now() + STATUS_AGE_MS; });
    return checked;
  };

  // For the availability check of the app, also before sign-in. A token that is
  // sent has to be valid, as for any other request.
  app.get('/status', async (c) => {
    if (c.req.header('authorization')) claimsOf(c);
    const failure = await checkDatabase(c);
    if (!failure) return c.json({ ok: true });
    const { status, body } = describeError(failure);
    return c.json(body, status);
  });
  // Asked by the sign-in form, so there is no session yet
  app.post('/email-exists', async (c) => {
    const { text } = await readBody(c, {
      maxBytes: limits.anonymousBytes, maxValues: limits.values, readMs: limits.anonymousReadMs, take: unlimited,
    });
    const { email } = checkObject(parse(text), ['email']);
    const rows = await database.run({ claims: ANONYMOUS, readOnly: true },
      (query) => query('select public.check_email_exists($1) as result', [email]));
    return c.json(rows[0].result);
  });

  projectRoutes(route);
  userRoutes(route);

  app.notFound((c) => c.json({ code: 'not_found', message: 'Not found' }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) {
      // The rest of a body that was too slow is not waited for
      if (error.status === 408) c.header('connection', 'close');
      return c.json({ code: error.code, message: error.message }, error.status);
    }
    const { status, own, body } = describeError(error);
    // Refusals are answers, not failures. A line for each would let any user fill the log.
    if (!own && status >= 500) log(c)(error);
    return c.json(body, status);
  });

  return app;
};
