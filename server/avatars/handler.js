import { createReadStream } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import { ALLOW_ORIGIN, preflightHeaders } from '../cors.js';
import { logError } from '../log.js';
import { SANDBOX_CSP, SECURITY_HEADERS, send } from '../responses.js';
import { PREFIX, readType } from './store.js';
import { UPLOADABLE } from './types.js';

export const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

const reply = (res, status, body, headers) => send(res, status, {
  ...ALLOW_ORIGIN, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers,
}, JSON.stringify(body));

// What is left of a refused body is read and dropped, so that the answer arrives
const refuse = (req, res, status, error) => {
  req.resume();
  reply(res, status, { error });
};

/**
 * Profile pictures below /avatars/v1/: POST and DELETE change the picture of
 * the signed-in user, GET is public. `store` is null without a folder.
 */
export const createAvatarHandler = ({ store, auth, db, maxBytes = MAX_AVATAR_BYTES }) => {
  // The user comes from the session, never from the request
  const sessionUser = async (req, res) => {
    const { authorization } = req.headers;
    if (!authorization) return refuse(req, res, 401, 'Missing authorization');
    const user = await auth.getUser(authorization.replace('Bearer ', ''));
    if (!user?.id) return refuse(req, res, 401, 'Unauthorized');
    return user;
  };

  // Writes the body to `file`; false if it is larger than allowed
  const receive = async (req, file) => {
    const handle = await open(file, 'wx');
    try {
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxBytes) return false;
        await handle.appendFile(chunk);
      }
      return true;
    } finally {
      await handle.close();
    }
  };

  // The answer as [status, body]; it is sent once the temporary file is gone
  const accept = async (req, user, temp) => {
    if (!await receive(req, temp)) return [413, { error: 'file_too_large' }];
    const extension = await readType(temp);
    if (!UPLOADABLE.includes(extension)) return [415, { error: 'unsupported_type' }];
    const url = await store.put(user.id, temp, extension, async (path) => (await db.query(
      'update public.profiles set avatar_url = $2 where id = $1 returning id', [user.id, path])).length > 0);
    return url ? [200, { url }] : [404, { error: 'Profile not found' }];
  };

  const upload = async (req, res, user) => {
    if (Number(req.headers['content-length']) > maxBytes) return refuse(req, res, 413, 'file_too_large');
    const temp = await store.tempFile();
    let answer;
    try {
      answer = await accept(req, user, temp);
    } finally {
      await rm(temp, { force: true });
    }
    req.resume();
    reply(res, ...answer);
  };

  const change = async (req, res) => {
    // Refused rather than written where it would be lost with the container
    if (!store) {
      console.error('[avatars] AVATARS_DIR is not set, see docs/deployment.md');
      return refuse(req, res, 503, 'avatars_disabled');
    }
    const user = await sessionUser(req, res);
    if (!user) return;
    if (req.method === 'POST') return upload(req, res, user);
    req.resume();
    await store.remove(user.id, () => db.query('update public.profiles set avatar_url = null where id = $1', [user.id]));
    return reply(res, 200, { success: true });
  };

  const serve = async (req, res, path) => {
    const picture = store?.find(path);
    const stats = picture && await stat(picture.file).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stats) return reply(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      ...ALLOW_ORIGIN,
      // An SVG opened as a page must not run script
      'content-security-policy': SANDBOX_CSP,
      'content-type': picture.type,
      'content-length': stats.size,
      // Every upload gets a new name
      'cache-control': 'public, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') return res.end();
    pipeline(createReadStream(picture.file), res, () => {});
  };

  // Returns false if the request is not for a picture
  return (req, res) => {
    const path = req.url.split('?', 1)[0];
    if (!path.startsWith(PREFIX)) return false;

    const own = path === PREFIX;
    const methods = own ? ['POST', 'DELETE'] : ['GET', 'HEAD'];
    if (req.method === 'OPTIONS') send(res, 204, preflightHeaders(req));
    else if (!methods.includes(req.method)) refuse(req, res, 405, 'Method not allowed');
    else {
      (own ? change(req, res) : serve(req, res, path)).catch((error) => {
        // An upload the client gave up needs no answer
        if (req.destroyed && !req.complete) return;
        logError('[avatars] request failed:', error);
        if (!res.headersSent) refuse(req, res, 500, 'Internal error');
      });
    }
    return true;
  };
};
