// Undo and Redo of one step on a state others may have changed meanwhile — no React.
//
// A step knows the state before and after its own change. Reverting applies the
// difference, per object and field, to the current state; what no longer holds
// the step's value stays as it is.

import { isReordered, orderItems } from './cloudSyncMerge';
import { collectLanes, fingerprint } from './cloudSyncCore';
import { toLocalMonday } from './dateUtils';
import { compactStagingRow, getStagingTasks, writeStartDates } from './staging';

// Missing and empty values as they come back from storage.
const DEFAULTS = { teamId: null, laneId: null, notes: '', todos: [], dueDate: null, done: false, milestone: false, dependsOn: [] };

const value = (object, key) => {
  const raw = object[key] ?? DEFAULTS[key];
  return fingerprint(key === 'startDate' ? toLocalMonday(raw) : raw);
};
const same = (a, b, key) => value(a, key) === value(b, key);

const byId = (list) => new Map(list.map(x => [x.id, x]));
const normalized = (object) => Object.fromEntries(
  Object.keys({ ...DEFAULTS, ...object }).map(key => [key, value(object, key)]));
const sameList = (a, b) => a.length === b.length && fingerprint(a.map(normalized)) === fingerprint(b.map(normalized));

const changedKeys = (from, to) =>
  Object.keys({ ...from, ...to }).filter(key => key !== 'id' && !same(from, to, key));

const assign = (target, source, keys) => {
  if (keys.length === 0) return target;
  const next = { ...target };
  keys.forEach(key => {
    if (source[key] === undefined) delete next[key];
    else next[key] = source[key];
  });
  return next;
};

// The order of the step counts only if nobody has reordered since.
const orderLike = (current, from, to, items, force) => (
  isReordered(from, to) && (force || !isReordered(from, current))
    ? orderItems(to, current, items)
    : orderItems(current, to, items)
);

/** Objects the step added or removed go or come back; `merge` handles those it changed. */
const applyToList = (current, from, to, merge, force) => {
  const before = byId(from);
  const after = byId(to);
  const items = new Map();
  current.forEach(item => {
    const old = before.get(item.id);
    if (old && !after.has(item.id)) return;
    items.set(item.id, old ? merge(item, old, after.get(item.id)) : item);
  });
  to.forEach(item => {
    if (!before.has(item.id) && !items.has(item.id)) items.set(item.id, item);
  });
  return orderLike(current, from, to, items, force);
};

const PLACEMENT = ['teamId', 'laneId'];
const SCHEDULE = ['startDate', 'duration'];

const inStaging = (task, teams) =>
  !task.laneId && teams.some(t => t.id === task.teamId && t.viewMode === 'swimlane');

// Duration and milestone are reverted separately, but a milestone lasts one week
const oneWeekMilestone = (task) => (task.milestone && task.duration !== 1 ? { ...task, duration: 1 } : task);

const mergeTask = (teams, force) => (current, from, to) => {
  const changed = changedKeys(from, to);
  if (force) return assign(current, to, changed);
  // Team and Lane belong together: both or neither.
  const placed = PLACEMENT.every(key => same(current, from, key))
    && (!to.teamId || teams.some(t => t.id === to.teamId));
  // Start dates in Staging follow the view, not an edit.
  const packed = inStaging(current, teams) && inStaging(from, teams);
  const scheduled = SCHEDULE.filter(key => changed.includes(key))
    .every(key => (key === 'startDate' && packed) || same(current, from, key));
  return oneWeekMilestone(assign(current, to, changed.filter(key => {
    if (PLACEMENT.includes(key) || key === 'position') return placed && (key !== 'position' || same(current, from, key));
    if (SCHEDULE.includes(key)) return scheduled;
    return same(current, from, key);
  })));
};

// `position` is left to Cloud sync; the order of the list is what counts here.
const teamKeys = (from, to) => changedKeys(from, to).filter(key => key !== 'lanes' && key !== 'position');

const laneRows = (teams) => teams.flatMap(t => (t.lanes || []).map(lane => ({ id: lane.id, teamId: t.id, lane })));

