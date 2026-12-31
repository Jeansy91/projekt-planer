import { createServer as createHttpServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createFunctions } from './functions/index.js';
import { createGateway } from './gateway.js';
import { createAuth } from './gotrue.js';
import { createStaticHandler } from './staticFiles.js';
import { createStorage } from './storage.js';

const serveFunctions = ({ upstreams, serviceRoleKey, smtp, appUrl }, db) => {
  const functions = createFunctions({
    auth: createAuth({ url: upstreams.auth, serviceRoleKey }),
    storage: createStorage({ url: upstreams.storage, serviceRoleKey }),
    db,
    smtp,
    appUrl,
  });
  // The other routes use the Request and Response of Node
  return getRequestListener(functions.fetch, { overrideGlobalObjects: false });
};

export const createServer = ({ webRoot, publicEnv, gateway }, db) => {
  const serveFiles = createStaticHandler(webRoot, publicEnv);
  if (!gateway) return createHttpServer(serveFiles);

  const { handleRequest, handleUpgrade } = createGateway({ ...gateway, functions: serveFunctions(gateway, db) });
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
