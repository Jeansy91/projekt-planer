// Pure merge logic of the Resync — no React, no Supabase.
//
// Three-way merge per object between the old baseline, the local state and the
// server snapshot: what is unsaved locally wins, everything else is the server's.
//
// See docs/glossary.md → "Resync".

import { collectLanes, fingerprint, stripLanesAndCollapsed } from './cloudSyncCore';

const byId = (list) => new Map(list.map(x => [x.id, x]));

const chooseItems = (base, local, server, isChanged, keepServer) => {
  const before = byId(base);
  const mine = byId(local);
  const theirs = byId(server);
  const items = new Map();
  server.forEach(s => {
    const b = before.get(s.id);
    const l = mine.get(s.id);
    if (l) items.set(s.id, !b || isChanged(l, b) ? l : s);
    else if (!b || keepServer(s.id)) items.set(s.id, s);
  });
  local.forEach(l => {
    const b = before.get(l.id);
    if (!theirs.has(l.id) && (!b || isChanged(l, b))) items.set(l.id, l);
  });
  return items;
};

export const isReordered = (base, local) => {
  const before = byId(base);
  const mine = byId(local);
  const order = (list, other) => list.filter(x => other.has(x.id)).map(x => x.id).join(',');
  return order(base, mine) !== order(local, before);
};

// The order of one side, with what only the other side knows at its index there.
export const orderItems = (primary, secondary, items) => {
  const result = primary.filter(x => items.has(x.id)).map(x => items.get(x.id));
  const placed = new Set(result.map(x => x.id));
  secondary.forEach((x, i) => {
    if (items.has(x.id) && !placed.has(x.id)) result.splice(i, 0, items.get(x.id));
  });
  return result;
};

export const mergeTasks = (base, local, server) => {
  const items = chooseItems(base, local, server, (l, b) => fingerprint(l) !== fingerprint(b), () => false);
  return orderItems(server, local, items);
};

const teamFields = (team) => {
  const { position, ...fields } = stripLanesAndCollapsed(team);
  return fields;
};

const laneRows = (teams) => teams.flatMap(t =>
  (t.lanes || []).map(lane => ({ id: lane.id, teamId: t.id, name: lane.name, lane })));

/**
 * `restoreRemoved` holds the ids of local deletions to take back, `orderDirty` and `staleLanes`
 * mark order and positions that are known to be unsaved.
 */
export const mergeTeams = (base, local, server, { restoreRemoved, orderDirty, staleLanes }) => {
  const mine = byId(local);
  const theirs = byId(server);
  const teams = chooseItems(base, local, server,
    (l, b) => fingerprint(teamFields(l)) !== fingerprint(teamFields(b)), id => restoreRemoved.teams.has(id));

  const lanes = chooseItems(laneRows(base), laneRows(local), laneRows(server),
    (l, b) => l.name !== b.name || l.teamId !== b.teamId || staleLanes.has(l.id),
    id => restoreRemoved.lanes.has(id));
  // An unsaved Lane brings back its Team if somebody else deleted that.
  lanes.forEach(row => {
    const deletedByOthers = !theirs.has(row.teamId) && mine.has(row.teamId);
    if (!teams.has(row.teamId) && deletedByOthers) teams.set(row.teamId, mine.get(row.teamId));
  });

  const reordered = orderDirty || isReordered(base, local);
  const ordered = reordered ? orderItems(local, server, teams) : orderItems(server, local, teams);
  const baseLanes = collectLanes(base);

  return ordered.map((team, index) => {
    const inTeam = (list) => list.find(t => t.id === team.id)?.lanes || [];
    const before = inTeam(base);
    const localLanes = inTeam(local);
    const serverLanes = inTeam(server);
    const items = new Map([...lanes.values()]
      .filter(row => row.teamId === team.id)
      .map(row => [row.id, row.lane]));
    const lanesReordered = isReordered(before, localLanes)
      || localLanes.some(l => staleLanes.has(l.id) && baseLanes.has(l.id));
    const onServer = theirs.get(team.id);
    const collapsed = mine.get(team.id)?.collapsed ?? team.collapsed;
    // The position follows a local order, so that later remote events keep it.
    const position = reordered || !onServer ? index : onServer.position;

    return {
      ...team,
      ...(collapsed !== undefined && { collapsed }),
      ...(position !== undefined && { position }),
      lanes: lanesReordered
        ? orderItems(localLanes, serverLanes, items)
        : orderItems(serverLanes, localLanes, items),
    };
  });
};

