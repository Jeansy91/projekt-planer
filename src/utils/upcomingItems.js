import { addDays, toDateKey } from './dateUtils';
import { effectiveDueDate, isTaskDone } from './todoUtils';

// The server applies the same rule in SQL for push notifications
const entriesOf = (item) => {
  const { projectId, projectName } = item;
  const task = isTaskDone(item) ? [] : [{ key: item.key, title: item.title, taskTitle: null, date: effectiveDueDate(item) }];
  const todos = item.todos
    .filter(todo => todo.status !== 'done')
    .map(todo => ({ key: `${item.key}:${todo.id}`, title: todo.title, taskTitle: item.title, date: todo.dueDate }));
  return [...task, ...todos].map(entry => ({ ...entry, projectId, projectName }));
};

/** Open tasks and todos due until tomorrow, as non-empty groups. The latest date comes first. */
export const upcomingGroups = (items, today) => {
  const todayKey = toDateKey(today);
  const tomorrowKey = toDateKey(addDays(today, 1));
  const entries = items
    .flatMap(entriesOf)
    .filter(entry => entry.date && entry.date <= tomorrowKey)
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  return [
    { id: 'today', entries: entries.filter(entry => entry.date === todayKey) },
    { id: 'tomorrow', entries: entries.filter(entry => entry.date === tomorrowKey) },
    { id: 'overdue', entries: entries.filter(entry => entry.date < todayKey) },
  ].filter(group => group.entries.length > 0);
};
