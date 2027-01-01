import { createHub } from './hub.js';
import { createListener } from './listener.js';

export const LIVE_PATH = '/api/v1/live';

/** The hub with the connection that feeds it. */
export const createLive = ({ database, connectionString, login, limits, listener }) => {
  const hub = createHub({ database, login, limits });
  const listening = createListener({
    ...listener, connectionString, onListening: hub.onListening, onNotification: hub.onNotification,
  });
  return {
    handleUpgrade: hub.handleUpgrade,
    size: hub.size,
    queued: hub.queued,
    stop: () => {
      listening.stop();
      hub.stop();
    },
  };
};
