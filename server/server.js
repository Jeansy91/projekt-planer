import { createServer as createHttpServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createAvatarHandler } from './avatars/handler.js';
import { createFunctions } from './functions/index.js';
import { createGateway } from './gateway.js';
import { createAuth } from './gotrue.js';
import { createStaticHandler } from './staticFiles.js';

// What the account functions and the profile pictures are served from
const createApi = ({ upstreams, serviceRoleKey, smtp, appUrl }, db, avatars) => {
  const auth = createAuth({ url: upstreams.auth, serviceRoleKey });
  const functions = createFunctions({ auth, db, avatars, smtp, appUrl });
  return {
    // The other routes use the Request and Response of Node
    functions: getRequestListener(functions.fetch, { overrideGlobalObjects: false }),
    pictures: createAvatarHandler({ store: avatars, auth, db }),
  };
};

export const createServer = ({ webRoot, publicEnv, gateway }, db, avatars = null) => {
  const serveFiles = createStaticHandler(webRoot, publicEnv);
  if (!gateway) return createHttpServer(serveFiles);

  const { functions, pictures } = createApi(gateway, db, avatars);
  const { handleRequest, handleUpgrade } = createGateway({ ...gateway, functions });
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
