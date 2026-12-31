// The storage service is gone, but its URLs must not be answered with the app
const PREFIXES = ['/api/', '/auth/v1/', '/rest/v1/', '/realtime/v1/', '/storage/v1/', '/functions/v1/'];

export const REALTIME_PREFIX = '/realtime/v1/';

export const isGatewayPath = (path) => PREFIXES.some((prefix) => path.startsWith(prefix));

// Encoded separators and dot segments would let an upstream see another path than the one checked
export const isAmbiguousPath = (path) =>
  /\/\/|\\|%2f|%5c/i.test(path) || path.split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment));

const below = (path, prefix) => path.slice(prefix.length - 1);

// Deny by default: null is answered with 404
export const findRoute = (path) => {
  // Opened from links in mails, which carry no API key
  if (path === '/auth/v1/verify') return { upstream: 'auth', path: '/verify', cors: true };
  if (path.startsWith('/auth/v1/')) return { upstream: 'auth', path: below(path, '/auth/v1/'), cors: true, needsKey: true };
  // Served by this server (api/), which checks the session itself and needs no key
  if (path.startsWith('/api/v1/')) return { api: true, cors: true };
  const outdated = {
    status: 410, message: 'This app version is outdated. Reload the page.', headers: { 'clear-site-data': '"cache"' }, cors: true,
  };
  // The former data API. A tab of an older app version that still calls it has
  // to see an error: every other answer would pretend that its changes are saved.
  // The browser may also still hold the old page, which it has to fetch again.
  if (path.startsWith('/rest/v1/')) return outdated;
  // The former live updates, now the WebSocket of the data API (live/)
  if (path.startsWith(REALTIME_PREFIX)) return outdated;
  // Served by this server (functions/), which checks the session itself and needs no key
  if (path.startsWith('/functions/v1/')) return { functions: true };
  return null;
};
