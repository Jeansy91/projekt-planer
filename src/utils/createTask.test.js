import { describe, it, expect } from 'vitest';
import { createTask } from './createTask';

describe('createTask', () => {
  it('returns an id and the default values', () => {
    expect(createTask()).toStrictEqual({
      id: expect.any(String), teamId: null, laneId: null, notes: '', todos: [], dueDate: null, done: false, milestone: false, dependsOn: [],
    });
  });

  it('lets fields override and extend the defaults', () => {
    expect(createTask({ id: 'a', title: 'T', teamId: 'team', done: true }))
      .toMatchObject({ id: 'a', title: 'T', teamId: 'team', done: true });
  });

  it('does not share ids or todo lists between tasks', () => {
    const [a, b] = [createTask(), createTask()];
    expect(a.id).not.toBe(b.id);
    expect(a.todos).not.toBe(b.todos);
  });
});
