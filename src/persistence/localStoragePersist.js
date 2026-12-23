import { saveProjectToLS, hasProjectInLS } from '../data/localStorage';
import { saveHistory } from '../data/historyDB';
import { dropNavigationSeed } from '../utils/navigationSeed';

const DEBOUNCE_MS = 500;

export const createLocalStorageAdapter = (setSaveStatus) => {
  let timer = null;
  let latestState = null;
  // Projects known to be stored: if one is gone, it was deleted elsewhere
  const storedIds = new Set();

  const writeNow = () => {
    if (!latestState) return;
    const { projectId, projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history } = latestState;
    if (storedIds.has(projectId) && !hasProjectInLS(projectId)) {
      setSaveStatus('deleted');
      return;
    }
    try {
      saveProjectToLS(projectId, projectTitle, tasks, teams, { unassignedGroupCollapsed, viewStartDate, weeksShown, density });
    } catch (err) {
      console.error('Saving to localStorage failed:', err);
      setSaveStatus('error');
      return;
    }
    storedIds.add(projectId);
    dropNavigationSeed(projectId);
    setSaveStatus('idle');
    if (projectId && history) {
      saveHistory(projectId, history).catch(() => {});
    }
  };

  return {
    watch(projectId) {
      if (hasProjectInLS(projectId)) storedIds.add(projectId);
    },
    save(state) {
      latestState = state;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { writeNow(); timer = null; }, DEBOUNCE_MS);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; writeNow(); }
    },
    destroy() {
      if (timer) { clearTimeout(timer); timer = null; }
    },
  };
};
