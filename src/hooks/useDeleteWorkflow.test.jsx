// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDeleteWorkflow } from './useDeleteWorkflow';

const week = (n) => new Date(Date.UTC(2026, 0, 5 + n * 7)).toISOString();
const task = (id, overrides = {}) => ({ id, teamId: 'T', laneId: null, startDate: week(0), duration: 1, ...overrides });
const teams = [{ id: 'T', viewMode: 'swimlane' }, { id: 'G', viewMode: 'gantt' }];

const tasks = [
  task('deleted', { startDate: week(2) }),
  task('last', { startDate: week(8), duration: 1 }),
  task('lane', { laneId: 'L', startDate: week(7) }),
  task('first', { startDate: week(4), duration: 2 }),
  task('gantt', { teamId: 'G', startDate: week(3) }),
];

const remove = (taskId, editingTaskId = null) => {
  const setTasks = vi.fn();
  const setEditingTaskId = vi.fn();
  const deleteTask = vi.fn();
  const { result } = renderHook(() =>
    useDeleteWorkflow({ tasks, teams, setTasks, editingTaskId, setEditingTaskId, deleteTask, viewStartDateIso: week(1) }));
  act(() => result.current.deleteTaskWithCompact(taskId));
  return { setTasks, setEditingTaskId, deleteTask };
};

describe('useDeleteWorkflow deleteTaskWithCompact', () => {
  it('should_compact_the_staging_row_from_the_view_start_after_deleting_a_staging_task', () => {
    const { setTasks, deleteTask } = remove('deleted');

    expect(deleteTask).toHaveBeenCalledWith('deleted');
    const remaining = tasks.filter(t => t.id !== 'deleted');
    expect(setTasks.mock.calls[0][0](remaining)).toEqual([
      { ...remaining[0], startDate: week(3) },
      remaining[1],
      { ...remaining[2], startDate: week(1) },
      remaining[3],
    ]);
  });

  it('should_keep_the_tasks_when_the_staging_row_is_empty', () => {
    const { setTasks } = remove('deleted');
    const remaining = tasks.filter(t => t.laneId);

    expect(setTasks.mock.calls[0][0](remaining)).toBe(remaining);
  });

  it.each(['lane', 'gantt'])('should_not_compact_after_deleting_the_%s_task', (id) => {
    expect(remove(id).setTasks).not.toHaveBeenCalled();
  });

  it('should_close_the_editor_of_the_deleted_task', () => {
    expect(remove('lane', 'lane').setEditingTaskId).toHaveBeenCalledWith(null);
    expect(remove('lane', 'gantt').setEditingTaskId).not.toHaveBeenCalled();
  });
});
