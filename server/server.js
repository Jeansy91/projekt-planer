import { createServer as createHttpServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createDataApi } from './api/index.js';
import { createClientAddress } from './auth/clientAddress.js';
import { createOriginCheck } from './auth/origin.js';
import { createAuthRoutes } from './auth/routes.js';
import { createAvatarHandler } from './avatars/handler.js';
import { createFunctions } from './functions/index.js';
import { LIVE_PATH } from './live/index.js';
import { rejectUpgrade, send, sendJson } from './responses.js';
import { findRoute, isAmbiguousPath, isServerPath, OUTDATED, REALTIME_PREFIX } from './routes.js';
import { createStaticHandler } from './staticFiles.js';

const pathOf = (url) => url.split('?', 1)[0];

// Older versions of the app sent a token; their requests must fail in the open
const isOldClient = (req) => 'apikey' in req.headers || /^bearer /i.test(req.headers.authorization ?? '');

const listener = (app) => getRequestListener(app.fetch, { overrideGlobalObjects: false });

const createHandlers = ({ appUrl, smtp, trustedProxies }, { login, db, avatars, apiDatabase, live }) => {
  const origins = createOriginCheck(appUrl);
  const clientAddress = createClientAddress(trustedProxies);
  const apps = {
    auth: listener(createAuthRoutes({ login, origins, clientAddress })),
    api: listener(createDataApi({ database: apiDatabase, login, origins })),
    functions: listener(createFunctions({ login, db, avatars, smtp, appUrl, origins })),
  };
  const pictures = createAvatarHandler({ store: avatars, login, origins, db });

  const answerOutdated = (res, status, headers) => send(res, status, {
    'content-type': 'application/json; charset=utf-8', ...headers,
  }, JSON.stringify({ code: 'outdated', error: OUTDATED, message: OUTDATED }));

  // Returns false if the request is for a file of the app
  const handleRequest = (req, res) => {
    const path = pathOf(req.url);
    const own = isServerPath(path);
    if (own && isAmbiguousPath(path)) {
      sendJson(res, 400, 'Bad Request');
      return true;
    }
    if (pictures(req, res)) return true;
    if (!own) return false;

    const route = findRoute(path);
    if (!route) sendJson(res, 404, 'Not Found');
    else if (route.status) answerOutdated(res, route.status, route.headers);
    else if (isOldClient(req)) answerOutdated(res, 410, { 'clear-site-data': '"cache"' });
    else apps[route.to](req, res);
    return true;
  };

  // The only WebSocket is that of the live updates
  const handleUpgrade = (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const path = pathOf(req.url);
    if (path.startsWith(REALTIME_PREFIX)) return rejectUpgrade(socket, 410, 'Gone');
    if (req.method !== 'GET' || path !== LIVE_PATH || !live) return rejectUpgrade(socket, 404, 'Not Found');
    // Browsers send the session cookie also when a page of another site opens it
    const { origin, host } = req.headers;
    if (!origin || !origins.allows({ origin, host })) return rejectUpgrade(socket, 403, 'Forbidden');
    if (!live.handleUpgrade(req, socket, head)) rejectUpgrade(socket, 503, 'Service Unavailable');
  };

  return { handleRequest, handleUpgrade };
};

/** `backend` of config.js, or null to serve only the app. */
export const createServer = ({ webRoot, publicEnv, backend }, services = {}) => {
  const serveFiles = createStaticHandler(webRoot, publicEnv);
  if (!backend) return createHttpServer(serveFiles);

  const { handleRequest, handleUpgrade } = createHandlers(backend, services);
  // Other upgrade offers, such as h2c, are served as normal requests
  const server = createHttpServer(
    { shouldUpgradeCallback: (req) => req.headers.upgrade?.toLowerCase() === 'websocket' },
    (req, res) => {
      if (!handleRequest(req, res)) serveFiles(req, res);
    },
  );
  server.on('upgrade', handleUpgrade);
  return server;
};
