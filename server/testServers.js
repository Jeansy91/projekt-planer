// Helpers for the server tests, not part of the image
import { once } from 'node:events';
import { createServer as createHttpServer, request } from 'node:http';

export const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};

export const close = (server) => {
  server.closeAllConnections();
  server.close();
};

// An upstream that records what reaches it
export const createUpstream = async () => {
  const upstream = { requests: [], handler: null };
  upstream.server = createHttpServer((req, res) => {
    const chunks = [];
    upstream.requests.push(req);
    if (upstream.handler) return upstream.handler(req, res);
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      req.body = Buffer.concat(chunks).toString();
      res.end('upstream');
    });
  });
  upstream.url = new URL(`http://127.0.0.1:${await listen(upstream.server)}`);
  return upstream;
};

// Sends the path exactly as given, which fetch would normalise
export const send = (port, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('error', reject);
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
  });
  req.on('error', reject);
  req.end(body);
});
