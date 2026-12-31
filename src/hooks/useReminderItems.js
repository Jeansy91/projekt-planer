import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadMyTasks } from '../data/loadMyTasks';
import { parseDateKey, toDateKey } from '../utils/dateUtils';
import { upcomingGroups } from '../utils/upcomingItems';

const RELOAD_INTERVAL_MS = 10 * 60 * 1000;

/** Upcoming entries for the bell. `userId` is null when nobody is signed in. */
export const useReminderItems = ({ userId, isCloudAvailable, isReady, enabled, pathname }) => {
  // The list belongs to the user it was loaded for
  const [list, setList] = useState({ userId: undefined, items: [], failed: false });
  const [todayKey, setTodayKey] = useState(() => toDateKey(new Date()));
  const loadRun = useRef(0);

  const reload = useCallback(async () => {
    // Also outdates a load that was started for another user
    const run = ++loadRun.current;
    if (!isReady || !enabled) return;
    let loaded = null;
    try {
      loaded = await loadMyTasks(userId && isCloudAvailable ? userId : null);
    } catch (error) {
      console.error('Loading reminders failed:', error);
    }
    if (run !== loadRun.current) return;
    setTodayKey(toDateKey(new Date()));
    setList(previous => {
      const kept = previous.userId === userId ? previous.items : [];
      if (!loaded) return { userId, items: kept, failed: true };
      // Without the cloud, its last known tasks stay
      const cloudMissing = loaded.cloudFailed || Boolean(userId && !isCloudAvailable);
      const keptCloud = cloudMissing ? kept.filter(item => item.source === 'cloud' || item.source === 'personal-cloud') : [];
      return { userId, items: [...keptCloud, ...loaded.items], failed: loaded.failed || cloudMissing };
    });
  }, [userId, isCloudAvailable, isReady, enabled]);

  useEffect(() => { reload(); }, [reload, pathname]);

  useEffect(() => {
    if (!enabled) return undefined;
    window.addEventListener('focus', reload);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, RELOAD_INTERVAL_MS);
    return () => {
      window.removeEventListener('focus', reload);
      clearInterval(timer);
    };
  }, [reload, enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => {
      setTodayKey(toDateKey(new Date()));
      reload();
    }, midnight - now + 1000);
    return () => clearTimeout(timer);
  }, [todayKey, reload, enabled]);

  const isOwn = list.userId === userId;
  const groups = useMemo(
    () => upcomingGroups(isOwn ? list.items : [], parseDateKey(todayKey)),
    [isOwn, list.items, todayKey],
  );

  return { groups, loadFailed: isOwn && list.failed, reload };
};
