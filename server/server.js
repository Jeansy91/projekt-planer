import { createServer as createHttpServer } from 'node:http';
import { createGateway } from './gateway.js';
import { createStaticHandler } from './staticFiles.js';

export const createServer = ({ webRoot, publicEnv, gateway }) => {
  const serveFiles = createStaticHandler(webRoot, publicEnv);
  if (!gateway) return createHttpServer(serveFiles);

  const { handleRequest, handleUpgrade } = createGateway(gateway);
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