const applyToTeams = (current, from, to, force) => {
  const teams = applyToList(current, from, to, (team, old, next) =>
    assign(team, next, teamKeys(old, next).filter(key => force || same(team, old, key))), force);

  const teamIds = new Set(teams.map(t => t.id));
  const before = byId(laneRows(from));
  const after = byId(laneRows(to));
  const rows = new Map();
  laneRows(current).forEach(row => {
    const old = before.get(row.id);
    const next = after.get(row.id);
    if (old && !next) return;
    if (!old) return rows.set(row.id, row);
    const rename = old.lane.name !== next.lane.name && (force || row.lane.name === old.lane.name);
    const move = old.teamId !== next.teamId && (force || row.teamId === old.teamId) && teamIds.has(next.teamId);
    rows.set(row.id, {
      id: row.id,
      teamId: move ? next.teamId : row.teamId,
      lane: rename ? { ...row.lane, name: next.lane.name } : row.lane,
    });
  });
  after.forEach(row => { if (!before.has(row.id) && !rows.has(row.id)) rows.set(row.id, row); });

  const lanesOf = (list, teamId) => list.find(t => t.id === teamId)?.lanes || [];
  return teams.map(team => {
    const items = new Map([...rows.values()].filter(r => r.teamId === team.id).map(r => [r.id, r.lane]));
    const lanes = orderLike(lanesOf(current, team.id), lanesOf(from, team.id), lanesOf(to, team.id), items, force);
    return team.lanes || lanes.length ? { ...team, lanes } : team;
  });
};

// A Task follows its Lane, and nothing refers to a Team or Lane that is gone.
const fixReferences = (teams) => {
  const lanes = collectLanes(teams);
  const teamIds = new Set(teams.map(t => t.id));
  return (task) => {
    const lane = task.laneId ? lanes.get(task.laneId) : null;
    if (lane) return lane.teamId === task.teamId ? task : { ...task, teamId: lane.teamId };
    const teamMissing = !!task.teamId && !teamIds.has(task.teamId);
    if (!teamMissing && !task.laneId) return task;
    return { ...task, ...(teamMissing && { teamId: null }), laneId: null };
  };
};

const rowKey = (row) => fingerprint(row.map(t => [t.id, value(t, 'startDate'), t.duration]));

// A Staging row that changed since the step has been packed anew: keep it
// packed from where it starts now, in the order the step leads to.
const repackStaging = (tasks, teams, current, from, to) => teams
  .filter(team => team.viewMode === 'swimlane')
  .reduce((result, { id }) => {
    const now = getStagingTasks(current, id);
    const old = getStagingTasks(from, id);
    const next = getStagingTasks(to, id);
    if (now.length === 0 || rowKey(old) === rowKey(next) || rowKey(old) === rowKey(now)) return result;
    const row = getStagingTasks(result, id);
    const order = orderLike(now, old, next, byId(row), false);
    return writeStartDates(result, compactStagingRow(order, now[0].startDate));
  }, tasks);

// Collapsing is no part of any step: Teams that are there stay as shown.
export const keepCollapsed = (teams, current) => {
  const shown = byId(current);
  const result = teams.map(team => {
    const now = shown.get(team.id);
    return !now || now.collapsed === team.collapsed ? team : { ...team, collapsed: now.collapsed };
  });
  return result.some((team, i) => team !== teams[i]) ? result : teams;
};

/**
 * Apply the change `from` → `to` to `current`; all three are `{ tasks, teams, title }`.
 * `force` applies it even where `current` has moved on, for the own changes of
 * the user that are not recorded as a step.
 */
export const applyChange = (current, from, to, { force = false } = {}) => {
  const title = to.title != null && from.title !== to.title && (force || current.title === from.title)
    ? to.title
    : current.title;

  // Nobody else has been here: take the state as it is.
  const teamsUntouched = sameList(current.teams, from.teams);
  const tasksUntouched = teamsUntouched && sameList(current.tasks, from.tasks);
  const teams = teamsUntouched ? to.teams : applyToTeams(current.teams, from.teams, to.teams, force);
  let tasks = tasksUntouched
    ? to.tasks
    : applyToList(current.tasks, from.tasks, to.tasks, mergeTask(teams, force), force);

  if (!tasksUntouched) {
    const fixed = tasks.map(fixReferences(teams));
    if (fixed.some((t, i) => t !== tasks[i])) tasks = fixed;
    if (!force) tasks = repackStaging(tasks, teams, current.tasks, from.tasks, to.tasks);
  }

  return { tasks, teams, title };
};
