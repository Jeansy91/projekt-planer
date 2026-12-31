import { describe, it, expect } from 'vitest';
import { upcomingGroups } from './upcomingItems';
import { toItem } from './myTasksItems';

const today = new Date(2026, 11, 31, 15, 0);
const item = (task, source = 'personal-local') => toItem({ id: task.title, ...task }, { source });
const titles = (groups) => Object.fromEntries(groups.map(g => [g.id, g.entries.map(e => e.title)]));
const todo = (title, dueDate, status = 'open') => ({ id: title, title, dueDate, status });

describe('upcomingGroups', () => {
  it('groups by today, tomorrow and overdue with the latest first, across a year end', () => {
    const groups = upcomingGroups([
      item({ title: 'old', dueDate: '2026-12-01' }),
      item({ title: 'later', dueDate: '2027-01-02' }),
      item({ title: 'yesterday', dueDate: '2026-12-30' }),
      item({ title: 'tomorrow', dueDate: '2027-01-01' }),
      item({ title: 'today', dueDate: '2026-12-31' }),
      item({ title: 'undated' }),
    ], today);

    expect(groups.map(g => g.id)).toEqual(['today', 'tomorrow', 'overdue']);
    expect(titles(groups)).toEqual({ today: ['today'], tomorrow: ['tomorrow'], overdue: ['yesterday', 'old'] });
  });

  it('leaves out done tasks, also those done through their todos', () => {
    expect(upcomingGroups([
      item({ title: 'checked', dueDate: '2026-12-31', done: true }),
      item({ title: 'all todos done', dueDate: '2026-12-31', todos: [todo('a', '2026-12-31', 'done')] }),
    ], today)).toEqual([]);
  });

  it('takes the end of the bar of a task without a due date', () => {
    // A bar of one week from Monday 21 December ends on Sunday the 27th
    const groups = upcomingGroups([item({ title: 'bar', startDate: new Date(2026, 11, 21).toISOString(), duration: 1 })], today);

    expect(groups[0].entries[0]).toMatchObject({ title: 'bar', date: '2026-12-27' });
  });

  it('lists an open todo with its own date together with the title of its task', () => {
    const groups = upcomingGroups([item({
      title: 'Move',
      dueDate: '2027-03-01',
      todos: [todo('Boxes', '2026-12-31'), todo('Keys', null), todo('Van', '2027-02-01'), todo('Done', '2026-12-31', 'done')],
    })], today);

    expect(titles(groups)).toEqual({ today: ['Boxes'] });
    expect(groups[0].entries[0].taskTitle).toBe('Move');
  });
});
