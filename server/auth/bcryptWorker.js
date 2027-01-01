// Compares bcrypt hashes off the main thread: bcryptjs is plain JavaScript and
// would hold up every other request, most after an update, when all sign in anew.
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ id, password, hash }) => {
  try {
    parentPort.postMessage({ id, matches: bcrypt.compareSync(password, hash) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
