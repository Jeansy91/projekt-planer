import { fromDbTask, toDbTask, toDbTeam } from '../data/supabaseMappers';
import { createPendingFlushRegistry } from './pendingFlushRegistry';
import {
  BULK_DELETE_MIN, BULK_DELETE_RATIO, collectLanes, diffTasks, diffTeamsAndLanes, fingerprint,
  isSuspiciousBulkDelete, laneRemovals, stripLanesAndCollapsed,
} from './cloudSyncCore';
import {
  applyLaneChange, applyToSnapshot, dropMissingReferences, isReordered, mergeRemote, mergeTasks, mergeTeams,
  placeByPosition,
} from './cloudSyncMerge';
import { keepStoredStagingDates, packStagingRows } from './staging';

// Cloud sync coordinator — pure JS implementation of Cloud sync.
//
// Owns per-kind baselines, the Pending flush registry, debounce timers,
// in-flight promise gates, and cross-kind flush ordering (Teams flush before
// Tasks so foreign keys resolve). The useCloudSync hook is a thin React
// binding around it. See docs/glossary.md → "Cloud sync coordinator".
//
// Construction:
//   createCloudSyncCoordinator({ sbProject, mutators, suppressDetection, onSaveResult, canWrite, stagingAnchor })
//
// `canWrite()` is false for viewers: nothing they did not change is sent again.
//
// `stagingAnchor()` is where the View of this user starts: Staging rows are packed
// from there, so their start dates are compared by order only.
//
// `onSaveResult(allSaved)` is called after each flush; `allSaved` is false while
// the latest flush of any kind has failed.
//
// Leaving a project (another id, or `dispose()`) sends its unsaved changes;
// `flushNow()` sends them without leaving, for a closing tab.
//
// `mutators` are React-setter-shaped functional updaters supplied by the hook:
//   { applyTasks(fn), applyTeams(fn), applyTitle(value) }
//
// Lane is its own registry kind (for Echo filtering) but lane events are
// routed through the Team policy, since Lanes are children of Teams.

const TASK_DEBOUNCE = 150;
const TASK_MAX_WAIT = 1500;
const TITLE_DEBOUNCE = 500;
const RESYNC_TIMEOUT = 15_000;
// Echoes of writes made before a Resync have arrived by then or never will.
const ECHO_GRACE = 5000;

const normalizeTask = (task) => fromDbTask(toDbTask(task));
const normalizeTeam = (team) => {
  const { name, color, icon, view_mode: viewMode } = toDbTeam(team);
  return { name, color, icon, viewMode };
};

// Whether a baseline entry is still the one a flush was computed against. If
// not, a remote event has replaced it meanwhile and must not be overwritten.
const unchanged = (now, before) => fingerprint(now) === fingerprint(before);
const teamRow = (team) => team && stripLanesAndCollapsed(team);
const laneRow = (lane) => lane && { name: lane.name, teamId: lane.teamId };

