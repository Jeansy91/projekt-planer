import { extractPlainText } from './notesUtils.js';
import { fingerprint } from './cloudSyncCore.js';
import { toLocalMonday } from './dateUtils.js';

// History entry schema — the single source of truth for what a history entry is.
//
// A History entry records one observable change to the Project. It is shaped so
// it round-trips through the cloud (camelCase here, snake_case in DB), survives
// session boundaries, and can be reverse-applied to reconstruct past state.
//
// Shape:
//   {
//     id: string (uuid),
//     timestamp: string (ISO),
//     userId: string | null,
//     action: 'created' | 'updated' | 'deleted' | 'moved' | 'resized',
//     entityType: 'task' | 'team' | 'lane' | 'project',
//     entityId: string,
//     entityName: string,
//     changes: { [field]: { from, to } } | { _snapshot: {...} } | null,
//   }
//
// `changes._snapshot` is required on 'deleted' entries to make them reversible
// cross-session (`reconstructStateAt` reads it to re-materialize the entity).
// A deleted Lane's snapshot is {id, name, teamId, index}; older entries lack
// `index`. A Lane moved between Teams is recorded as 'deleted' plus 'created'
// with the same id and timestamp.
// `changes.notes` holds plain text in from/to for display and the previous
// stored value in `rawFrom` for reverting; older entries lack `rawFrom`.

export const MAX_HISTORY = 200;

export const TRACKED_TASK_FIELDS = ['title', 'notes', 'color', 'teamId', 'laneId', 'todos', 'dueDate', 'done', 'milestone', 'dependsOn'];
// Older Tasks lack these fields; missing counts as empty.
const EMPTY_VALUES = { todos: [], dueDate: null, done: false, milestone: false, dependsOn: [] };
const TRACKED_TEAM_FIELDS = ['name', 'color', 'icon', 'viewMode'];

