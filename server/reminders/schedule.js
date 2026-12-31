import { logError } from '../log.js';

const FIRST_AFTER_MS = 60_000;
const EVERY_MS = 15 * 60_000;

/**
 * Runs `task` after a minute and then every 15. The next run is planned when the
 * last one has ended, so two never overlap. Returns the function that stops it.
 */
export const schedule = (task) => {
  let stopped = false;
  let timer;
  const run = async () => {
    try {
      await task();
    } catch (error) {
      logError('[reminders] run failed:', error);
    }
    if (!stopped) timer = setTimeout(run, EVERY_MS);
  };
  timer = setTimeout(run, FIRST_AFTER_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};
