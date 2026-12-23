import { describe, it, expect } from 'vitest';
import { progress, isTaskDone, effectiveDueDate, nextOpenTodo, nextStatus, createTodo } from './todoUtils';

const todo = (status, dueDate = null, title = status) => ({ id: title, title, status, dueDate });

describe('todoUtils', () => {
  it('counts progress', () => {
    expect(progress([todo('done'), todo('open'), todo('in_progress')])).toEqual({ done: 1, total: 3, percent: 33 });
    expect(progress(undefined)).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it('derives done from todos and falls back to the flag without todos', () => {
    expect(isTaskDone({ done: false, todos: [todo('done')] })).toBe(true);
    expect(isTaskDone({ done: true, todos: [todo('open')] })).toBe(false);
    expect(isTaskDone({ done: true, todos: [] })).toBe(true);
    expect(isTaskDone({})).toBe(false);
  });

  it('uses the explicit due date before the bar end', () => {
    const startDate = new Date(2026, 11, 21).toISOString();
    expect(effectiveDueDate({ startDate, duration: 2, dueDate: '2026-12-23' })).toBe('2026-12-23');
    expect(effectiveDueDate({ startDate, duration: 2, dueDate: null })).toBe('2027-01-03');
    expect(effectiveDueDate({ dueDate: null })).toBeNull();
  });

  it('keeps the calendar day across a daylight saving change', () => {
    const startDate = new Date(2026, 2, 23).toISOString();
    expect(effectiveDueDate({ startDate, duration: 1 })).toBe('2026-03-29');
  });

  it('picks the earliest open todo and puts undated ones last', () => {
    const todos = [todo('done', '2026-01-01'), todo('open', null, 'u'), todo('open', '2026-02-01', 'b'), todo('in_progress', '2026-01-15', 'a')];
    expect(nextOpenTodo(todos).title).toBe('a');
    expect(nextOpenTodo([todo('open', null, 'u')]).title).toBe('u');
    expect(nextOpenTodo([todo('done')])).toBeNull();
  });

  it('cycles the status', () => {
    expect(nextStatus('open')).toBe('in_progress');
    expect(nextStatus('in_progress')).toBe('done');
    expect(nextStatus('done')).toBe('open');
  });

  it('creates open todos with an id', () => {
    expect(createTodo('x')).toMatchObject({ title: 'x', status: 'open', dueDate: null, id: expect.any(String) });
  });
});
