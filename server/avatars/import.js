import { copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { logError } from '../log.js';
import { readType } from './store.js';

// The public URL of the former storage service, under whatever host name
const OLD_URL = /\/storage\/v1\/object\/public\/avatars\/([^/?#]+)\/([^/?#]+)(?:[?#]|$)/;

// Where the file backend of the storage service keeps the avatars bucket
const BUCKET = ['stub', 'stub', 'avatars'];

const readOldUrl = (url, userId) => {
  const match = OLD_URL.exec(url);
  const name = match && decodeURIComponent(match[2]);
  // Users can write avatar_url themselves: only their own folder counts
  if (!match || match[1] !== userId || name === '.' || name === '..' || name.includes('/')) {
    throw new Error('the URL names no picture of this account');
  }
  return name;
};

/**
 * Copies the pictures of the former storage service from its volume and points
 * the profiles at the copies. Only profiles with an old URL are looked at, so it
 * can run at every start. The old volume is only read.
 */
export const importAvatars = async ({ db, store, oldDir }) => {
  const result = { imported: 0, failed: 0 };
  const profiles = await db.query(
    "select id, avatar_url from public.profiles where avatar_url like '%/storage/v1/object/public/avatars/%'");
  if (!profiles.length) return result;

  const [{ ready }] = await db.query("select to_regclass('storage.objects') is not null as ready");
  if (!ready) {
    console.error(`[avatars] ${profiles.length} old picture(s) not taken over: the storage tables are missing`);
    return result;
  }

  // One after the other: a broken picture does not stop the rest
  for (const { id, avatar_url: oldUrl } of profiles) {
    let temp;
    try {
      const name = readOldUrl(oldUrl, id);
      // The row says which version of the file is the current one
      const [object] = await db.query(
        "select version from storage.objects where bucket_id = 'avatars' and name = $1", [`${id}/${name}`]);
      if (!object) throw new Error('the picture is not in the storage tables');
      if (object.version && !/^[\w-]+$/.test(object.version)) throw new Error('unexpected version of the file');

      temp = await store.tempFile();
      await copyFile(join(oldDir, ...BUCKET, id, name, object.version ?? ''), temp);
      const type = await readType(temp);
      if (!type) throw new Error('the file is no picture the app can show');

      // Not if the user has changed the picture in the meantime
      const url = await store.put(id, temp, type, async (path) => (await db.query(
        'update public.profiles set avatar_url = $3 where id = $1 and avatar_url = $2 returning id',
        [id, oldUrl, path])).length > 0);
      if (url) result.imported += 1;
    } catch (error) {
      result.failed += 1;
      logError(`[avatars] picture of user ${id} not taken over:`, error);
    } finally {
      if (temp) await rm(temp, { force: true });
    }
  }
  return result;
};
