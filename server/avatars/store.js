import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CONTENT_TYPES, detectType, HEAD_BYTES } from './types.js';

export const PREFIX = '/avatars/v1/';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const USER_ID = new RegExp(`^${UUID}$`);
// Nothing else reaches the file system from a request
const PICTURE = new RegExp(`^${PREFIX}(${UUID})/(${UUID}\\.(${Object.keys(CONTENT_TYPES).join('|')}))$`);

export const readType = async (file) => {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    return detectType(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
};

/** The pictures on disk, one per user: <dir>/<user id>/<random id>.<extension> */
export const createAvatarStore = (dir) => {
  // On the same file system, so that a rename is atomic
  const tempDir = join(dir, '.tmp');
  const running = new Map();

  const userDir = (userId) => {
    if (!USER_ID.test(userId)) throw new Error('not a user id');
    return join(dir, userId);
  };

  // Changes of one user run one after the other, so that none removes the file of another
  const locked = (userId, task) => {
    const run = (running.get(userId) ?? Promise.resolve()).catch(() => {}).then(task);
    running.set(userId, run);
    return run.finally(() => {
      if (running.get(userId) === run) running.delete(userId);
    });
  };

  return {
    /** What a path below /avatars/v1/ names, or null. */
    find: (path) => {
      const match = PICTURE.exec(path);
      return match && { file: join(dir, match[1], match[2]), type: CONTENT_TYPES[match[3]] };
    },

    /** Removes what interrupted uploads left behind, before the server listens. */
    clearTemp: () => rmSync(tempDir, { recursive: true, force: true }),

    tempFile: async () => {
      await mkdir(tempDir, { recursive: true });
      return join(tempDir, randomUUID());
    },

    /**
     * Makes `temp` the picture of the user: the file first, then the profile
     * through `setUrl`, then the old files go. `setUrl` answers false if it
     * changed nothing; the result is then null.
     */
    put: (userId, temp, extension, setUrl) => locked(userId, async () => {
      const folder = userDir(userId);
      const name = `${randomUUID()}.${extension}`;
      const url = `${PREFIX}${userId}/${name}`;
      await mkdir(folder, { recursive: true });
      await rename(temp, join(folder, name));
      // If this throws the file stays: the profile may point at it already
      if (!await setUrl(url)) {
        await rm(join(folder, name), { force: true });
        return null;
      }
      for (const other of await readdir(folder)) {
        if (other !== name) await rm(join(folder, other), { force: true });
      }
      return url;
    }),

    /** Removes the pictures of the user, after `clearUrl` if given. */
    remove: (userId, clearUrl) => locked(userId, async () => {
      const folder = userDir(userId);
      await clearUrl?.();
      await rm(folder, { recursive: true, force: true });
    }),
  };
};
