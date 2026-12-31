import { createHmac, timingSafeEqual } from 'node:crypto';

// Clock difference accepted for exp, nbf and iat, as PostgREST did
const LEEWAY_SECONDS = 30;
const MAX_TOKEN_LENGTH = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const decode = (part) => {
  const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
};

/**
 * Checks the access token GoTrue signed for a user. Returns its claims, which
 * the database policies read, or throws with the reason.
 */
export const createTokenVerifier = (secret, now = () => Date.now() / 1000) => (token) => {
  const refuse = (reason = 'Invalid token') => {
    throw new Error(reason);
  };
  if (token.length > MAX_TOKEN_LENGTH) refuse();
  const parts = token.split('.');
  if (parts.length !== 3) refuse();

  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    refuse();
  }
  // The algorithm is fixed here, never taken from the token
  if (header?.alg !== 'HS256' || 'crit' in header || !claims) refuse();
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) refuse();

  const time = now();
  const { exp, nbf, iat, role, sub } = claims;
  if (typeof exp !== 'number') refuse();
  if (exp + LEEWAY_SECONDS <= time) refuse('JWT expired');
  for (const start of [nbf, iat]) {
    if (start !== undefined && (typeof start !== 'number' || start - LEEWAY_SECONDS > time)) refuse('JWT not yet valid');
  }
  if (role !== 'authenticated') refuse();
  if (typeof sub !== 'string' || !UUID.test(sub)) refuse();
  return claims;
};
