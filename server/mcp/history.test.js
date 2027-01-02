import { describe, it, expect } from 'vitest';
import { detectChanges } from '../../src/utils/historyCore.js';
import { toNotes } from './format.js';
import { taskEntry, toAppTask } from './history.js';

const row = {
  id: 'k', title: 'one', start_date: '2026-01-05T00:00:00.000Z', duration: 2, color: 'blue', team_id: 't', lane_id: 'l',
  notes: '', todos: [{ id: 'a', title: 'x', status: 'open', dueDate: null }], due_date: null, done: false,
  milestone: false, depends_on: [],
};
const before = toAppTask(row);
const LATER = '2026-01-19T00:00:00.000Z';

const appEntries = (prev, next, viewMode) => detectChanges(
  { tasks: prev ? [prev] : [], teams: [{ id: 't', viewMode, lanes: [] }], title: null },
  { tasks: [next], teams: [{ id: 't', viewMode, lanes: [] }], title: null },
);

const CHANGES = {
  nothing: {},
  title: { title: 'two' },
  moved: { startDate: LATER },
  resized: { duration: 5 },
  'resized and moved': { startDate: LATER, duration: 5 },
  'moved and renamed': { startDate: LATER, title: 'two' },
  'team and lane': { teamId: 'u', laneId: null },
  'out of the team': { teamId: null, laneId: null },
  notes: { notes: toNotes('a\nb') },
  color: { color: 'rose' },
  due: { dueDate: '2026-02-01' },
  done: { done: true },
  milestone: { milestone: true, duration: 1 },
  todos: { todos: [{ id: 'a', title: 'x', status: 'done', dueDate: null }] },
  'the same todos in another key order': { todos: [{ status: 'open', title: 'x', id: 'a', dueDate: null }] },
  dependencies: { dependsOn: ['z'] },
};

describe('taskEntry', () => {
  it.each(Object.entries(CHANGES))('matches detectChanges for: %s', (_name, change) => {
    const after = { ...before, ...change };
    const entry = taskEntry(before, after);
    expect(entry ? [entry] : []).toEqual(appEntries(before, after, 'gantt'));
  });

  it('keeps the formatted notes for restoring', () => {
    const formatted = { ...before, notes: toNotes('old') };
    const after = { ...before, notes: toNotes('new') };
    const entry = taskEntry(formatted, after);

    expect(entry.changes.notes).toEqual({ from: 'old', to: 'new', rawFrom: formatted.notes });
    expect([entry]).toEqual(appEntries(formatted, after, 'gantt'));
  });

  it('records a new Task', () => {
    expect([taskEntry(null, before)]).toEqual(appEntries(null, before, 'gantt'));
  });

  it('does not record a move within Staging', () => {
    const staged = { ...before, laneId: null };
    const moved = { ...staged, startDate: LATER };

    expect(taskEntry(staged, moved, { staged: true })).toBe(null);
    expect(appEntries(staged, moved, 'swimlane')).toEqual([]);
    expect([taskEntry(staged, moved)]).toEqual(appEntries(staged, moved, 'gantt'));
  });
});
