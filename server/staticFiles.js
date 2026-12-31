import { createReadStream, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { SECURITY_HEADERS, send, sendText } from './responses.js';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

// Requests are only looked up in this map, so they cannot leave the web root
const listFiles = (root) => new Map(
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      const { size, mtime } = statSync(file);
      return [`/${relative(root, file).split(sep).join('/')}`, {
        file,
        headers: {
          'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'content-length': size,
          // Only the files below /assets/ carry their content in the name. Without
          // this a browser may keep showing the page of the previous release
          ...(!relative(root, file).startsWith(`assets${sep}`) && { 'cache-control': 'no-cache' }),
          etag: `"${mtime.getTime().toString(16)}-${size.toString(16)}"`,
          'last-modified': mtime.toUTCString(),
        },
      }];
    }),
);

const isUnchanged = (req, headers) => {
  const tags = req.headers['if-none-match'];
  if (tags) return tags.split(',').some((tag) => tag.trim().replace(/^W\//, '') === headers.etag);
  return req.headers['if-modified-since'] === headers['last-modified'];
};

export const createStaticHandler = (webRoot, publicEnv) => {
  const files = listFiles(webRoot);
  const envConfig = `window.__ENV = ${JSON.stringify(publicEnv)};\n`;

  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed', { allow: 'GET, HEAD' });

    let path;
    try {
      path = decodeURIComponent(req.url.split('?', 1)[0]);
    } catch {
      return sendText(res, 400, 'Bad Request');
    }

    if (path === '/healthz') return sendText(res, 200, 'ok');
    if (path === '/env-config.js') {
      return send(res, 200, { 'content-type': CONTENT_TYPES['.js'], 'cache-control': 'no-store' }, envConfig);
    }

    // Every other unknown path is a route of the app
    const { file, headers } = files.get(path) ?? files.get('/index.html');
    if (isUnchanged(req, headers)) {
      res.writeHead(304, {
        ...SECURITY_HEADERS,
        ...(headers['cache-control'] && { 'cache-control': headers['cache-control'] }),
        etag: headers.etag,
        'last-modified': headers['last-modified'],
      });
      return res.end();
    }
    res.writeHead(200, { ...SECURITY_HEADERS, ...headers });
    if (req.method === 'HEAD') return res.end();
    pipeline(createReadStream(file), res, () => {});
  };
};
