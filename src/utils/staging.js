// Staging utils — operations on the **Staging** row (per-team row below the lanes of a
// swimlane team). See docs/glossary.md → "Staging".

import { addDays } from './dateUtils';

/** Tasks in a team's staging row (no lane assigned), sorted by startDate ascending. */
export const getStagingTasks = (tasks, teamId) =>
  tasks
    .filter(t => t.teamId === teamId && !t.laneId)
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate));

/**
 * Compact staging row tasks: pack them contiguously starting at anchorDate.
 * @param {Array} stagingTasks - tasks sorted by startDate (ascending)
 * @param {Date|string} anchorDate - leftmost position (viewStartDate)
 * @returns {Array} tasks with recomputed startDate values
 */
export const compactStagingRow = (stagingTasks, anchorDate) => {
  if (!stagingTasks || stagingTasks.length === 0) return [];
  // Calendar weeks, not milliseconds: those drift across a DST change
  let cursor = new Date(anchorDate);
  return stagingTasks.map(task => {
    const startDate = cursor.toISOString();
    cursor = addDays(cursor, task.duration * 7);
    return { ...task, startDate };
  });
};

/**
 * Write the start dates of a compacted row back into the task list. Unchanged
 * Tasks keep their identity, and so does the list if nothing moved: App relies
 * on that to avoid a render loop.
 */
export const writeStartDates = (tasks, row) => {
  const startDates = new Map(row.map(t => [t.id, t.startDate]));
  let changed = false;
  const next = tasks.map(t => {
    if (!startDates.has(t.id) || startDates.get(t.id) === t.startDate) return t;
    changed = true;
    return { ...t, startDate: startDates.get(t.id) };
  });
  return changed ? next : tasks;
};

/** Compact a team's staging row from anchorDate, by default from its first Task. */
export const compactTeamStaging = (tasks, teamId, anchorDate) => {
  const row = getStagingTasks(tasks, teamId);
  if (row.length === 0) return tasks;
  return writeStartDates(tasks, compactStagingRow(row, anchorDate ?? row[0].startDate));
};

const swimlaneIds = (teams) => teams.filter(t => t.viewMode === 'swimlane').map(t => t.id);

/** Compact the Staging rows of all swimlane Teams from anchorDate. */
export const packStagingRows = (tasks, teams, anchorDate) =>
  swimlaneIds(teams).reduce((next, teamId) => compactTeamStaging(next, teamId, anchorDate), tasks);

/**
 * Staging start dates follow the View of each user (ADR 0002), so only the order
 * of a row counts. A row in the order of `stored`, with nothing new in it, gets
 * the stored start dates back.
 */
export const keepStoredStagingDates = (stored, tasks, teams) =>
  swimlaneIds(teams).reduce((next, teamId) => {
    const row = getStagingTasks(next, teamId);
    const ids = new Set(row.map(t => t.id));
    const known = getStagingTasks(stored, teamId).filter(t => ids.has(t.id));
    const kept = known.length === row.length && known.every((t, i) => t.id === row[i].id);
    return kept ? writeStartDates(next, known) : next;
  }, tasks);
