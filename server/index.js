import { createApiDatabase } from './api/database.js';
import { convertAccounts } from './auth/convert.js';
import { createLogin } from './auth/index.js';
import { importAvatars } from './avatars/import.js';
import { createAvatarStore } from './avatars/store.js';
import { readConfig } from './config.js';
import { createDatabase } from './db.js';
import { createLive } from './live/index.js';
import { schedule } from './reminders/schedule.js';
import { sendReminders } from './reminders/sendReminders.js';
import { createServer } from './server.js';
import { logError } from './log.js';

// A query still running must not hold up the stop of the container
const SHUTDOWN_MS = 2000;

let stop = async () => {};
// The server is PID 1 in the container, where signals have no default action
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    await stop();
    process.exit(0);
  });
}

let config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(`[server] ${error.message}`);
  process.exit(1);
}

const { backend } = config;
const db = backend && createDatabase(backend.databaseUrl);
const apiDatabase = backend && createApiDatabase(backend.apiDatabaseUrl);
const avatars = backend?.avatarsDir ? createAvatarStore(backend.avatarsDir) : null;
avatars?.clearTemp();

const login = backend && createLogin({
  db,
  connectionString: backend.databaseUrl,
  secret: backend.secret,
  appUrl: backend.appUrl,
  smtp: backend.smtp,
  disableSignUp: backend.disableSignUp,
  autoConfirm: backend.autoConfirm,
});

// Before anything is served: the accounts of GoTrue, once
if (backend) {
  try {
    await convertAccounts({
      connectionString: backend.databaseUrl, secret: backend.secret, acceptsEmail: login.acceptsEmail,
    });
  } catch (error) {
    logError('[login] taking over the accounts failed, nothing was changed:', error);
    process.exit(1);
  }
}
const live = backend && createLive({ database: apiDatabase, connectionString: backend.apiDatabaseUrl, login });
const server = createServer(config, { login, db, avatars, apiDatabase, live });
// Longer than the idle time of common reverse proxies, so they do not reuse a closed connection
server.keepAliveTimeout = 75_000;
server.listen(config.port, () => {
  // Root is only needed to bind port 80
  if (process.getuid?.() === 0) {
    process.initgroups('node', 'node');
    process.setgid('node');
    process.setuid('node');
  }
  console.log(`[server] Listening on port ${config.port}${backend ? ', with the data API' : ''}`);

  // After root is dropped, so that the server owns the copies
  if (avatars && backend.oldStorageDir) {
    importAvatars({ db, store: avatars, oldDir: backend.oldStorageDir })
      .then((result) => {
        if (result.imported || result.failed) console.log('[avatars] taken over:', JSON.stringify(result));
      })
      .catch((error) => logError('[avatars] import failed:', error));
  }

  const stopReminders = db && schedule(async () => {
    const result = await sendReminders({ db, appUrl: backend.appUrl });
    if (Object.values(result).some(Boolean)) console.log('[reminders]', JSON.stringify(result));
  });
  const pruning = login && setInterval(() => {
    login.prune().catch((error) => logError('[login] removing what has expired failed:', error));
  }, 60 * 60_000);
  stop = async () => {
    stopReminders?.();
    clearInterval(pruning);
    // Open WebSockets are no requests, closeAllConnections leaves them
    live?.stop();
    server.close();
    server.closeAllConnections();
    await Promise.race([
      Promise.all([db?.end(), apiDatabase?.end(), login?.end()]),
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_MS)),
    ]);
  };
});
