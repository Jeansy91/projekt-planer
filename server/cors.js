export const ALLOW_ORIGIN = { 'access-control-allow-origin': '*' };

export const preflightHeaders = (req) => ({
  ...ALLOW_ORIGIN,
  'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
  'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '',
  vary: 'Access-Control-Request-Headers',
});

// Replaces what the upstream says about CORS, apart from the headers it exposes
export const withCors = (headers) => ({
  ...Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !name.startsWith('access-control-') || name === 'access-control-expose-headers')),
  ...ALLOW_ORIGIN,
});
