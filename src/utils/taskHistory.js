import { detectChanges, stampEntries } from './historyCore';
import { loadHistory, saveHistory } from './historyDB';

const MAX_HISTORY = 200;

/** History entries for one Task changed outside the project view. `before` is null for a new Task. */
export const taskHistoryEntries = (before, after, userId) =>
  stampEntries(
    detectChanges(
      { tasks: before ? [before] : [], teams: [], title: null },
      { tasks: [after], teams: [], title: null },
    ),
    { userId },
  );

export const appendLocalHistory = async (projectId, entries) => {
  if (!entries.length) return;
  const history = await loadHistory(projectId);
  await saveHistory(projectId, [...entries, ...history].slice(0, MAX_HISTORY));
};
