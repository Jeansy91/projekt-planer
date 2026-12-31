import { createServer as createHttpServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createDataApi } from './api/index.js';
import { createAvatarHandler } from './avatars/handler.js';
import { createFunctions } from './functions/index.js';
import { createGateway } from './gateway.js';
import { createAuth } from './gotrue.js';
import { createStaticHandler } from './staticFiles.js';

// What the data API, the account functions and the profile pictures are served from
const createHandlers = ({ upstreams, serviceRoleKey, jwtSecret, smtp, appUrl }, db, avatars, apiDatabase) => {
  const auth = createAuth({ url: upstreams.auth, serviceRoleKey });
  const functions = createFunctions({ auth, db, avatars, smtp, appUrl });
  const api = createDataApi({ database: apiDatabase, jwtSecret });
  return {
    api: getRequestListener(api.fetch, { overrideGlobalObjects: false }),
    // The other routes use the Request and Response of Node
    functions: getRequestListener(functions.fetch, { overrideGlobalObjects: false }),
    pictures: createAvatarHandler({ store: avatars, auth, db }),
  };
};

export const createServer = ({ webRoot, publicEnv, gateway }, db, avatars = null, apiDatabase = null, live = null) => {
  const serveFiles = createStaticHandler(webRoot, publicEnv);
  if (!gateway) return createHttpServer(serveFiles);

  const { api, functions, pictures } = createHandlers(gateway, db, avatars, apiDatabase);
  const { handleRequest, handleUpgrade } = createGateway({ ...gateway, api, functions, live });
  // Other upgrade offers, such as h2c, are served as normal requests
  const server = createHttpServer(
    { shouldUpgradeCallback: (req) => req.headers.upgrade?.toLowerCase() === 'websocket' },
    (req, res) => {
      if (!pictures(req, res) && !handleRequest(req, res)) serveFiles(req, res);
    },
  );
  server.on('upgrade', handleUpgrade);
  return server;
};
