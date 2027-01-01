// Paths the server answers itself instead of with the files of the app. Those of
// former releases get an answer of their own: an old tab that still calls them
// has to see an error, every other answer would pretend that changes are saved.
const PREFIXES = ['/api/', '/auth/v1/', '/rest/v1/', '/realtime/v1/', '/storage/v1/', '/functions/v1/'];

export const REALTIME_PREFIX = '/realtime/v1/';
export const OUTDATED = 'This app version is outdated. Reload the page.';

export const isServerPath = (path) => PREFIXES.some((prefix) => path.startsWith(prefix));

// Encoded separators and dot segments would be read as another path than the one checked
export const isAmbiguousPath = (path) =>
  /\/\/|\\|%2f|%5c/i.test(path) || path.split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment));

// The browser may still hold the old page, which it has to fetch again
const outdated = (status) => ({ status, headers: { 'clear-site-data': '"cache"' } });

// Deny by default: null is answered with 404
export const findRoute = (path) => {
  if (path.startsWith('/api/auth/')) return { to: 'auth' };
  if (path.startsWith('/api/v1/')) return { to: 'api' };
  if (path.startsWith('/functions/v1/')) return { to: 'functions' };
  // Links in mails of GoTrue
  if (path === '/auth/v1/verify') return { status: 303, headers: { location: '/#link-expired' } };
  // A tab of an older version drops its session on every other refusal, and with
  // it what it has not saved. It keeps it for this one
  if (path === '/auth/v1/token') return outdated(503);
  if (path.startsWith('/auth/v1/') || path.startsWith('/rest/v1/') || path.startsWith(REALTIME_PREFIX)) {
    return outdated(410);
  }
  return null;
};