// The items both lists have, in the order of `order`; the others stay put.
const inOrderOf = (list, order) => {
  const rank = new Map(order.map((x, i) => [x.id, i]));
  const ordered = list.filter(x => rank.has(x.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
  return list.map(x => (rank.has(x.id) ? ordered.shift() : x));
};

// StrictMode runs an updater twice; its bookkeeping must happen only once.
const once = (update) => {
  const results = new WeakMap();
  return (prev) => {
    if (!results.has(prev)) results.set(prev, update(prev));
    return results.get(prev);
  };
};

const withRetry = async (fn) => {
  try { await fn(); return true; }
  catch (err) {
    console.warn('[CloudSync] Op failed, retrying:', err.message);
    try { await fn(); return true; }
    catch (retryErr) {
      console.error('[CloudSync] Retry failed:', retryErr.message);
      return false;
    }
  }
};

// Cloud sync of one project. Once left it only sends what is still unsaved.
const createProjectSync = ({
  sbProject, mutators, suppressDetection, onSaveResult, canWrite, stagingAnchor, projectId, initialTitle,
}) => {
  const registry = createPendingFlushRegistry();
  // Per object what was last sent, taken over field by field from remote events
  // since then. A local field that differs holds a change not sent yet. `null`
  // marks an object others deleted. Without an entry the baseline counts.
  const sentState = new Map();

  // Baselines — last DB-confirmed state per kind. null = not yet initialized.
  const baselines = { task: null, team: null, title: initialTitle };

  // Nothing of the state outside this module is touched once the project is left.
  let left = false;
  // Kept for leaving: by then `canWrite` may already answer for the next project.
  let writable = true;
  const mayWrite = () => (left ? writable : canWrite());

  // Cross-kind flush coordination.
  const inFlight = { task: null, team: null, title: null };
  const timers = { taskDebounce: null, taskMaxWait: null, titleDebounce: null };

  // The running Resync. Flushes wait for it, so the server snapshot cannot
  // miss a write of this client; remote events are collected to be re-applied.
  let resyncRun = null;

  // Writes the baseline cannot express: after a partial failure the order of
  // Teams or the position of a Lane in the DB may differ from it.
  let orderDirty = false;
  const staleLanes = new Set();
  // The position of each Team in the DB. Local Teams may have none or an old one.
  const positions = new Map();
  const notePositions = (teams) => teams.forEach(t => {
    if (t.position != null) positions.set(t.id, t.position);
  });
  const placeTeam = (teams, team, position) => placeByPosition(
    teams.map(t => ({ id: t.id, position: positions.get(t.id), team: t })),
    { id: team.id, position, team },
  ).map(entry => entry.team);

  // Save results per kind. Flushes of one kind can overlap, so only the
  // latest one counts.
  const failing = new Set();
  const latestFlush = { task: 0, team: 0, title: 0 };
  const trackSave = (kind) => {
    const flush = ++latestFlush[kind];
    return (ok) => {
      if (flush !== latestFlush[kind] || left) return;
      if (ok) failing.delete(kind);
      else failing.add(kind);
      onSaveResult?.(failing.size === 0);
    };
  };

  // ─── Bulk delete guard ──────────────────────────────────────────────

  // Refused deletions, one entry per state change that was suspicious. Each
  // stays refused until most of what it took is back in the local state.
  let refused = [];

  const guardBulkDelete = (prev, current) => {
    const diff = diffTeamsAndLanes(prev, current);
    const ids = (list) => list.map(x => x.id);
    if (isSuspiciousBulkDelete({ ...diff, removedLanes: [] }, prev)) {
      refused.push({ kind: 'teams', total: prev.length, teams: ids(diff.removedTeams), lanes: ids(diff.removedLanes) });
    } else if (isSuspiciousBulkDelete(diff, prev)) {
      // Not the Teams, so the Lanes. Those of removed Teams go with their Team.
      const { removed, total } = laneRemovals(diff, prev);
      const owners = new Map(removed.map(l => [l.id, l.teamId]));
      refused.push({ kind: 'lanes', total, teams: [], lanes: ids(removed), owners });
    }
    if (isSuspiciousBulkDelete(diff, prev)) {
      console.warn('[CloudSync] Refusing suspicious bulk delete:',
        { removedTeams: diff.removedTeams.length, removedLanes: diff.removedLanes.length });
    }

    const teams = new Set(ids(current));
    const lanes = collectLanes(current);
    refused = refused
      .map(r => ({ ...r, teams: r.teams.filter(id => !teams.has(id)), lanes: r.lanes.filter(id => !lanes.has(id)) }))
      .filter(r => r[r.kind].length >= BULK_DELETE_MIN && r[r.kind].length / r.total >= BULK_DELETE_RATIO);
  };

  const refusedIds = () => {
    const teams = new Set(refused.flatMap(r => r.teams));
    const local = new Set(latest.team?.map(t => t.id));
    // As in laneRemovals: Lanes go with a Team that is deleted, unless that
    // delete is refused itself. The other Lanes of the entry stay refused.
    const goesWithTeam = (owner) => owner !== undefined && !local.has(owner) && !teams.has(owner);
    return {
      teams,
      lanes: new Set(refused.flatMap(r => r.lanes.filter(id => !goesWithTeam(r.owners?.get(id))))),
    };
  };

  // A Task change that belongs to a refused delete: the Task is gone or moved
  // away from a Team or Lane whose removal is not sent.
  const isHeld = (held, before, task) => !!before && (
    (held.teams.has(before.teamId) && task?.teamId !== before.teamId)
    || (held.lanes.has(before.laneId) && task?.laneId !== before.laneId));

  // ─── Staging rows ───────────────────────────────────────────────────

  // The local Tasks as far as they differ from the DB, and as shown in this View.
  const asStored = (tasks, stored = baselines.task, teams = latest.team) =>
    (stored && teams ? keepStoredStagingDates(stored, tasks, teams) : tasks);
  const asShown = (tasks) => (latest.team ? packStagingRows(tasks, latest.team, stagingAnchor?.()) : tasks);

  // ─── Pending flushes ────────────────────────────────────────────────

  // Register a write before it is sent. The returned function settles it.
  const expect = (kind, id, payload) => {
    registry.add(kind, id, payload);
    const key = kind === 'title' ? 'title:' : `${kind}:${id}`;
    if (payload !== null) sentState.set(key, payload);
    else sentState.delete(key);
    return (ok) => {
      // Still expected after success: the Echo arrives later.
      if (!ok) registry.clearIfMatches(kind, id, payload);
      if (payload !== null && sentState.get(key) === payload) sentState.delete(key);
    };
  };

  // Whether an event is to be applied, and whether it is an own Echo that is
  // only applied because a remote event overtook it.
  const receive = (kind, id, payload) => {
    const echo = registry.take(kind, id, payload);
    if (!echo) {
      registry.overtake(kind, id);
      return { own: false };
    }
    return echo.overtaken && echo.last ? { own: true } : null;
  };

  // Ids of Teams and Lanes that left the local state. The DB clears references
  // to them one cascade after another, so a Task event may still name one.
  const gone = new Set();
  const noteGone = (prev, current) => {
    const ids = (teams) => [...teams.map(t => t.id), ...collectLanes(teams).keys()];
    ids(prev).forEach(id => gone.add(id));
    ids(current).forEach(id => gone.delete(id));
  };

  // ─── Flush (local → DB) ─────────────────────────────────────────────

  // Where each Team goes while the order is as in the DB: known ones keep their
  // position, new ones follow their neighbor. Deletes leave gaps, so the index
  // may be taken. Null if that does not give the local order.
  const freePositions = (teams) => {
    let last = -1;
    const result = teams.map(t => (last = positions.get(t.id) ?? last + 1));
    return result.every((p, i) => i === 0 || p > result[i - 1]) ? result : null;
  };

  // Latest known local state per kind — captured at noteLocalChange time so
  // the debounced/awaited flush sees the freshest values without React refs.
  const latest = { task: null, team: null, title: null };

  // One flush per kind at a time, so each diff sees what the previous one wrote.
  const enqueue = (kind, run) => {
    const prior = inFlight[kind];
    const next = (prior ? prior.then(run) : run())
      .catch(err => console.error('[CloudSync] Flush failed:', err.message))
      .finally(() => { if (inFlight[kind] === next) inFlight[kind] = null; });
    inFlight[kind] = next;
  };

  const settle = (kind) => {
    if (failing.delete(kind) && !left) onSaveResult?.(failing.size === 0);
  };

  // The baseline advances per successful operation, so that undoing a change
  // after a partial failure still removes the part that was saved.
  const flushTasks = async () => {
    if (resyncRun) return;
    const synced = baselines.task;
    if (!synced || !latest.task || synced === latest.task) return;
    const current = asStored(latest.task);

    const diff = diffTasks(synced, current);
    const held = refusedIds();
    const old = new Map(synced.map(t => [t.id, t]));
    const upserts = [...diff.added, ...diff.updated.filter(t => !isHeld(held, old.get(t.id), t))];
    const removals = diff.removed.filter(t => !isHeld(held, t));
    if (!upserts.length && !removals.length) {
      if (!diff.updated.length && !diff.removed.length) baselines.task = current;
      settle('task');
      return;
    }

    const report = trackSave('task');
    const write = async (id, payload, op) => {
      const done = expect('task', id, payload);
      const ok = await withRetry(op);
      done(ok);
      return ok;
    };
    const [upserted, removed] = await Promise.all([
      Promise.all(upserts.map(t => write(t.id, t, () => sbProject.upsertTask(t, projectId)))),
      Promise.all(removals.map(t => write(t.id, null, () => sbProject.removeTask(t.id)))),
    ]);
    report([...upserted, ...removed].every(Boolean));

    const before = new Map(synced.map(t => [t.id, t]));
    const next = new Map(baselines.task.map(t => [t.id, t]));
    upserts.forEach((t, i) => {
      if (upserted[i] && unchanged(next.get(t.id), before.get(t.id))) next.set(t.id, t);
    });
    removals.forEach((t, i) => {
      if (removed[i] && unchanged(next.get(t.id), t)) next.delete(t.id);
    });
    baselines.task = [...next.values()];
  };

  // Deleting a Team or Lane clears the reference on its Tasks in the DB. Mirror
  // that in the Task baseline, so that bringing them back writes the Tasks again.
  const clearTaskReferences = (teamIds, laneIds) => {
    if (!baselines.task || (!teamIds.size && !laneIds.size)) return;
    const local = new Map((latest.task || []).map(t => [t.id, t]));
    const localTeamIds = new Set(latest.team.map(t => t.id));
    const localLaneIds = new Set(collectLanes(latest.team).keys());
    const clear = (task, key, deleted, existing) =>
      deleted.has(task[key]) && (local.get(task.id)?.[key] !== task[key] || existing.has(task[key]));
    baselines.task = baselines.task.map(t => {
      const teamGone = clear(t, 'teamId', teamIds, localTeamIds);
      const laneGone = clear(t, 'laneId', laneIds, localLaneIds);
      return teamGone || laneGone
        ? { ...t, ...(teamGone && { teamId: null }), ...(laneGone && { laneId: null }) }
        : t;
    });
  };

  const advanceTeamBaseline = (prev, next, { removedTeams, teams, lanesRemoved, lanes }) => {
    let base = baselines.team;
    const find = (list, id) => list.find(t => t.id === id);

    removedTeams.forEach(([team, ok]) => {
      if (ok && unchanged(teamRow(find(base, team.id)), teamRow(team))) base = base.filter(t => t.id !== team.id);
    });
    teams.forEach(([team, ok]) => {
      const now = find(base, team.id);
      if (!ok || !unchanged(teamRow(now), teamRow(find(prev, team.id)))) return;
      base = now
        ? base.map(t => t.id === team.id ? { ...team, lanes: t.lanes } : t)
        : [...base, { ...team, lanes: [] }];
    });
    if (!orderDirty) base = inOrderOf(base, next);

    const before = collectLanes(prev);
    const rows = collectLanes(base);
    const still = (id) => unchanged(laneRow(rows.get(id)), laneRow(before.get(id)));
    lanesRemoved.forEach(([lane, ok]) => { if (ok && still(lane.id)) rows.delete(lane.id); });
    const written = new Set();
    lanes.forEach(([lane, ok]) => {
      if (!ok || !still(lane.id)) return;
      rows.set(lane.id, lane);
      written.add(lane.id);
    });

    baselines.team = base.map(t => ({
      ...t,
      lanes: [...rows.values()]
        .filter(l => l.teamId === t.id)
        // A just written Lane goes before one still recorded at the same position.
        .sort((a, b) => a.position - b.position || written.has(b.id) - written.has(a.id))
        .map(({ id, name }) => ({ id, name })),
    }));
  };

  const flushTeams = async () => {
    if (resyncRun) return;
    const prev = baselines.team;
    const current = latest.team;
    if (!prev || !current) return;
    const diff = diffTeamsAndLanes(prev, current);
    const held = refusedIds();
    const teamsToRemove = diff.removedTeams.filter(t => !held.teams.has(t.id));
    const lanesToRemove = diff.removedLanes.filter(l => !held.lanes.has(l.id));
    const heldBack = teamsToRemove.length < diff.removedTeams.length
      || lanesToRemove.length < diff.removedLanes.length;
    const free = freePositions(current);
    const reorder = diff.reordered || orderDirty
      || (!free && diff.addedTeams.length + diff.updatedTeams.length > 0);
    const positionOf = (team) => (reorder ? current.indexOf(team) : free[current.indexOf(team)]);
    const teamWrites = reorder ? current : [...diff.addedTeams, ...diff.updatedTeams];
    const changedLanes = [...diff.addedLanes, ...diff.updatedLanes];
    const changedLaneIds = new Set(changedLanes.map(l => l.id));
    const laneWrites = [
      ...changedLanes,
      ...[...collectLanes(current).values()].filter(l => staleLanes.has(l.id) && !changedLaneIds.has(l.id)),
    ];

    if (!teamWrites.length && !laneWrites.length && !teamsToRemove.length && !lanesToRemove.length) {
      // Nothing of a refused delete is saved, and the user has to know.
      if (heldBack) {
        trackSave('team')(false);
        return;
      }
      baselines.team = current;
      staleLanes.clear();
      settle('team');
      return;
    }

    const report = trackSave('team');
    const send = (kind, items, payload, op) => Promise.all(items.map(async item => {
      const done = expect(kind, item.id, payload(item));
      const ok = await withRetry(() => op(item));
      done(ok);
      return [item, ok];
    }));
    const removal = () => null;
    const [teams, removedTeams, lanes, lanesRemoved] = await Promise.all([
      send('team', teamWrites, t => ({ ...t, position: positionOf(t) }),
        t => sbProject.upsertTeam(t, projectId, positionOf(t))),
      send('team', teamsToRemove, removal, t => sbProject.removeTeam(t.id)),
      send('lane', laneWrites, l => l, l => sbProject.upsertLane(l, l.teamId, l.position)),
      send('lane', lanesToRemove, removal, l => sbProject.removeLane(l.id)),
    ]);
    report(!heldBack && [...teams, ...removedTeams, ...lanes, ...lanesRemoved].every(([, ok]) => ok));

    teams.forEach(([team, ok]) => { if (ok) positions.set(team.id, positionOf(team)); });
    if (reorder) orderDirty = !teams.every(([, ok]) => ok);
    lanes.forEach(([lane, ok]) => (ok ? staleLanes.delete(lane.id) : staleLanes.add(lane.id)));
    advanceTeamBaseline(prev, current, { removedTeams, teams, lanesRemoved, lanes });
    const succeeded = (results) => new Set(results.filter(([, ok]) => ok).map(([item]) => item.id));
    clearTaskReferences(succeeded(removedTeams), succeeded(lanesRemoved));
  };

  const flushTitle = async () => {
    if (resyncRun) return;
    const title = latest.title;
    if (title === null || baselines.title === null) return;
    const before = baselines.title;
    if (title === before) {
      settle('title');
      return;
    }
    const report = trackSave('title');
    const done = expect('title', projectId, title);
    const ok = await withRetry(() => sbProject.updateProjectSettings(projectId, { title }));
    done(ok);
    report(ok);
    if (ok && baselines.title === before) baselines.title = title;
    // Changed again while this one was running.
    if (latest.title !== title) scheduleTitleFlush();
  };

  const runTaskFlush = async () => {
    // Cross-kind ordering: Teams flush before Tasks so FKs resolve. Teams that
    // failed to save go first as well.
    if (mayWrite()) enqueue('team', flushTeams);
    if (inFlight.team) await inFlight.team;
    enqueue('task', flushTasks);
    await inFlight.task;
  };

  const scheduleTaskFlush = () => {
    if (left) return;
    if (timers.taskDebounce) clearTimeout(timers.taskDebounce);
    timers.taskDebounce = setTimeout(async () => {
      if (timers.taskMaxWait) { clearTimeout(timers.taskMaxWait); timers.taskMaxWait = null; }
      timers.taskDebounce = null;
      await runTaskFlush();
    }, TASK_DEBOUNCE);

    if (!timers.taskMaxWait) {
      timers.taskMaxWait = setTimeout(async () => {
        timers.taskMaxWait = null;
        if (timers.taskDebounce) { clearTimeout(timers.taskDebounce); timers.taskDebounce = null; }
        await runTaskFlush();
      }, TASK_MAX_WAIT);
    }
  };

  const scheduleTitleFlush = () => {
    if (left) return;
    if (timers.titleDebounce) clearTimeout(timers.titleDebounce);
    timers.titleDebounce = setTimeout(() => {
      timers.titleDebounce = null;
      // A running title flush schedules the next one itself.
      if (!inFlight.title) enqueue('title', flushTitle);
    }, TITLE_DEBOUNCE);
  };

  // ─── noteLocalChange — diff watcher entry point ─────────────────────

  const noteLocalChange = (kind, current) => {
    if (kind === 'team' && latest.team) {
      guardBulkDelete(latest.team, current);
      noteGone(latest.team, current);
    }
    latest[kind] = current;
    writable = canWrite();

    if (baselines[kind] === null) {
      // First seen — initialize baseline without flushing.
      baselines[kind] = current;
      if (kind === 'team') notePositions(current);
      return;
    }

    if (kind === 'team') enqueue('team', flushTeams);
    if (kind === 'title' && current !== baselines.title) scheduleTitleFlush();
    // A change of any kind also sends what failed to save before. Only changes
    // and a Resync do so, never a failed flush itself.
    if (kind === 'task' || canWrite()) scheduleTaskFlush();
    if (kind !== 'title' && canWrite()) retryTitle();
  };

  const retryTitle = () => {
    const pending = latest.title !== null && latest.title !== baselines.title;
    if ((pending || failing.has('title')) && !timers.titleDebounce) scheduleTitleFlush();
  };

  // ─── Receive (DB → local) ───────────────────────────────────────────

  // The state an event leads to counts as seen before React reports it.
  const keepLatest = (kind, next) => {
    if (latest[kind] !== null) latest[kind] = next;
    return next;
  };

  // Task policy.
  const applyTaskEvent = ({ eventType, task, oldId }) => {
    const id = eventType === 'DELETE' ? oldId : task?.id;
    if (!id) return;
    const echo = receive('task', id, eventType === 'DELETE' ? null : task);
    if (!echo) return;
    const key = `task:${id}`;

    suppressDetection?.();
    mutators.applyTasks(once(prev => {
      const local = asStored(prev);
      const existing = local.find(t => t.id === id);
      const base = baselines.task?.find(t => t.id === id);
      if (eventType === 'DELETE') {
        // The own delete, but the Task has been restored since.
        if (echo.own && existing && !base) return prev;
        sentState.set(key, null);
        if (baselines.task) baselines.task = baselines.task.filter(t => t.id !== id);
        return keepLatest('task', asShown(local.filter(t => t.id !== id)));
      }

      let next = local;
      if (existing) {
        const merged = mergeRemote({
          local: existing, sent: sentState.get(key) ?? base, server: base, remote: task, normalize: normalizeTask,
        });
        sentState.set(key, merged.sent);
        const row = { ...merged.next };
        ['teamId', 'laneId'].forEach(ref => { if (gone.has(row[ref])) row[ref] = existing[ref]; });
        next = local.map(t => (t.id === id ? row : t));
      } else if (eventType === 'INSERT' && (!base || sentState.get(key) === null)) {
        // Missing locally but known to the DB means it was deleted here.
        sentState.delete(key);
        next = [...local, task];
      }
      if (baselines.task) {
        if (base) baselines.task = baselines.task.map(t => (t.id === id ? { ...t, ...task } : t));
        else if (eventType === 'INSERT') baselines.task = [...baselines.task, task];
      }
      return keepLatest('task', next === local ? prev : asShown(next));
    }));
  };

  // Team policy — handles Team events AND Lane events (Lanes are children).
  const applyTeamEvent = ({ eventType, team, oldId }) => {
    const id = eventType === 'DELETE' ? oldId : team?.id;
    if (!id) return;
    const echo = receive('team', id, eventType === 'DELETE' ? null : team);
    if (!echo) return;
    const key = `team:${id}`;

    suppressDetection?.();
    // A row that stops being Staging goes back to the stored dates, or the ones of
    // this View would be saved.
    const staging = !echo.own && (eventType === 'DELETE' || team.viewMode !== 'swimlane')
      && latest.team?.find(t => t.id === id && t.viewMode === 'swimlane');
    if (staging) {
      const stored = baselines.task;
      mutators.applyTasks(once(prev => keepLatest('task', asStored(prev, stored, [staging]))));
    }
    mutators.applyTeams(once(prev => {
      const existing = prev.find(t => t.id === id);
      const base = baselines.team?.find(t => t.id === id);
      if (eventType === 'DELETE') {
        if (echo.own && existing && !base) return prev;
        sentState.set(key, null);
        if (baselines.team) baselines.team = baselines.team.filter(t => t.id !== id);
        return keepLatest('team', prev.filter(t => t.id !== id));
      }

      const inserted = eventType === 'INSERT' && !existing && (!base || sentState.get(key) === null);
      const moved = team.position !== positions.get(id);
      // A local order that is not saved yet stays.
      const unsavedOrder = orderDirty || (!!baselines.team && isReordered(baselines.team, prev));
      positions.set(id, team.position);

      // `collapsed` is per user, the column of the Team does not hold it.
      const { collapsed: _collapsed, lanes: _lanes, position, ...fields } = team;
      let next = prev;
      if (inserted) {
        sentState.delete(key);
        next = placeTeam([...prev, { ...team, lanes: [] }], { ...team, lanes: [] }, position);
      } else if (existing) {
        const merged = mergeRemote({
          local: existing, sent: sentState.get(key) ?? base, server: base, remote: fields, normalize: normalizeTeam,
        });
        sentState.set(key, merged.sent);
        const row = { ...merged.next, position };
        next = prev.map(t => (t.id === id ? row : t));
        if (moved && !unsavedOrder) next = placeTeam(next, row, position);
      }

      if (baselines.team && (base || eventType === 'INSERT')) {
        const row = base ? { ...base, ...fields, position } : { ...team, lanes: [] };
        const list = base
          ? baselines.team.map(t => (t.id === id ? row : t))
          : [...baselines.team, row];
        if (base && !moved) baselines.team = list;
        else baselines.team = unsavedOrder ? placeTeam(list, row, position) : inOrderOf(list, next);
      }
      return keepLatest('team', next);
    }));
  };

  const applyLaneEvent = ({ eventType, lane, oldId }) => {
    const id = eventType === 'DELETE' ? oldId : lane?.id;
    if (!id) return;
    const echo = receive('lane', id, eventType === 'DELETE' ? null : lane);
    if (!echo) return;
    const key = `lane:${id}`;
    // Expected deletes are later than this event.
    const deleting = eventType === 'UPDATE' && registry.isEcho('lane', id, null);

    suppressDetection?.();
    mutators.applyTeams(once(prev => {
      const owner = prev.find(t => (t.lanes || []).some(l => l.id === id));
      const existing = owner && collectLanes(prev).get(id);
      const base = baselines.team ? collectLanes(baselines.team).get(id) : undefined;
      if (eventType === 'DELETE') {
        if (echo.own && existing && !base) return prev;
        sentState.set(key, null);
        const event = { eventType, oldId: id };
        if (baselines.team) baselines.team = applyLaneChange(baselines.team, event);
        return keepLatest('team', applyLaneChange(prev, event));
      }

      // Missing locally but known to the DB means it was deleted here.
      const deleted = !existing && sentState.get(key) !== null && (deleting || !!base);
      const lanesOf = (teams) => teams.find(t => t.id === owner?.id)?.lanes || [];
      const unsavedOrder = !!existing && !!base
        && (staleLanes.has(id) || isReordered(lanesOf(baselines.team), owner.lanes));
      // Only this Lane: unsaved local changes must stay out of the baseline.
      if (baselines.team) baselines.team = applyLaneChange(baselines.team, { eventType, lane });
      if (deleted) return prev;

      let change = lane;
      if (existing) {
        const { name, teamId } = lane;
        const merged = mergeRemote({
          local: { name: existing.name, teamId: existing.teamId },
          sent: laneRow(sentState.get(key) ?? base),
          server: laneRow(base),
          remote: { name, teamId },
        });
        sentState.set(key, merged.sent);
        change = { ...lane, ...merged.next };
        const stays = change.teamId !== lane.teamId || (unsavedOrder && existing.teamId === lane.teamId);
        if (stays) {
          return keepLatest('team', prev.map(t => (t.id === owner.id
            ? { ...t, lanes: t.lanes.map(l => (l.id === id ? { ...l, name: change.name } : l)) }
            : t)));
        }
        const same = owner.id === change.teamId && existing.name === change.name
          && owner.lanes.find(l => l.id === id).position === lane.position;
        if (same) return prev;
      } else {
        sentState.delete(key);
      }
      return keepLatest('team', applyLaneChange(prev, { eventType, lane: change }));
    }));
  };

  const applyProjectEvent = ({ project }) => {
    const title = project?.title;
    if (!title) return;
    const echo = registry.take('title', projectId, title);
    if (echo && !(echo.overtaken && echo.last)) return;
    // Also sent for changes of other columns, with the title as it was.
    if (baselines.title === title) return;
    if (!echo) registry.overtake('title', projectId);
    const key = 'title:';
    const sent = sentState.get(key) ?? baselines.title;
    const unsaved = latest.title !== null && sent !== null && latest.title !== sent;
    baselines.title = title;
    if (unsaved) return;
    sentState.set(key, title);
    if (latest.title !== null) latest.title = title;
    suppressDetection?.();
    mutators.applyTitle(title);
  };

  const dispatch = (kind, event) => {
    if (kind === 'task') applyTaskEvent(event);
    else if (kind === 'team') applyTeamEvent(event);
    else if (kind === 'lane') applyLaneEvent(event);
    else if (kind === 'project') applyProjectEvent(event);
  };

  // Whether `dispatch` is going to drop the event.
  const isOwnEcho = (kind, { eventType, task, team, lane, project, oldId }) => {
    const target = kind === 'project' ? 'title' : kind;
    const item = { task, team, lane }[kind];
    let id = eventType === 'DELETE' ? oldId : item?.id;
    let payload = eventType === 'DELETE' ? null : item;
    if (kind === 'project') [id, payload] = [projectId, project?.title];
    if (!id || payload === undefined) return false;
    const echo = registry.peek(target, id, payload);
    return !!echo && !(echo.overtaken && echo.last);
  };

  const onRemoteEvent = (kind, event) => {
    if (resyncRun && !isOwnEcho(kind, event)) resyncRun.events.push([kind, event]);
    dispatch(kind, event);
  };

  // ─── Resync ─────────────────────────────────────────────────────────

  // Merge the server snapshot with what is not saved yet. A viewer cannot save,
  // so their state is replaced by the server's.
  const applySnapshot = ({ tasks: serverTasks, teams: serverTeams, title: serverTitle }) => {
    const merge = canWrite();
    suppressDetection?.();
    // What a refused delete took comes back from the server.
    const held = refusedIds();
    // The Teams the local Staging rows were packed for.
    const packedTeams = latest.team;

    if (serverTeams) {
      const base = merge ? baselines.team : null;
      const local = latest.team ?? base;
      const options = base && {
        restoreRemoved: held,
        orderDirty,
        staleLanes: new Set(staleLanes),
      };
      const mergeWith = (prev) => base
        ? mergeTeams(base, prev, serverTeams, options)
        // Preserve local per-user collapsed state.
        : serverTeams.map(t => {
          const existing = prev.find(p => p.id === t.id);
          return existing ? { ...t, collapsed: existing.collapsed } : t;
        });
      baselines.team = serverTeams;
      positions.clear();
      notePositions(serverTeams);
      latest.team = base ? mergeWith(local) : serverTeams;
      orderDirty = false;
      staleLanes.clear();
      mutators.applyTeams(prev => (latest.team = mergeWith(prev)));
    }

    if (serverTasks) {
      const base = merge ? baselines.task : null;
      const teams = latest.team;
      const repair = (task) => (teams ? dropMissingReferences(task, teams) : task);
      const before = new Map((base || []).map(t => [t.id, t]));
      // Task changes of a refused delete are dropped before merging.
      const revert = (prev) => {
        const present = new Set(prev.map(t => t.id));
        return [
          ...prev.map(t => (isHeld(held, before.get(t.id), t) ? before.get(t.id) : t)),
          ...(base || []).filter(t => !present.has(t.id) && isHeld(held, t)),
        ];
      };
      const unsaved = (prev) => revert(asStored(prev, base, packedTeams));
      const mergeWith = (prev) => asShown(base ? mergeTasks(base, unsaved(prev), serverTasks).map(repair) : serverTasks);
      const local = latest.task ?? base;
      const merged = base ? mergeTasks(base, unsaved(local), serverTasks) : serverTasks;
      // Clearing a reference on an unchanged Task is not a change to save: the
      // DB does the same when the Team or Lane is deleted.
      const fromServer = new Set(merged);
      baselines.task = base ? serverTasks.map(t => (fromServer.has(t) ? repair(t) : t)) : serverTasks;
      latest.task = asShown(base ? merged.map(repair) : merged);
      mutators.applyTasks(prev => (latest.task = mergeWith(prev)));
    }

    if (serverTeams) refused = [];

    // Events older than the snapshot may still arrive: only what it holds is back.
    if (serverTeams) noteGone([], latest.team);
    // The snapshot is newer than everything sent or received so far.
    sentState.clear();
    registry.expireWithin(ECHO_GRACE);

    if (serverTitle) {
      const unsaved = merge && baselines.title !== null && latest.title !== null && latest.title !== baselines.title;
      baselines.title = serverTitle;
      if (!unsaved) {
        latest.title = serverTitle;
        mutators.applyTitle(serverTitle);
      }
    }
  };

  // `loaders` is supplied by the caller because the coordinator should not
  // import Supabase directly. Shape:
  //   { fetchAll(projectId) → { tasks, teams, title } | null }
  const resync = async (loaders) => {
    if (resyncRun) return;
    const run = { events: [] };
    resyncRun = run;
    let timeout;
    let data = null;
    try {
      const load = async () => {
        await Promise.all(Object.values(inFlight));
        return loaders.fetchAll(projectId);
      };
      // A request that never answers must not hold back saving for good.
      data = await Promise.race([load(), new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('timeout')), RESYNC_TIMEOUT);
      })]);
    } catch (err) {
      console.warn('[CloudSync] Resync failed:', err.message);
    } finally {
      clearTimeout(timeout);
    }

    // The project was left meanwhile.
    if (resyncRun !== run) return;
    resyncRun = null;
    if (data) applySnapshot(run.events.reduce((snapshot, [kind, event]) => applyToSnapshot(snapshot, kind, event), data));
    if (canWrite()) {
      scheduleTaskFlush();
      retryTitle();
    }
  };

  // ─── Lifecycle ──────────────────────────────────────────────────────

  const clearTimers = () => {
    if (timers.taskDebounce) clearTimeout(timers.taskDebounce);
    if (timers.taskMaxWait) clearTimeout(timers.taskMaxWait);
    if (timers.titleDebounce) clearTimeout(timers.titleDebounce);
    timers.taskDebounce = null;
    timers.taskMaxWait = null;
    timers.titleDebounce = null;
  };

  // Send what is waiting for a debounce, behind the flushes already running.
  const flushNow = () => {
    clearTimers();
    if (!mayWrite()) return;
    runTaskFlush();
    enqueue('title', flushTitle);
  };

  const leave = () => {
    left = true;
    // Nothing waits for a Resync whose result would be dropped anyway.
    resyncRun = null;
    flushNow();
  };

  return { noteLocalChange, onRemoteEvent, resync, flushNow, leave };
};

export const createCloudSyncCoordinator = ({ canWrite = () => true, ...options }) => {
  let projectId = null;
  let project = null;

  // DB-confirmed title reported by the boot path before the project id is
  // applied. Without it the first local title seen would be taken as the
  // baseline, so a rename made while the project was still loading would
  // never be flushed.
  let seededTitle = null;

  const seedTitleBaseline = (id, title) => {
    seededTitle = { id, title };
  };

  const setProjectId = (id) => {
    if (id === projectId) return;
    project?.leave();
    projectId = id;
    const initialTitle = seededTitle && seededTitle.id === id ? seededTitle.title : null;
    seededTitle = null;
    project = id ? createProjectSync({ ...options, canWrite, projectId: id, initialTitle }) : null;
  };

  // Leaving and coming back works, so React may run the cleanup and set up again.
  const dispose = () => setProjectId(null);

  return {
    setProjectId,
    seedTitleBaseline,
    noteLocalChange: (kind, current) => project?.noteLocalChange(kind, current),
    onRemoteEvent: (kind, event) => project?.onRemoteEvent(kind, event),
    resync: async (loaders) => project?.resync(loaders),
    flushNow: () => project?.flushNow(),
    dispose,
  };
};
