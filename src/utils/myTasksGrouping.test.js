import { describe, it, expect } from 'vitest';
import { dueGroupOf, groupByDue, groupByProject, searchItems, weekEnds } from './myTasksGrouping';

const today = new Date(2026, 11, 23); // Wednesday
const item = (title, overrides = {}) => ({ title, source: 'personal-local', projectId: null, projectName: null, todos: [], dueDate: null, done: false, ...overrides });

describe('due groups', () => {
  it('ends weeks on Sunday, also across the year', () => {
    expect(weekEnds(today)).toEqual({ thisWeek: '2026-12-27', nextWeek: '2027-01-03' });
    expect(weekEnds(new Date(2026, 11, 27)).thisWeek).toBe('2026-12-27');
  });

  it.each([
    ['2026-12-22', 'overdue'], ['2026-12-23', 'thisWeek'], ['2026-12-27', 'thisWeek'],
    ['2026-12-28', 'nextWeek'], ['2027-01-03', 'nextWeek'], ['2027-01-04', 'later'], [null, 'noDate'],
  ])('puts %s into %s', (dueDate, group) => {
    expect(dueGroupOf(item('a', { dueDate }), today)).toBe(group);
  });

  it('uses the bar end of a project task without deadline', () => {
    const startDate = new Date(2026, 11, 14).toISOString();
    expect(dueGroupOf(item('a', { startDate, duration: 1 }), today)).toBe('overdue');
  });

  it('puts done tasks last and drops empty groups', () => {
    const groups = groupByDue([item('done', { done: true, dueDate: '2020-01-01' }), item('b', { dueDate: '2026-12-25' }), item('a', { dueDate: '2026-12-24' })], today);
    expect(groups.map(g => g.id)).toEqual(['thisWeek', 'done']);
    expect(groups[0].items.map(i => i.title)).toEqual(['a', 'b']);
  });
});

describe('project groups and search', () => {
  const todo = (title, status) => ({ id: title, title, status, dueDate: null });
  const items = [
    item('mine'),
    item('z', { source: 'local', projectId: '2', projectName: 'Umzug', todos: [todo('Kisten', 'done'), todo('Vertrag', 'open')] }),
    item('y', { source: 'cloud', projectId: '1', projectName: 'Relaunch' }),
  ];

  it('sorts projects by name with personal tasks last and sums todos', () => {
    const groups = groupByProject(items);
    expect(groups.map(g => g.name)).toEqual(['Relaunch', 'Umzug', null]);
    expect(groups[1].todos).toMatchObject({ done: 1, total: 2 });
  });

  it('searches task, project and todo titles', () => {
    const titles = (query) => searchItems(items, query, 'Persönlich').map(i => i.title);
    expect(titles('KISTEN')).toEqual(['z']);
    expect(titles('relaunch')).toEqual(['y']);
    expect(titles('persön')).toEqual(['mine']);
    expect(titles(' ')).toHaveLength(3);
  });
});
