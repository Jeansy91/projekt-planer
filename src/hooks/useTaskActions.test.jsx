// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useTaskActions } from './useTaskActions';
import { colors, STAGING_TASK_DURATION } from '../utils/constants';

const VIEW_START = new Date(2026, 0, 5);
const existing = [
  { id: 'a', teamId: 'team', laneId: 'lane', position: 4, startDate: VIEW_START.toISOString(), duration: 1 },
  { id: 'b', teamId: null, laneId: null, position: 7, startDate: VIEW_START.toISOString(), duration: 1 },
];

const setup = () => {
  const setTasks = vi.fn();
  const commitDirect = vi.fn();
  const teams = [{ id: 'team' }];
  const { result } = renderHook(() =>
    useTaskActions(setTasks, vi.fn(), commitDirect, () => ({ tasks: existing, teams })));
  return { actions: result.current, setTasks, commitDirect, teams };
};

const blank = { notes: '', todos: [], dueDate: null, done: false, milestone: false, dependsOn: [] };

describe('useTaskActions duplicate', () => {
  it('should_point_to_the_copies_of_predecessors_duplicated_along', () => {
    const tasks = [
      { id: 'a', teamId: null, position: 0 },
      { id: 'b', teamId: null, position: 1, dependsOn: ['a', 'other'] },
    ];
    const setTasks = vi.fn();
    const { result } = renderHook(() => useTaskActions(setTasks, vi.fn(), vi.fn(), () => ({ tasks, teams: [] })));

    const [copyOfA] = result.current.duplicateTasks(['a', 'b']);

    expect(setTasks.mock.calls[0][0][3].dependsOn).toEqual([copyOfA, 'other']);
  });
});

describe('useTaskActions task creation', () => {
  beforeEach(() => vi.spyOn(crypto, 'randomUUID').mockReturnValue('new-id'));
  afterEach(() => vi.restoreAllMocks());

  it('adds a task with all default fields', () => {
    const { actions, setTasks, commitDirect, teams } = setup();

    expect(actions.addTask('T', VIEW_START)).toBe('new-id');

    const tasks = setTasks.mock.calls[0][0];
    expect(tasks).toHaveLength(3);
    expect(tasks[2]).toStrictEqual({
      ...blank, id: 'new-id', title: 'T', startDate: VIEW_START.toISOString(), duration: 2,
      color: colors[2], teamId: null, laneId: null, position: 8,
    });
    expect(commitDirect).toHaveBeenCalledWith(tasks, teams);
  });

  it('adds a task to a team lane', () => {
    const { actions, setTasks } = setup();

    actions.addTask('T', VIEW_START, 'team', 'lane');

    expect(setTasks.mock.calls[0][0][2]).toStrictEqual({
      ...blank, id: 'new-id', title: 'T', startDate: VIEW_START.toISOString(), duration: 2,
      color: colors[2], teamId: 'team', laneId: 'lane', position: 5,
    });
  });

  it('adds a staging task with all default fields', () => {
    const { actions, setTasks, commitDirect, teams } = setup();

    actions.addStagingTask('S', 'team', VIEW_START.toISOString());

    const tasks = setTasks.mock.calls[0][0];
    expect(tasks).toHaveLength(3);
    expect(tasks[2]).toStrictEqual({
      ...blank, id: 'new-id', title: 'S', startDate: VIEW_START.toISOString(), duration: STAGING_TASK_DURATION,
      color: colors[2], teamId: 'team', laneId: null, position: 5,
    });
    expect(commitDirect).toHaveBeenCalledWith(tasks, teams);
  });
});
