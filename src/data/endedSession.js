// The session signed out on this device. Without network the server keeps it,
// and the browser its cookie, also across a reload.
const KEY = 'projekt-planer-ended-session';

// Covers a full or blocked localStorage until the next reload
let endedHere = null;

export const markSessionEnded = (session) => {
  const id = session?.sessionId;
  if (!id) return;
  endedHere = id;
  try {
    localStorage.setItem(KEY, id);
  } catch (err) {
    console.warn('Remembering the sign-out failed:', err);
  }
};

export const isEndedSession = (session) => {
  const id = session?.sessionId;
  if (!id) return false;
  try {
    return id === endedHere || id === localStorage.getItem(KEY);
  } catch {
    return id === endedHere;
  }
};
