// The login of the app server (/api/auth). The session is a cookie the page
// cannot read; this keeps who it belongs to and tells the app when that changes.
import { isEndedSession, markSessionEnded } from './endedSession';

// The last known user, for a start without network
const CACHE_KEY = 'projekt-planer-session';
// The tokens of releases with GoTrue
const OLD_KEY = 'projekt-planer-auth';
const CHANNEL = 'projekt-planer-auth';
// The server moves the end of a session once a day, a tab can stay open longer
const RENEW_MS = 60 * 60 * 1000;
// Returning to the tab asks again, but not on every click
const RETURN_MS = 30 * 1000;
// How long the UI waits for a sign-out
const SIGN_OUT_WAIT_MS = 5000;
const SIGN_OUT_OFFLINE_WAIT_MS = 500;

/** POST to /api/auth. Never throws: `{ data, error: { code, message, status } }`. */
export const authRequest = async (path, body = {}) => {
  try {
    const response = await fetch(`/api/auth/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) return { data, error: null };
    return {
      data: null,
      error: { code: data?.error || '', message: data?.message || `HTTP ${response.status}`, status: response.status },
    };
  } catch (error) {
    return { data: null, error: { code: 'network', message: error.message } };
  }
};

// undefined until the server or the cache has answered
let current;
// Changed by every sign-in and sign-out, an older question then has no say
let version = 0;
let asking = null;
let signingOut = Promise.resolve();
let askedAt = 0;
let watching = null;
const listeners = new Set();

const identityOf = (session) => (session === undefined ? undefined
  : JSON.stringify(session && [session.sessionId, session.user]));

const cached = () => {
  try {
    const session = JSON.parse(localStorage.getItem(CACHE_KEY));
    return session?.user?.id && !isEndedSession(session) ? session : null;
  } catch {
    return null;
  }
};

const remember = (session) => {
  try {
    if (session) localStorage.setItem(CACHE_KEY, JSON.stringify(session));
    else localStorage.removeItem(CACHE_KEY);
    localStorage.removeItem(OLD_KEY);
  } catch (error) {
    console.warn('Storing the signed-in user failed:', error);
  }
};

const publish = (session) => {
  const changed = identityOf(session) !== identityOf(current);
  current = session;
  if (changed) listeners.forEach((listener) => listener(session));
};

const tellOtherTabs = () => watching?.channel?.postMessage('changed');

const ask = async () => {
  await signingOut;
  const asked = version;
  askedAt = Date.now();
  const { data, error } = await authRequest('session');
  if (asked !== version) return current ?? null;
  if (error) {
    // Unknown is not "signed out"
    if (current === undefined) publish(cached());
    return current;
  }
  let session = data.user ? { user: data.user, sessionId: data.sessionId } : null;
  if (isEndedSession(session)) {
    await authRequest('sign-out');
    session = null;
  }
  remember(session);
  publish(session);
  return session;
};

/** Asks the server who is signed in. */
export const refreshSession = () => {
  asking ??= ask().finally(() => { asking = null; });
  return asking;
};

// Ended or changed elsewhere: by another tab, another device or by time
const watch = () => {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  // A question already under way may have been answered before the change
  const again = () => {
    version += 1;
    asking = null;
    refreshSession();
  };
  if (channel) channel.onmessage = again;
  const returned = () => {
    if (document.visibilityState === 'visible' && Date.now() - askedAt >= RETURN_MS) refreshSession();
  };
  window.addEventListener('focus', returned);
  window.addEventListener('online', again);
  document.addEventListener('visibilitychange', returned);
  const timer = setInterval(refreshSession, RENEW_MS);
  return {
    channel,
    stop: () => {
      channel?.close();
      clearInterval(timer);
      window.removeEventListener('focus', returned);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', returned);
    },
  };
};

/** Calls `listener` with `{ user, sessionId }` or null, also with what is known already. */
export const subscribeSession = (listener) => {
  listeners.add(listener);
  watching ??= watch();
  if (current !== undefined) listener(current);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    watching.stop();
    watching = null;
  };
};

const start = ({ user, sessionId }) => {
  version += 1;
  asking = null;
  const session = { user, sessionId };
  remember(session);
  publish(session);
  tellOtherTabs();
};

// A sign-out still running would end the new session as well
const signInBy = async (path, body) => {
  await signingOut;
  const { data, error } = await authRequest(path, body);
  if (error) return { error };
  if (data.user) start(data);
  return { error: null, mfaRequired: !!data.mfaRequired, confirmationSent: !!data.confirmationSent };
};

export const signIn = (email, password) => signInBy('sign-in', { email, password });
export const signInCode = (code) => signInBy('sign-in/code', { code });
export const signUp = (email, password, name) => signInBy('sign-up', { email, password, name });

/** Drops the signed-in user here, e.g. after the account was deleted. */
export const forgetSession = () => {
  version += 1;
  asking = null;
  remember(null);
  publish(null);
  tellOtherTabs();
};

/**
 * Signs out on every device. Returns after a while at the latest; without
 * network the session is ended when the server is reached again.
 */
export const signOut = async () => {
  markSessionEnded(current);
  signingOut = signingOut.then(async () => {
    const { error } = await authRequest('sign-out');
    if (error) console.error('Sign-out failed:', error.message);
  });
  const wait = navigator.onLine === false ? SIGN_OUT_OFFLINE_WAIT_MS : SIGN_OUT_WAIT_MS;
  await Promise.race([signingOut, new Promise((resolve) => { setTimeout(resolve, wait); })]);
  forgetSession();
};

export const requestReset = async (email) => (await authRequest('request-reset', { email })).error;
export const resetPassword = async (token, password, code) => {
  const { error } = await authRequest('reset', { token, password, ...(code && { code }) });
  // Every session of the account has ended
  if (!error) await refreshSession();
  return error;
};
/** Confirms the address with its password. `signedIn` is false for an account with 2FA. */
export const confirmEmail = async (token, password) => {
  await signingOut;
  const { data, error } = await authRequest('confirm', { token, password });
  if (error) return { error, signedIn: false };
  if (data.user) start(data);
  return { error: null, signedIn: !!data.user };
};
/**
 * Confirms a new address with the password of the account. Starts no session:
 * `signedIn` tells whether this browser has one.
 */
export const confirmEmailChange = async (token, password) => {
  await signingOut;
  const { error } = await authRequest('confirm-change', { token, password });
  if (error) return { error, signedIn: false };
  // A question under way may have been answered before the change
  version += 1;
  asking = null;
  const session = await refreshSession();
  tellOtherTabs();
  return { error: null, signedIn: !!session };
};