// Diff two Project snapshots → raw history entries (no id/timestamp/userId yet).
// Snapshot = { tasks, teams, title }. `projectId` is needed because title
// changes record the Project entity itself.
export const detectChanges = (prev, next, { projectId } = {}) => {
  const entries = [];

  const prevTaskMap = new Map(prev.tasks.map(t => [t.id, t]));
  const nextTaskMap = new Map(next.tasks.map(t => [t.id, t]));
  const prevTeamMap = new Map(prev.teams.map(t => [t.id, t]));
  const nextTeamMap = new Map(next.teams.map(t => [t.id, t]));

  for (const task of next.tasks) {
    if (!prevTaskMap.has(task.id)) {
      entries.push({ action: 'created', entityType: 'task', entityId: task.id, entityName: task.title });
    }
  }

  for (const task of prev.tasks) {
    if (!nextTaskMap.has(task.id)) {
      entries.push({
        action: 'deleted', entityType: 'task', entityId: task.id, entityName: task.title,
        changes: { _snapshot: { id: task.id, title: task.title, startDate: task.startDate, duration: task.duration, color: task.color, teamId: task.teamId, laneId: task.laneId, notes: task.notes, position: task.position, todos: task.todos ?? [], dueDate: task.dueDate ?? null, done: task.done ?? false, milestone: task.milestone ?? false, dependsOn: task.dependsOn ?? [] } },
      });
    }
  }

  for (const nextTask of next.tasks) {
    const prevTask = prevTaskMap.get(nextTask.id);
    if (!prevTask) continue;
    const changes = {};

    if (prevTask.startDate !== nextTask.startDate) {
      changes.startDate = { from: prevTask.startDate, to: nextTask.startDate };
    }
    if (prevTask.duration !== nextTask.duration) {
      changes.duration = { from: prevTask.duration, to: nextTask.duration };
    }
    for (const key of TRACKED_TASK_FIELDS) {
      const from = prevTask[key] ?? EMPTY_VALUES[key] ?? null;
      const to = nextTask[key] ?? EMPTY_VALUES[key] ?? null;
      // By content: todos and dependsOn are arrays and get a new reference on every reload.
      if (from === to || (Array.isArray(from) && fingerprint(from) === fingerprint(to))) continue;
      if (key === 'notes') {
        changes[key] = { from: extractPlainText(from, '\n'), to: extractPlainText(to, '\n'), rawFrom: from ?? '' };
      } else {
        changes[key] = { from, to };
      }
    }

    if (Object.keys(changes).length > 0) {
      const changedKeys = Object.keys(changes);
      const isOnlyPosition = changedKeys.every(k => k === 'startDate' || k === 'duration');
      let action = 'updated';
      if (isOnlyPosition) {
        const hasStart = changedKeys.includes('startDate');
        const hasDuration = changedKeys.includes('duration');
        if (hasDuration) action = 'resized';
        else if (hasStart) action = 'moved';
      }
      // Moves into a swimlane team's "unassigned" lane are not tracked.
      // Imported or older Tasks may lack laneId altogether.
      if (action === 'moved' && !nextTask.laneId && nextTask.teamId !== null) {
        const team = nextTeamMap.get(nextTask.teamId);
        if (team?.viewMode === 'swimlane') continue;
      }
      entries.push({ action, entityType: 'task', entityId: nextTask.id, entityName: nextTask.title, changes });
    }
  }

  for (const team of next.teams) {
    if (!prevTeamMap.has(team.id)) {
      entries.push({ action: 'created', entityType: 'team', entityId: team.id, entityName: team.name });
    }
  }

  for (const team of prev.teams) {
    if (!nextTeamMap.has(team.id)) {
      entries.push({
        action: 'deleted', entityType: 'team', entityId: team.id, entityName: team.name,
        changes: { _snapshot: { id: team.id, name: team.name, color: team.color, icon: team.icon, viewMode: team.viewMode, lanes: team.lanes || [] } },
      });
    }
  }

  for (const nextTeam of next.teams) {
    const prevTeam = prevTeamMap.get(nextTeam.id);
    if (!prevTeam) continue;

    const changes = {};
    for (const key of TRACKED_TEAM_FIELDS) {
      if (prevTeam[key] !== nextTeam[key]) changes[key] = { from: prevTeam[key], to: nextTeam[key] };
    }
    if (Object.keys(changes).length > 0) {
      entries.push({ action: 'updated', entityType: 'team', entityId: nextTeam.id, entityName: nextTeam.name, changes });
    }

    const prevLaneMap = new Map((prevTeam.lanes || []).map(l => [l.id, l]));
    const nextLaneMap = new Map((nextTeam.lanes || []).map(l => [l.id, l]));

    for (const lane of (nextTeam.lanes || [])) {
      if (!prevLaneMap.has(lane.id)) {
        entries.push({ action: 'created', entityType: 'lane', entityId: lane.id, entityName: lane.name });
      }
    }
    for (const lane of (prevTeam.lanes || [])) {
      if (!nextLaneMap.has(lane.id)) {
        entries.push({
          action: 'deleted', entityType: 'lane', entityId: lane.id, entityName: lane.name,
          changes: { _snapshot: { id: lane.id, name: lane.name, teamId: prevTeam.id, index: prevTeam.lanes.indexOf(lane) } },
        });
      }
    }
    for (const nextLane of (nextTeam.lanes || [])) {
      const prevLane = prevLaneMap.get(nextLane.id);
      if (!prevLane || prevLane.name === nextLane.name) continue;
      entries.push({
        action: 'updated', entityType: 'lane', entityId: nextLane.id, entityName: nextLane.name,
        changes: { name: { from: prevLane.name, to: nextLane.name } },
      });
    }
  }

  // Project-title diff. `prev.title === null` means the snapshot was set before
  // a title was known — skip, otherwise the first load would produce a spurious
  // "title changed from null to …" entry.
  if (prev.title !== null && prev.title !== next.title && projectId) {
    entries.push({
      action: 'updated',
      entityType: 'project',
      entityId: projectId,
      entityName: next.title,
      changes: { title: { from: prev.title, to: next.title } },
    });
  }

  return entries;
};

