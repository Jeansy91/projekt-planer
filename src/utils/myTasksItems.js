import { colors } from './constants';
import { mondayOf, parseDateKey } from './dateUtils';
import { fingerprint } from './cloudSyncCore';

// An "item" is one entry of the My tasks overview: a project Task or a personal
// task, plus where it is stored (`source`).
export const toItem = (task, { source, projectId = null, projectName = null, canEdit = true }) => ({
  key: `${source}:${projectId ?? ''}:${task.id}`,
  id: task.id,
  source,
  projectId,
  projectName,
  canEdit,
  title: task.title,
  todos: task.todos ?? [],
  dueDate: task.dueDate ?? null,
  done: Boolean(task.done),
  startDate: task.startDate ?? null,
  duration: task.duration ?? null,
  teamId: task.teamId ?? null,
  position: task.position ?? 0,
});

/** A Task created from the overview: one week long, in the week of its due date, without team. */
export const createProjectTask = ({ title, dueDate, siblings, today = new Date() }) => ({
  id: crypto.randomUUID(),
  title,
  startDate: mondayOf(dueDate ? parseDateKey(dueDate) : today).toISOString(),
  duration: 1,
  color: colors[siblings.length % colors.length],
  teamId: null,
  laneId: null,
  notes: '',
  position: siblings.filter(t => !t.teamId).reduce((max, t) => Math.max(max, t.position ?? 0), -1) + 1,
  todos: [],
  dueDate,
  done: false,
});

export const createPersonalTask = ({ title, dueDate }) => ({
  id: crypto.randomUUID(),
  title,
  dueDate,
  done: false,
  todos: [],
});

const EDITABLE_FIELDS = ['todos', 'dueDate', 'done'];

export const changedFields = (before, after) =>
  Object.fromEntries(
    EDITABLE_FIELDS
      .filter(field => fingerprint(before[field]) !== fingerprint(after[field]))
      .map(field => [field, after[field]]),
  );
