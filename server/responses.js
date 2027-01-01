// Sent with every response the server makes itself
export const SECURITY_HEADERS = {
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

// Uploaded files and API answers share the origin of the app: a document
// opened from there must not run script or submit forms
export const SANDBOX_CSP = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

export const send = (res, status, headers = {}, body = '') => {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
};

export const sendText = (res, status, text, headers) =>
  send(res, status, { 'content-type': 'text/plain; charset=utf-8', ...headers }, text);

export const sendJson = (res, status, message, headers) =>
  send(res, status, { 'content-type': 'application/json; charset=utf-8', ...headers }, JSON.stringify({ message }));

export const rejectUpgrade = (socket, status, message) => {
  const headers = Object.entries({ ...SECURITY_HEADERS, connection: 'close', 'content-length': 0 });
  const head = [`HTTP/1.1 ${status} ${message}`, ...headers.map(([name, value]) => `${name}: ${value}`)];
  socket.end(`${head.join('\r\n')}\r\n\r\n`, () => socket.destroy());
};
