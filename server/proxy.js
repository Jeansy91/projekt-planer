import { request } from 'node:http';
import { pipeline } from 'node:stream';
import { SECURITY_HEADERS } from './responses.js';

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade'];

// An upstream can answer with headers far beyond Node's default of 16 KB
const MAX_HEADER_SIZE = 160 * 1024;

const endToEndHeaders = (headers) => {
  const named = (headers.connection ?? '').toLowerCase().split(',').map((name) => name.trim());
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.includes(name) && !named.includes(name)));
};

// Host is left out, so that Node sends the host of the upstream
export const forwardedHeaders = (req) => {
  const headers = endToEndHeaders(req.headers);
  delete headers.host;
  delete headers.expect;
  headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
  headers['x-forwarded-proto'] ??= 'http';
  if (req.headers.host) headers['x-forwarded-host'] = req.headers.host;
  return headers;
};

// The body must be framed as it arrived, whatever the Connection header names,
// or the upstream could read a part of it as a second request
const framingHeaders = (req) => {
  if (req.headers['transfer-encoding']) return { 'transfer-encoding': 'chunked' };
  if (req.headers['content-length']) return { 'content-length': req.headers['content-length'] };
  return req.method === 'GET' || req.method === 'HEAD' ? {} : { 'content-length': '0' };
};

const openRequest = (upstream, { method, path, headers, timeoutMs }) => {
  const outgoing = request(upstream, { method, path, headers, agent: false, maxHeaderSize: MAX_HEADER_SIZE });
  outgoing.setTimeout(timeoutMs, () => {
    outgoing.timedOut = true;
    outgoing.destroy();
  });
  return outgoing;
};

export const proxyRequest = (req, res, { upstream, path, headers, timeoutMs, responseHeaders, onError }) => {
  delete headers['content-length'];
  const outgoing = openRequest(upstream, { method: req.method, path, headers: { ...headers, ...framingHeaders(req) }, timeoutMs });

  outgoing.on('response', (incoming) => {
    res.writeHead(incoming.statusCode, responseHeaders(endToEndHeaders(incoming.headers)));
    res.flushHeaders();
    pipeline(incoming, res, () => {});
  });
  outgoing.on('error', (error) => {
    // Once the response has started, its pipeline handles failures
    if (res.headersSent || res.destroyed) return;
    req.unpipe(outgoing);
    req.resume();
    onError(outgoing.timedOut ? 504 : 502, error.code);
  });
  res.on('close', () => {
    if (!res.writableFinished) outgoing.destroy();
  });
  req.pipe(outgoing);
};

const responseHead = (status, message, headers) =>
  [`HTTP/1.1 ${status} ${message}`, ...headers.map(([name, value]) => `${name}: ${value}`), '', ''].join('\r\n');

export const rejectUpgrade = (socket, status, message) => {
  const headers = Object.entries({ ...SECURITY_HEADERS, connection: 'close', 'content-length': 0 });
  socket.end(responseHead(status, message, headers), () => socket.destroy());
};
