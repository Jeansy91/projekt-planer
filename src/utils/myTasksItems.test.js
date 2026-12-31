import { describe, it, expect } from 'vitest';
import { changedFields, createProjectTask } from './myTasksItems';
import { colors } from './constants';

describe('createProjectTask', () => {
  it('starts on the Monday of the due week, one week long and without team', () => {
    const task = createProjectTask({ title: 'T', dueDate: '2027-01-01', siblings: [{ position: 4 }, { teamId: 'x', position: 9 }] });
    expect(task.startDate).toBe(new Date(2026, 11, 28).toISOString());
    expect(task).toMatchObject({ duration: 1, dueDate: '2027-01-01', teamId: null, position: 5, todos: [], done: false });
  });

  it('creates a task with all default fields', () => {
    const task = createProjectTask({ title: 'T', dueDate: '2027-01-01', siblings: [] });
    expect(task).toStrictEqual({
      id: expect.any(String), title: 'T', startDate: new Date(2026, 11, 28).toISOString(), duration: 1,
      color: colors[0], teamId: null, laneId: null, notes: '', position: 0, todos: [],
      dueDate: '2027-01-01', done: false, milestone: false, dependsOn: [],
    });
  });

  it('uses the current week without a due date', () => {
    const task = createProjectTask({ title: 'T', dueDate: null, siblings: [], today: new Date(2026, 11, 27) });
    expect(task.startDate).toBe(new Date(2026, 11, 21).toISOString());
  });
});

describe('changedFields', () => {
  it('returns only the fields that differ', () => {
    const before = { todos: [], dueDate: null, done: false };
    expect(changedFields(before, { todos: [], dueDate: '2026-01-01', done: false })).toEqual({ dueDate: '2026-01-01' });
  });
});
