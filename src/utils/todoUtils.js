import { addDays, toDateKey } from './dateUtils';

export const TODO_STATUSES = ['open', 'in_progress', 'done'];

export const nextStatus = (status) =>
  TODO_STATUSES[(TODO_STATUSES.indexOf(status) + 1) % TODO_STATUSES.length];

export const createTodo = (title, dueDate = null) => ({
  id: crypto.randomUUID(),
  title,
  status: 'open',
  dueDate,
});

export const progress = (todos = []) => {
  const done = todos.filter(todo => todo.status === 'done').length;
  const total = todos.length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
};

// `task.done` only counts while a task has no todos.
export const isTaskDone = (task) =>
  task.todos?.length ? task.todos.every(todo => todo.status === 'done') : Boolean(task.done);

/** The last day of a Task's bar. */
export const barEndDate = (task) => toDateKey(addDays(new Date(task.startDate), task.duration * 7 - 1));

// The explicit deadline, else the last day of the bar. Personal tasks have no bar.
export const effectiveDueDate = (task) => {
  if (task.dueDate) return task.dueDate;
  return task.startDate ? barEndDate(task) : null;
};

/** Earliest due first, undated last. */
export const compareDueDates = (a, b) => (a || '9999').localeCompare(b || '9999');

export const nextOpenTodo = (todos = []) =>
  todos
    .filter(todo => todo.status !== 'done')
    .sort((a, b) => compareDueDates(a.dueDate, b.dueDate))[0] ?? null;