// Assign id/timestamp/userId to raw entries. Pure given `now`.
export const stampEntries = (rawEntries, { userId, now } = {}) => {
  const ts = now ?? new Date().toISOString();
  return rawEntries.map(e => ({
    id: crypto.randomUUID(),
    timestamp: ts,
    userId: userId ?? null,
    ...e,
  }));
};

const normalizeChangeDates = (changes) => {
  if (!changes) return changes;
  const { startDate, _snapshot: snapshot } = changes;
  return {
    ...changes,
    ...(startDate && { startDate: { from: toLocalMonday(startDate.from), to: toLocalMonday(startDate.to) } }),
    ...(snapshot?.startDate && { _snapshot: { ...snapshot, startDate: toLocalMonday(snapshot.startDate) } }),
  };
};

/** Start dates of stored entries, read in the local time zone like those of Tasks (ADR-0005). */
export const normalizeHistoryDates = (entries) =>
  entries.map(entry => (entry.changes ? { ...entry, changes: normalizeChangeDates(entry.changes) } : entry));

// Rewrites every id an entry refers to, for a Project copied under new ids.
export const remapHistoryIds = (entries, mapId, projectId) => {
  const mapRefs = (snapshot) => ({
    ...snapshot,
    id: mapId(snapshot.id),
    ...('teamId' in snapshot && { teamId: mapId(snapshot.teamId) }),
    ...('laneId' in snapshot && { laneId: mapId(snapshot.laneId) }),
    ...(snapshot.dependsOn && { dependsOn: snapshot.dependsOn.map(mapId) }),
    ...(snapshot.lanes && { lanes: snapshot.lanes.map(l => ({ ...l, id: mapId(l.id) })) }),
  });
  return entries.map(entry => {
    let { changes } = entry;
    if (changes) {
      changes = { ...changes };
      for (const key of ['teamId', 'laneId']) {
        if (changes[key]) changes[key] = { from: mapId(changes[key].from), to: mapId(changes[key].to) };
      }
      const { dependsOn } = changes;
      if (dependsOn) changes.dependsOn = { from: dependsOn.from.map(mapId), to: dependsOn.to.map(mapId) };
      if (changes._snapshot) changes._snapshot = mapRefs(changes._snapshot);
    }
    return {
      ...entry,
      id: crypto.randomUUID(),
      entityId: entry.entityType === 'project' ? projectId : mapId(entry.entityId),
      changes,
    };
  });
};

const hasLane = (team, laneId) => (team.lanes || []).some(l => l.id === laneId);

const withoutLane = (teams, laneId) =>
  teams.map(t => (hasLane(t, laneId) ? { ...t, lanes: t.lanes.filter(l => l.id !== laneId) } : t));

const revertLaneEntry = (teams, entry, history) => {
  const isMove = history.some(e =>
    e.entityType === 'lane' && e.entityId === entry.entityId && e.timestamp === entry.timestamp
    && e.action !== entry.action && (e.action === 'created' || e.action === 'deleted'));

  if (entry.action === 'created') {
    // Reverting the 'deleted' half of a move puts the Lane back.
    return isMove ? teams : withoutLane(teams, entry.entityId);
  }

  if (entry.action === 'deleted') {
    const snapshot = entry.changes?._snapshot;
    if (!snapshot) return teams;
    const { teamId, index, ...lane } = snapshot;
    const team = teams.find(t => t.id === teamId);
    if (!team || hasLane(team, lane.id)) return teams;
    if (!isMove && teams.some(t => hasLane(t, lane.id))) return teams;
    return withoutLane(teams, lane.id).map(t => {
      if (t.id !== teamId) return t;
      const lanes = [...(t.lanes || [])];
      lanes.splice(index ?? lanes.length, 0, lane);
      return { ...t, lanes };
    });
  }

  const from = entry.changes?.name?.from;
  return teams.map(t => (hasLane(t, entry.entityId)
    ? { ...t, lanes: t.lanes.map(l => (l.id === entry.entityId ? { ...l, name: from } : l)) }
    : t));
};

