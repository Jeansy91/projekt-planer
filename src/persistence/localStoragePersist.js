import { saveProjectToLS } from '../utils/localStorage';
import { saveHistory } from '../utils/historyDB';

const DEBOUNCE_MS = 500;

export const createLocalStorageAdapter = (setSaveStatus) => {
  let timer = null;
  let latestState = null;

  const writeNow = () => {
    if (!latestState) return;
    const { projectId, projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history } = latestState;
    try {
      saveProjectToLS(projectId, projectTitle, tasks, teams, { unassignedGroupCollapsed, viewStartDate, weeksShown, density });
    } catch (err) {
      console.error('Saving to localStorage failed:', err);
      setSaveStatus('error');
      return;
    }
    setSaveStatus('idle');
    if (projectId && history) {
      saveHistory(projectId, history).catch(() => {});
    }
  };

  return {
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
