// What request bodies may take of the memory of the process, which serves
// everything. A body is held from its first byte until its transaction has ended.
import { ApiError } from './errors.js';

const MB = 1024 * 1024;

export const LIMITS = {
  // Uploads of a local project: one per user, few at a time
  largeBytes: 50 * MB,
  largeAtOnce: 2,
  largeReadMs: 60_000,
  // All other writes share a budget
  writeBytes: 10 * MB,
  writeReadMs: 30_000,
  heldBytes: 48 * MB,
  heldBytesPerUser: 16 * MB,
  // A small body may use a reserve, so that large ones cannot shut out a save
  smallBytes: 64 * 1024,
  smallReserveBytes: 16 * MB,
  anonymousBytes: 10 * 1024,
  anonymousReadMs: 10_000,
  // Parsing costs memory and time per value, not per byte. An upload of 100,000
  // tasks has about 2 million.
  values: 3_000_000,
};

// The app tries these again (src/data/apiRequest.js): nothing has happened yet
const ownLimit = () => new ApiError(429, 'busy', 'Too many large requests of yours at once');
const serverLimit = () => new ApiError(503, 'server_busy', 'The server is busy');
const tooLarge = () => new ApiError(413, 'too_large', 'Request too large');

const QUOTE = 34;
const BACKSLASH = 92;
const OPENS_A_VALUE = new Set([44, 91, 123]); // , [ {

// Without parsing: the separators and brackets outside of strings
const hasMoreValuesThan = (bytes, max) => {
  let count = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === QUOTE) {
      // To the closing quote, which has no odd number of backslashes before it
      for (let escapes = 1; escapes % 2;) {
        i = bytes.indexOf(QUOTE, i + 1);
        if (i < 0) return false;
        for (escapes = 0; bytes[i - escapes - 1] === BACKSLASH;) escapes += 1;
      }
    } else if (OPENS_A_VALUE.has(bytes[i])) {
      count += 1;
      if (count > max) return true;
    }
  }
  return false;
};

// A hold takes the bytes that arrive and gives everything back on release
export const unlimited = () => ({ add: () => {}, release: () => {} });

export const createHolds = (limits) => {
  const large = new Set();
  const byUser = new Map();
  let total = 0;

  return {
    large: (userId) => () => {
      if (large.has(userId)) throw ownLimit();
      if (large.size >= limits.largeAtOnce) throw serverLimit();
      large.add(userId);
      return { add: () => {}, release: () => large.delete(userId) };
    },
    write: (userId) => () => {
      let own = 0;
      return {
        add: (bytes) => {
          const ofUser = (byUser.get(userId) ?? 0) + bytes;
          const reserve = own + bytes <= limits.smallBytes ? limits.smallReserveBytes : 0;
          if (ofUser > limits.heldBytesPerUser) throw ownLimit();
          if (total + bytes > limits.heldBytes + reserve) throw serverLimit();
          own += bytes;
          total += bytes;
          byUser.set(userId, ofUser);
        },
        release: () => {
          total -= own;
          const rest = (byUser.get(userId) ?? 0) - own;
          if (rest > 0) byUser.set(userId, rest);
          else byUser.delete(userId);
          own = 0;
        },
      };
    },
  };
};

/**
 * Reads the body as text within a size and a time limit, inside the hold that
 * `take` gives. The caller releases it. A refused body is still read, without
 * being kept: a client that is cut off while sending would not see the answer.
 */
export const readBody = async (c, { maxBytes, maxValues, readMs, take }) => {
  if (Number(c.req.header('content-length')) > maxBytes) throw tooLarge();

  let held = null;
  let refused = null;
  const chunks = [];
  const release = () => {
    held?.release();
    held = null;
  };
  const unlessRefused = (step) => {
    if (refused) return;
    try {
      step();
    } catch (error) {
      refused = error;
      chunks.length = 0;
      release();
    }
  };

  let reader;
  let timer;
  let late = false;
  try {
    unlessRefused(() => { held = take(); });
    reader = c.req.raw.body?.getReader();
    if (reader) {
      timer = setTimeout(() => {
        late = true;
        reader.cancel().catch(() => {});
      }, readMs);
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw new ApiError(400, 'invalid_body', 'The body did not arrive completely');
        });
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw tooLarge();
        unlessRefused(() => {
          held.add(value.byteLength);
          chunks.push(value);
        });
      }
    }
    if (refused) throw refused;
    if (late) throw new ApiError(408, 'too_slow', 'The body took too long to arrive');
    const bytes = Buffer.concat(chunks);
    chunks.length = 0;
    if (hasMoreValuesThan(bytes, maxValues)) throw tooLarge();
    return { text: new TextDecoder().decode(bytes), release };
  } catch (error) {
    release();
    throw refused ?? error;
  } finally {
    clearTimeout(timer);
  }
};
