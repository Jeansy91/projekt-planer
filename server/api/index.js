import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { logError } from '../log.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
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

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_ANONYMOUS_BODY_BYTES = 10 * 1024;
const ANONYMOUS = { role: 'anon' };

const limit = (maxSize) => bodyLimit({
  maxSize,
  onError: (c) => c.json({ code: 'too_large', message: 'Request too large' }, 413),
});

const answer = (c, body) => (body === undefined
  ? c.body(null, 204)
  : c.body(body, 200, { 'content-type': 'application/json; charset=utf-8' }));

const readBody = async (c) => {
  try {
    return JSON.parse(await c.req.text());
  } catch {
    throw new ApiError(400, 'invalid_body', 'Invalid JSON');
  }
};

/** The data API the app calls below /api/v1/. */
export const createDataApi = ({ database, jwtSecret }) => {
  const app = new Hono().basePath('/api/v1');
  const verify = createTokenVerifier(jwtSecret);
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

  // `prepare` checks the request and returns the work of the transaction
  const add = (method, path, prepare, { readOnly, maxBody = MAX_BODY_BYTES }) => {
    const hasBody = method !== 'get' && method !== 'delete';
    const handler = async (c) => {
      const claims = c.get('claims');
      const body = hasBody ? await readBody(c) : undefined;
      const work = prepare({ body, userId: claims.sub, params: c.req.param(), search: c.req.query() });
      const result = await database.run({ claims, readOnly }, (query) => work({ query, logError: log(c) }));
      return answer(c, result);
    };
    // The body of a GET or DELETE is never read
    app.on(method.toUpperCase(), path, signedIn, ...(hasBody ? [limit(maxBody)] : []), handler);
  };
  const route = {
    read: (path, prepare) => add('get', path, prepare, { readOnly: true }),
    write: (method, path, prepare, options = {}) => add(method, path, prepare, { ...options, readOnly: false }),
  };

  // For the availability check of the app, also before sign-in. A token that is
  // sent has to be valid, as for any other request.
  app.get('/status', async (c) => {
    if (c.req.header('authorization')) claimsOf(c);
    await database.run({ claims: ANONYMOUS, readOnly: true }, (query) => query('select 1'));
    return c.json({ ok: true });
  });
  // Asked by the sign-in form, so there is no session yet
  app.post('/email-exists', limit(MAX_ANONYMOUS_BODY_BYTES), async (c) => {
    const { email } = checkObject(await readBody(c), ['email']);
    const rows = await database.run({ claims: ANONYMOUS, readOnly: true },
      (query) => query('select public.check_email_exists($1) as result', [email]));
    return c.json(rows[0].result);
  });

  projectRoutes(route);
  userRoutes(route);

  app.notFound((c) => c.json({ code: 'not_found', message: 'Not found' }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ code: error.code, message: error.message }, error.status);
    const { status, own, body } = describeError(error);
    // Refusals of our own SQL functions are answers, not failures
    if (!own) log(c)(error);
    return c.json(body, status);
  });

  return app;
};
