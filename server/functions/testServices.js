// Helpers for the tests of the functions, not part of the image
import { vi } from 'vitest';
import { createAuth } from '../gotrue.js';
import { createStorage } from '../storage.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
import { createFunctions } from './index.js';

export const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwt = (aal) => `${b64({ alg: 'none' })}.${b64({ aal })}.sig`;

export const ME = '11111111-1111-4111-8111-111111111111';
export const VICTIM = '22222222-2222-4222-8222-222222222222';
export const FACTOR = '33333333-3333-4333-8333-333333333333';
export const PROJECT = '44444444-4444-4444-8444-444444444444';

export const AUTH_URL = 'http://auth:9999';
export const STORAGE_URL = 'http://storage:5000';

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const factorsPath = `/admin/users/${ME}/factors`;

/**
 * Replaces fetch with Auth and storage. `routes` maps "METHOD /path" to a
 * function returning the response; what reaches the services is recorded.
 */
export const stubServices = (routes) => {
  const calls = [];
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const call = {
      url: url.href, method, path: url.pathname + url.search,
      headers: init.headers ?? {}, body: init.body && JSON.parse(init.body),
    };
    calls.push(call);
    const route = routes[`${method} ${url.pathname}`];
    if (!route) throw new Error(`unexpected request: ${method} ${url.href}`);
    return route(call);
  });
  return calls;
};

export const createApp = ({ db, smtp = {}, appUrl } = {}) => createFunctions({
  auth: createAuth({ url: new URL(AUTH_URL), serviceRoleKey: 'svc' }),
  storage: createStorage({ url: new URL(STORAGE_URL), serviceRoleKey: 'svc' }),
  db,
  smtp,
  appUrl,
});

export const post = (app, name, { method = 'POST', auth = `Bearer ${jwt('aal1')}`, body, headers = {} } = {}) =>
  app.request(`/functions/v1/${name}`, {
    method,
    headers: { ...headers, ...(auth === null ? {} : { Authorization: auth }) },
    body,
  });

const HEADERS = {
  ...SECURITY_HEADERS,
  'content-security-policy': SANDBOX_CSP,
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-origin': '*',
};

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
export const preflight = { status: 200, headers: { ...HEADERS, 'content-type': 'text/plain;charset=UTF-8' }, body: 'ok' };
