import { timingSafeEqual } from 'node:crypto';
import { ALLOW_ORIGIN, preflightHeaders, withCors } from './cors.js';
import { LIVE_PATH } from './live/index.js';
import { forwardedHeaders, proxyRequest, rejectUpgrade } from './proxy.js';
import { send, sendJson } from './responses.js';
import { findRoute, isAmbiguousPath, isGatewayPath, REALTIME_PREFIX } from './routes.js';

const splitUrl = (url) => {
  const start = url.indexOf('?');
  return start < 0 ? [url, ''] : [url.slice(0, start), url.slice(start)];
};

// Neither the path nor the headers are logged: both can carry tokens
const logFailure = (upstream, status, code) => console.error(`[server] ${upstream} upstream failed: ${status} ${code}`);

export const createGateway = ({ upstreams, anonKey, serviceRoleKey, functions, api, live = null, timeoutMs = 60_000 }) => {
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
    const corsHeaders = { ...(route?.cors && ALLOW_ORIGIN), ...route?.headers };
    const fail = (status, message) => sendJson(res, status, message, corsHeaders);

    if (route?.cors && req.method === 'OPTIONS') send(res, 204, preflightHeaders(req));
    else if (!route) fail(404, 'Not Found');
    else if (route.functions) functions(req, res);
    else if (route.api) api(req, res);
    else if (route.status) fail(route.status, route.message);
    else if (route.needsKey && !isApiKey(req.headers.apikey)) fail(401, 'Invalid API key');
    else {
      const headers = forwardedHeaders(req);
      if (route.needsKey) headers.authorization ??= `Bearer ${req.headers.apikey}`;
      proxyRequest(req, res, {
        upstream: upstreams[route.upstream],
        path: route.path + query,
        headers,
        timeoutMs,
        responseHeaders: (upstreamHeaders) => ({
          ...(route.cors ? withCors(upstreamHeaders) : upstreamHeaders),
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

  // The only WebSocket is that of the live updates, which checks the token itself
  const handleUpgrade = (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const [path] = splitUrl(req.url);
    if (path.startsWith(REALTIME_PREFIX)) return rejectUpgrade(socket, 410, 'Gone');
    if (req.method !== 'GET' || path !== LIVE_PATH || !live) return rejectUpgrade(socket, 404, 'Not Found');
    if (!live.handleUpgrade(req, socket, head)) rejectUpgrade(socket, 503, 'Service Unavailable');
  };

  return { handleRequest, handleUpgrade };
};
