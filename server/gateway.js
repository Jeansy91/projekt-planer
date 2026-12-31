import { timingSafeEqual } from 'node:crypto';
import { ALLOW_ORIGIN, preflightHeaders, withCors } from './cors.js';
import { forwardedHeaders, proxyRequest, proxyUpgrade, rejectUpgrade } from './proxy.js';
import { send, sendJson } from './responses.js';
import { findRoute, isAmbiguousPath, isGatewayPath, REALTIME_PATH } from './routes.js';

// Uploaded files and API answers share the origin of the app: a document
// opened from there must not run script or submit forms
const SANDBOX_CSP = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

// The edge runtime gives up on an idle request after 150 s
const TIMEOUTS_MS = { default: 60_000, functions: 160_000 };

const splitUrl = (url) => {
  const start = url.indexOf('?');
  return start < 0 ? [url, ''] : [url.slice(0, start), url.slice(start)];
};

// Neither the path nor the headers are logged: both can carry tokens
const logFailure = (upstream, status, code) => console.error(`[server] ${upstream} upstream failed: ${status} ${code}`);

export const createGateway = ({ upstreams, anonKey, serviceRoleKey, timeoutsMs = TIMEOUTS_MS }) => {
  const keys = [anonKey, serviceRoleKey].map((key) => Buffer.from(key));
  const isApiKey = (value) => {
    const given = Buffer.from(value ?? '');
    // The length of a key is no secret, and timingSafeEqual needs equal lengths
    return keys.some((key) => key.length === given.length && timingSafeEqual(key, given));
  };

  // Returns false if the request is not for an upstream
  const handleRequest = (req, res) => {
    const [path, query] = splitUrl(req.url);
    if (!isGatewayPath(path)) return false;

    if (isAmbiguousPath(path)) {
      sendJson(res, 400, 'Bad Request');
      return true;
    }
    const route = findRoute(path);
    const corsHeaders = route?.cors ? ALLOW_ORIGIN : {};
    const fail = (status, message) => sendJson(res, status, message, corsHeaders);

    if (route?.cors && req.method === 'OPTIONS') send(res, 204, preflightHeaders(req));
    else if (!route) fail(404, 'Not Found');
    else if (route.status) fail(route.status, 'Forbidden');
    else if (route.needsKey && !isApiKey(req.headers.apikey)) fail(401, 'Invalid API key');
    else {
      const headers = forwardedHeaders(req);
      if (route.needsKey) headers.authorization ??= `Bearer ${req.headers.apikey}`;
      if (route.upstream === 'functions') delete headers['sb-api-key'];
      proxyRequest(req, res, {
        upstream: upstreams[route.upstream],
        path: route.path + query,
        headers,
        timeoutMs: timeoutsMs[route.upstream] ?? timeoutsMs.default,
        responseHeaders: (upstreamHeaders) => ({
          ...(route.cors ? withCors(upstreamHeaders) : upstreamHeaders),
          ...(route.sandbox && { 'content-security-policy': SANDBOX_CSP }),
          'x-content-type-options': 'nosniff',
        }),
        onError: (status, code) => {
          logFailure(route.upstream, status, code);
          fail(status, status === 504 ? 'Gateway Timeout' : 'Bad Gateway');
        },
      });
    }
    return true;
  };

  const handleUpgrade = (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const [path, query] = splitUrl(req.url);
    const apiKey = new URLSearchParams(query).get('apikey');
    if (req.method !== 'GET' || path !== REALTIME_PATH) return rejectUpgrade(socket, 404, 'Not Found');
    if (!isApiKey(apiKey)) return rejectUpgrade(socket, 401, 'Unauthorized');

    proxyUpgrade(req, socket, head, {
      upstream: upstreams.realtime,
      // Realtime derives the tenant from the Host header, which names the upstream
      path: `/socket/websocket${query}`,
      headers: { ...forwardedHeaders(req), 'x-api-key': apiKey },
      timeoutMs: timeoutsMs.default,
      onError: (status, code) => {
        logFailure('realtime', status, code);
        rejectUpgrade(socket, status, status === 504 ? 'Gateway Timeout' : 'Bad Gateway');
      },
    });
  };

  return { handleRequest, handleUpgrade };
};
