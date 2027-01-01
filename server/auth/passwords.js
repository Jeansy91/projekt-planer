// New passwords are hashed with scrypt. The bcrypt hashes taken over from GoTrue
// are still accepted and replaced at the next sign-in.
import { Worker } from 'node:worker_threads';
import { hashPassword, verifyPassword } from 'better-auth/crypto';

export { hashPassword };

export const isOutdated = (hash) => hash.startsWith('$2');

// One thread for all bcrypt checks, started at the first one
let worker = null;
const waiting = new Map();
let lastId = 0;

const startWorker = () => {
  const started = new Worker(new URL('./bcryptWorker.js', import.meta.url));
  const fail = (error) => {
    if (worker !== started) return;
    worker = null;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  started.on('message', ({ id, matches, error }) => {
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error));
    else resolve(matches);
    if (!waiting.size) started.unref();
  });
  started.on('error', fail);
  started.on('exit', () => fail(new Error('The password check stopped')));
  return started;
};

const compareBcrypt = (password, hash) => new Promise((resolve, reject) => {
  worker ??= startWorker();
  // Keeps the process alive only while a check is pending
  worker.ref();
  lastId += 1;
  waiting.set(lastId, { resolve, reject });
  worker.postMessage({ id: lastId, password, hash });
});

export const checkPassword = ({ hash, password }) => (isOutdated(hash)
  ? compareBcrypt(password, hash)
  : verifyPassword({ hash, password }));
