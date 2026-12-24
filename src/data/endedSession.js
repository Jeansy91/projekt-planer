// The session signed out on this device. auth-js can hold it for a while, also across a reload.
const KEY = 'projekt-planer-ended-session';

// Covers a full or blocked localStorage until the next reload
let endedHere = null;

// Stays the same when the tokens are refreshed, a new sign-in gets another one
const sessionId = (session) => {
  try {
    return JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).session_id ?? null;
  } catch {
    return null;
  }
};

export const markSessionEnded = (session) => {
  const id = sessionId(session);
  if (!id) return;
  endedHere = id;
  try {
    localStorage.setItem(KEY, id);
  } catch (err) {
    console.warn('Remembering the sign-out failed:', err);
  }
};

export const isEndedSession = (session) => {
  const id = sessionId(session);
  if (!id) return false;
  try {
    return id === endedHere || id === localStorage.getItem(KEY);
  } catch {
    return id === endedHere;
  }
};
