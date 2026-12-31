import { readConfig } from './config.js';
import { createServer } from './server.js';

// The server is PID 1 in the container, where signals have no default action
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));

let config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error(`[server] ${error.message}`);
  process.exit(1);
}

const server = createServer(config);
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
});
