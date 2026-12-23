import { describe, it, expect } from 'vitest';
import { fromDbTask, fromDbTaskChange } from './supabaseMappers';

describe('task mapping', () => {
  it('maps todos, due date and done with empty defaults', () => {
    expect(fromDbTask({ id: 'a' })).toMatchObject({ todos: [], dueDate: null, done: false });
    expect(fromDbTask({ id: 'a', due_date: '2026-01-02', done: true }))
      .toMatchObject({ dueDate: '2026-01-02', done: true });
  });

  it('omits values a change event left out', () => {
    const task = fromDbTaskChange({ id: 'a', title: 'T' });
    expect(task).not.toHaveProperty('todos');
    expect(task).not.toHaveProperty('notes');
  });
});
