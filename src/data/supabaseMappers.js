import { toLocalMonday } from '../utils/dateUtils';

/** Map a single Supabase task row to local state shape. */
export const fromDbTask = (row) => ({
  id: row.id,
  title: row.title,
  startDate: toLocalMonday(row.start_date),
  duration: row.duration,
  color: row.color,
  teamId: row.team_id,
  laneId: row.lane_id,
  notes: row.notes || '',
  position: row.position ?? 0,
  todos: row.todos || [],
  dueDate: row.due_date ?? null,
  done: Boolean(row.done),
  milestone: Boolean(row.milestone),
  dependsOn: row.depends_on || [],
});

/** Map a local Task to its row, without `project_id`. */
export const toDbTask = (task) => ({
  id: task.id,
  title: task.title,
  start_date: task.startDate,
  duration: task.duration,
  color: task.color,
  team_id: task.teamId || null,
  lane_id: task.laneId || null,
  notes: task.notes || '',
  position: task.position ?? 0,
  todos: task.todos || [],
  due_date: task.dueDate || null,
  done: Boolean(task.done),
  milestone: Boolean(task.milestone),
  depends_on: task.dependsOn || [],
});

// Postgres leaves large unchanged values out of a change event. Dropping those
// keys keeps the local value when the event is merged into the Task.
export const fromDbTaskChange = (row) => {
  const task = fromDbTask(row);
  if (!('notes' in row)) delete task.notes;
  if (!('todos' in row)) delete task.todos;
  if (!('depends_on' in row)) delete task.dependsOn;
  return task;
};

/** Map a single Supabase team row to local state shape (without lanes). */
export const fromDbTeam = (row) => ({
  id: row.id,
  name: row.name,
  color: row.color,
  icon: row.icon,
  viewMode: row.view_mode,
  collapsed: row.collapsed,
  position: row.position,
});

/** Map a local team to its row, without `project_id` and `position`. */
export const toDbTeam = (team) => ({
  id: team.id,
  name: team.name,
  color: team.color || 'blue',
  icon: team.icon || 'users',
  view_mode: team.viewMode || 'gantt',
});

/** Map a single Supabase lane row to local state shape. */
export const fromDbLane = (row) => ({
  id: row.id,
  teamId: row.team_id,
  name: row.name,
  position: row.position,
});

/** Map a local lane to its row, without `team_id` and `position`. */
export const toDbLane = (lane) => ({
  id: lane.id,
  name: lane.name,
});

/**
 * Map Supabase team + lane rows to local teams array (sorted, with nested lanes).
 * Resync keeps the lane position because the Cloud sync coordinator compares and
 * sorts by it when a remote Lane event arrives; the initial load leaves it out.
 */
export const fromDbTeams = (dbTeams, dbLanes, { keepLanePosition = false } = {}) =>
  dbTeams
    .sort((a, b) => a.position - b.position)
    .map(t => ({
      ...fromDbTeam(t),
      lanes: dbLanes
        .filter(l => l.team_id === t.id)
        .sort((a, b) => a.position - b.position)
        .map(l => ({ id: l.id, name: l.name, ...(keepLanePosition && { position: l.position }) })),
    }));

/** Map Supabase task rows to local tasks array (sorted by position). */
export const fromDbTasks = (dbTasks) =>
  dbTasks
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(fromDbTask);