// Index of the newest entry recorded together with history[idx]: one action can
// record several, with the same timestamp and user. Their order among each other
// carries no meaning, so restoring to one of them means the state after all.
export const commitStartIndex = (history, idx) => {
  const { timestamp, userId } = history[idx];
  let start = idx;
  while (timestamp && start > 0 && history[start - 1].timestamp === timestamp && history[start - 1].userId === userId) start--;
  return start;
};

// Reconstruct project state at a specific history entry by reverse-applying
// all more recent entries from the current state. Works cross-session because
// it relies only on persisted history entries (not in-memory snapshots).
// `currentSnapshot` = { tasks, teams, title }. Returns the same shape or null.
export const reconstructStateAt = (targetEntryId, history, currentSnapshot) => {
  const targetIdx = history.findIndex(e => e.id === targetEntryId);
  if (targetIdx === -1) return null;

  let tasks = [...currentSnapshot.tasks];
  let teams = [...currentSnapshot.teams];
  let title = currentSnapshot.title ?? null;
  const taskIds = new Set(tasks.map(t => t.id));
  const teamIds = new Set(teams.map(t => t.id));

  const newerCount = commitStartIndex(history, targetIdx);
  for (let i = 0; i < newerCount; i++) {
    const entry = history[i];
    if (entry.entityType === 'task') {
      if (entry.action === 'created') {
        tasks = tasks.filter(t => t.id !== entry.entityId);
        taskIds.delete(entry.entityId);
      } else if (entry.action === 'deleted') {
        const snapshot = entry.changes?._snapshot;
        if (snapshot && !taskIds.has(snapshot.id)) { tasks = [...tasks, snapshot]; taskIds.add(snapshot.id); }
      } else {
        tasks = tasks.map(t => {
          if (t.id !== entry.entityId) return t;
          const reverted = { ...t };
          for (const [field, change] of Object.entries(entry.changes || {})) {
            if (field !== '_snapshot' && change && 'from' in change) reverted[field] = 'rawFrom' in change ? change.rawFrom : change.from;
          }
          return reverted;
        });
      }
    } else if (entry.entityType === 'team') {
      if (entry.action === 'created') {
        teams = teams.filter(t => t.id !== entry.entityId);
        teamIds.delete(entry.entityId);
      } else if (entry.action === 'deleted') {
        const snapshot = entry.changes?._snapshot;
        if (snapshot && !teamIds.has(snapshot.id)) { teams = [...teams, snapshot]; teamIds.add(snapshot.id); }
      } else {
        teams = teams.map(t => {
          if (t.id !== entry.entityId) return t;
          const reverted = { ...t };
          for (const [field, change] of Object.entries(entry.changes || {})) {
            if (field !== '_snapshot' && change && 'from' in change) reverted[field] = change.from;
          }
          return reverted;
        });
      }
    } else if (entry.entityType === 'lane') {
      teams = revertLaneEntry(teams, entry, history);
    } else if (entry.entityType === 'project' && entry.action === 'updated') {
      const from = entry.changes?.title?.from;
      if (from !== undefined) title = from;
    }
  }

  // E.g. the Team of a deleted Lane could not be restored.
  const laneIds = new Set(teams.flatMap(t => (t.lanes || []).map(l => l.id)));
  tasks = tasks.map(t => (t.laneId && !laneIds.has(t.laneId) ? { ...t, laneId: null } : t));

  return { tasks, teams, title };
};
