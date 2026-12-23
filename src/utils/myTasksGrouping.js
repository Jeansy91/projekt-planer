import { addDays, mondayOf, toDateKey } from './dateUtils';
import { compareDueDates, effectiveDueDate, isTaskDone, progress } from './todoUtils';

export const DUE_GROUPS = ['overdue', 'thisWeek', 'nextWeek', 'later', 'noDate', 'done'];

/** Sundays ending this and next week; weeks start on Monday. */
export const weekEnds = (today) => {
  const thisSunday = addDays(mondayOf(today), 6);
  return { thisWeek: toDateKey(thisSunday), nextWeek: toDateKey(addDays(thisSunday, 7)) };
};

export const dueGroupOf = (item, today) => {
  if (isTaskDone(item)) return 'done';
  const due = effectiveDueDate(item);
  if (!due) return 'noDate';
  if (due < toDateKey(today)) return 'overdue';
  const ends = weekEnds(today);
  if (due <= ends.thisWeek) return 'thisWeek';
  return due <= ends.nextWeek ? 'nextWeek' : 'later';
};

const sortByDue = (items) =>
  [...items].sort((a, b) => compareDueDates(effectiveDueDate(a), effectiveDueDate(b)) || a.title.localeCompare(b.title));

export const searchItems = (items, query, personalName) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(item =>
    [item.title, item.projectName ?? personalName, ...item.todos.map(todo => todo.title)]
      .some(text => text.toLowerCase().includes(needle)));
};

export const groupByDue = (items, today) => {
  const sorted = sortByDue(items);
  return DUE_GROUPS
    .map(id => ({ id, items: sorted.filter(item => dueGroupOf(item, today) === id) }))
    .filter(group => group.items.length > 0);
};

/** One group per project sorted by name, personal tasks last. */
export const groupByProject = (items) => {
  const groups = new Map();
  for (const item of sortByDue(items)) {
    const id = item.projectId ? `${item.source}:${item.projectId}` : 'personal';
    if (!groups.has(id)) groups.set(id, { id, name: item.projectName, items: [] });
    groups.get(id).items.push(item);
  }
  return [...groups.values()]
    .sort((a, b) => (a.name === null) - (b.name === null) || (a.name ?? '').localeCompare(b.name ?? ''))
    .map(group => ({ ...group, todos: progress(group.items.flatMap(item => item.todos)) }));
};