/**
 * Field-wise merge of a remote event into the local object. A field the local
 * state changed since `sent`, or that the event does not change compared with
 * `server`, stays local. `normalize` levels out missing defaults.
 * Returns the new local object and what now counts as sent.
 */
export const mergeRemote = ({ local, sent, server, remote, normalize = (x) => x }) => {
  const mine = normalize(local);
  const known = normalize(sent ?? local);
  const before = normalize(server ?? sent ?? local);
  const theirs = normalize(remote);
  const equal = (a, b, key) => fingerprint(a[key]) === fingerprint(b[key]);
  const next = { ...local, ...remote };
  const nextSent = { ...(sent ?? local), ...remote };
  Object.keys(remote).forEach(key => {
    if (equal(mine, theirs, key) || (equal(mine, known, key) && !equal(theirs, before, key))) return;
    next[key] = local[key];
    nextSent[key] = (sent ?? local)[key];
  });
  return { next, sent: nextSent };
};

/** A Task without references to a Team or Lane that no longer exists. */
export const dropMissingReferences = (task, teams) => {
  const teamMissing = task.teamId && !teams.some(t => t.id === task.teamId);
  const laneMissing = task.laneId && !collectLanes(teams).has(task.laneId);
  if (!teamMissing && !laneMissing) return task;
  return { ...task, ...(teamMissing && { teamId: null }), laneId: null };
};

const sortByPosition = (list) => [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

// Put one Lane or Team where its position says. Stored positions count only
// while they match the list: items added locally have none, and a local reorder
// leaves them outdated. Otherwise the index is the position.
export const placeByPosition = (list, item) => {
  const stored = list.every((x, i) => x.position != null && (i === 0 || list[i - 1].position < x.position));
  const from = list.findIndex(x => x.id === item.id);
  const others = list
    .map((x, i) => ({ item: x, position: stored ? x.position : i, index: i }))
    .filter(o => o.item.id !== item.id);
  const target = item.position ?? Infinity;
  // On a tie the moved item goes after the one it moves past.
  const at = others.findIndex(o => o.position > target
    || (o.position === target && (from === -1 || from > o.index)));
  const result = others.map(o => o.item);
  result.splice(at === -1 ? result.length : at, 0, item);
  return result;
};

/** Apply a remote Lane event to a list of Teams. */
export const applyLaneChange = (teams, { eventType, lane, oldId }) => {
  if (eventType === 'DELETE') {
    return teams.map(t => ({ ...t, lanes: (t.lanes || []).filter(l => l.id !== oldId) }));
  }
  if (!teams.some(t => t.id === lane.teamId)) return teams;
  const laneData = { id: lane.id, name: lane.name, position: lane.position };
  return teams.map(t => {
    const others = (t.lanes || []).filter(l => l.id !== lane.id);
    if (t.id === lane.teamId) return { ...t, lanes: placeByPosition(t.lanes || [], laneData) };
    return others.length === (t.lanes || []).length ? t : { ...t, lanes: others };
  });
};

const applyRowChange = (rows, { eventType, row, oldId }, added) => {
  if (eventType === 'DELETE') return rows.filter(r => r.id !== oldId);
  if (rows.some(r => r.id === row.id)) {
    return rows.map(r => r.id === row.id ? { ...r, ...row, ...(r.lanes && { lanes: r.lanes }) } : r);
  }
  return eventType === 'INSERT' ? [...rows, { ...row, ...added }] : rows;
};

/** Apply a remote event to a server snapshot that may have been taken before it. */
export const applyToSnapshot = (data, kind, event) => {
  const { tasks, teams } = data;
  if (kind === 'task' && tasks) {
    return { ...data, tasks: applyRowChange(tasks, { ...event, row: event.task }) };
  }
  if (kind === 'team' && teams) {
    return { ...data, teams: sortByPosition(applyRowChange(teams, { ...event, row: event.team }, { lanes: [] })) };
  }
  if (kind === 'lane' && teams) return { ...data, teams: applyLaneChange(teams, event) };
  if (kind === 'project' && event.project?.title) return { ...data, title: event.project.title };
  return data;
};
