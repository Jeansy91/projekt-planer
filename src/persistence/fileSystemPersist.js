import { fingerprint } from '../utils/cloudSyncCore';
import { compactTeamStaging } from '../utils/staging';

const DEBOUNCE_MS = 1000;

// Per-user View (ADR-0002) is not taken over from an opened file
const VIEW_KEYS = ['viewStartDate', 'weeksShown', 'density', 'unassignedGroupCollapsed'];
const STAGING_ANCHOR = '2000-01-03T00:00:00.000Z';

// What a user can change. Staging dates follow the View on their own, only their
// order counts. Density arrives from the user settings at any time.
const changeKey = ({ projectTitle, tasks, teams, history, unassignedGroupCollapsed, viewStartDate, weeksShown }, includeHistory) =>
  fingerprint({
    projectTitle,
    teams,
    tasks: teams
      .filter(team => team.viewMode === 'swimlane')
      .reduce((next, team) => compactTeamStaging(next, team.id, STAGING_ANCHOR), tasks),
    history: includeHistory ? history : null,
    unassignedGroupCollapsed,
    viewStartDate,
    weeksShown,
  });

// `opened` = { content, state }: what an existing file held and the state loaded from it.
export const createFileSystemAdapter = (fileHandle, setSaveStatus, includeHistory = false, opened = null) => {
  // Opening alone must not write the file; set until the first change
  let unchangedKey = opened && changeKey(opened.state, includeHistory);
  let timer = null;
  let latestState = null;
  let latestWrite = 0;

  const writeNow = async () => {
    if (!latestState || !fileHandle) return;
    const { projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history } = latestState;
    // A slow write may settle after a newer one, whose result then counts
    const write = ++latestWrite;
    // A failed save stays reported until a later one succeeds
    setSaveStatus(prev => (prev === 'error' ? prev : 'saving'));
    try {
      const payload = { projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density };
      // The file keeps its own View values until the View is changed here
      for (const key of VIEW_KEYS) {
        if (opened && key in opened.content && latestState[key] === opened.state[key]) payload[key] = opened.content[key];
      }
      if (includeHistory && history) {
        payload.history = history;
      }
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
      if (write !== latestWrite) return;
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus(prev => (prev === 'saved' ? 'idle' : prev)), 2000);
    } catch {
      if (write === latestWrite) setSaveStatus('error');
    }
  };

  return {
    save(state) {
      if (unchangedKey) {
        if (changeKey(state, includeHistory) === unchangedKey) return;
        unchangedKey = null;
      }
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
