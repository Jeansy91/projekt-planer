// What the login needs to know about a request, and the checks before it
import { LoginError } from './errors.js';

/** `clientAddress` of clientAddress.js, applied to a request of the Node adapter. */
export const requestInfo = (c, clientAddress) => ({
  cookie: c.req.header('cookie') ?? '',
  userAgent: c.req.header('user-agent') ?? '',
  address: clientAddress(c.env?.incoming?.socket.remoteAddress, c.req.header('x-forwarded-for')),
});

export const originHeaders = (header) => ({
  origin: header('origin'), host: header('host'), fetchSite: header('sec-fetch-site'),
});

/** Refuses a request that changes something and does not come from the app. */
export const requireOwnOrigin = (origins) => async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !origins.allows(originHeaders((name) => c.req.header(name)))) {
    throw new LoginError(403, 'invalid_origin', origins.refusal());
  }
  await next();
};
