import { createApiDatabase } from './api/database.js';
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

const db = config.gateway && createDatabase(config.gateway.databaseUrl);
const apiDatabase = config.gateway && createApiDatabase(config.gateway.apiDatabaseUrl);
const avatars = config.gateway?.avatarsDir ? createAvatarStore(config.gateway.avatarsDir) : null;
avatars?.clearTemp();
const live = config.gateway && createLive({
  database: apiDatabase, connectionString: config.gateway.apiDatabaseUrl, jwtSecret: config.gateway.jwtSecret,
});
const server = createServer(config, db, avatars, apiDatabase, live);
// Longer than the idle time of common reverse proxies, so they do not reuse a closed connection
server.keepAliveTimeout = 75_000;
server.listen(config.port, () => {
  // Root is only needed to bind port 80
  if (process.getuid?.() === 0) {
    process.initgroups('node', 'node');
    process.setgid('node');
    process.setuid('node');
  }
  console.log(`[server] Listening on port ${config.port}${config.gateway ? ', with the Supabase API' : ''}`);

  // After root is dropped, so that the server owns the copies
  if (avatars && config.gateway.oldStorageDir) {
    importAvatars({ db, store: avatars, oldDir: config.gateway.oldStorageDir })
      .then((result) => {
        if (result.imported || result.failed) console.log('[avatars] taken over:', JSON.stringify(result));
      })
      .catch((error) => logError('[avatars] import failed:', error));
  }

  const stopReminders = db && schedule(async () => {
    const result = await sendReminders({ db, appUrl: config.gateway.appUrl });
    if (Object.values(result).some(Boolean)) console.log('[reminders]', JSON.stringify(result));
  });
  stop = async () => {
    stopReminders?.();
    // Open WebSockets are no requests, closeAllConnections leaves them
    live?.stop();
    server.close();
    server.closeAllConnections();
    await Promise.race([
      Promise.all([db?.end(), apiDatabase?.end()]),
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_MS)),
    ]);
  };
});
