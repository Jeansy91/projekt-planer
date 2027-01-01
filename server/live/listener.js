// The one connection that listens for the notifications of the database
// (database/migrations: notify_live_change). It reconnects on its own, and
// tells every time it listens, as notifications of the time before are lost.
import pg from 'pg';
import { logError } from '../log.js';

export const CHANNEL = 'live_changes';
// How the connection shows in pg_stat_activity
export const APPLICATION_NAME = 'projekt-planer-live';

export const createListener = ({
  connectionString, onListening, onNotification, heartbeatMs = 15_000, timeoutMs = 5000, maxDelayMs = 10_000,
}) => {
  let client = null;
  let delay = 500;
  let retry = null;
  let heartbeat = null;
  let stopped = false;

  // Closing a connection to a host that is gone would wait for it
  const discard = (old) => {
    old.removeAllListeners('notification');
    old.end().catch(() => {});
    setTimeout(() => old.connection.stream.destroy(), 500).unref();
  };

  const lost = (current, error) => {
    if (current !== client || stopped) return;
    client = null;
    clearInterval(heartbeat);
    discard(current);
    if (error) logError('[live] database connection lost:', error);
    retry = setTimeout(connect, delay);
    delay = Math.min(delay * 2, maxDelayMs);
  };

  async function connect() {
    const current = new pg.Client({
      connectionString, connectionTimeoutMillis: timeoutMs, query_timeout: timeoutMs, keepAlive: true,
      application_name: APPLICATION_NAME,
    });
    client = current;
    current.on('error', (error) => lost(current, error));
    current.on('end', () => lost(current, new Error('closed')));
    current.on('notification', ({ payload }) => onNotification(payload));
    try {
      await current.connect();
      await current.query(`listen ${CHANNEL}`);
    } catch (error) {
      lost(current, error);
      return;
    }
    if (current !== client) return;
    delay = 500;
    // A cut network ends no connection by itself
    heartbeat = setInterval(() => current.query('select 1').catch((error) => lost(current, error)), heartbeatMs);
    onListening();
  }

  connect();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      if (client) discard(client);
      client = null;
    },
  };
};
