import { addDays, parseDateKey, toDateKey } from './dateUtils';

/** Short label of a due date: today, tomorrow or weekday and date. */
export const dueLabel = (key, { t, locale, today = new Date() }) => {
  if (!key) return t('todos.noDate');
  if (key === toDateKey(today)) return t('myTasks.today');
  if (key === toDateKey(addDays(today, 1))) return t('myTasks.tomorrow');
  const date = parseDateKey(key);
  const year = date.getFullYear() === today.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit', year });
};
