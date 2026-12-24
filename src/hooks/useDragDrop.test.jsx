// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useDragDrop } from './useDragDrop';

const hover = vi.hoisted(() => ({ target: null }));
vi.mock('../utils/hoverDetection', () => ({ detectHoverTarget: () => hover.target }));
beforeEach(() => { hover.target = { teamId: null, insertIndex: 0 }; });

const task = { id: 't1', teamId: null, startDate: '2026-01-05T00:00:00.000Z', duration: 2, position: 0 };

const touch = (target, type, x) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.touches = [{ clientX: x, clientY: 0 }];
  event.changedTouches = event.touches;
  act(() => { target.dispatchEvent(event); });
};

describe('useDragDrop — touchcancel', () => {
  afterEach(cleanup);

  it('should_end_the_drag_without_committing', () => {
    const setTasks = vi.fn();
    const commitDirect = vi.fn();
    const element = document.createElement('div');
    const containerRef = { current: document.createElement('div') };
    const tasks = [task];
    const teams = [];
    const { result } = renderHook(() => useDragDrop({
      tasks, teams, setTasks, commitDirect, containerRef, weeksShown: 10, containerWidth: 1000,
      ROW_HEIGHT: 36, ROW_GAP: 8, flushPending: () => {}, getSnapshot: () => ({ teams }),
    }));
    act(() => result.current.handleTouchStart(
      { touches: [{ clientX: 0, clientY: 0 }], target: element, stopPropagation: () => {}, preventDefault: () => {} },
      task, 'move', [],
    ));
    touch(element, 'touchmove', 300);
    expect(result.current.dragPreview).not.toBeNull();

    touch(element, 'touchcancel', 300);

    expect(result.current.dragState).toBeNull();
    expect(result.current.dragPreview).toBeNull();
    expect(setTasks).not.toHaveBeenCalled();
    expect(commitDirect).not.toHaveBeenCalled();
  });
});

describe('useDragDrop — changes of others during a drag', () => {
  afterEach(cleanup);

  const WEEK = 100;
  const other = { id: 't2', teamId: null, name: 'Other', startDate: '2026-03-02T00:00:00.000Z', duration: 1, position: 1 };

  // state plays the store: `change` is an update arriving from the cloud
  const startDrag = ({ tasks = [task, other], teams = [], type = 'move', clicked = tasks[0], selected = [] } = {}) => {
    const state = { tasks, teams };
    const spies = { setTasks: vi.fn(), commitDirect: vi.fn(), onResizeCommit: vi.fn() };
    const containerRef = { current: document.createElement('div') };
    const view = renderHook(() => useDragDrop({
      ...spies, ...state, containerRef, weeksShown: 10, containerWidth: 1000,
      ROW_HEIGHT: 36, ROW_GAP: 8, flushPending: () => {}, getSnapshot: () => state,
    }));
    const mouse = (name, x) => act(() => { window.dispatchEvent(new MouseEvent(name, { clientX: x })); });
    act(() => view.result.current.handleMouseDown(
      { clientX: 0, clientY: 0, stopPropagation: () => {}, preventDefault: () => {} }, clicked, type, selected,
    ));
    mouse('mousemove', WEEK);
    return {
      ...spies,
      result: view.result,
      change: (next) => { Object.assign(state, next); view.rerender(); },
      preview: () => view.result.current.dragPreview.previewTasks,
      drop: () => mouse('mouseup', WEEK),
    };
  };
  const dropped = (drag) => drag.setTasks.mock.calls[0][0];
  const byId = (tasks, id) => tasks.find(t => t.id === id);
  const weekLater = new Date(task.startDate);
  weekLater.setDate(weekLater.getDate() + 7);

  it('should_apply_the_own_move_to_the_current_tasks', () => {
    const drag = startDrag();
    const added = { ...other, id: 't3', position: 2 };
    drag.change({ tasks: [{ ...task, name: 'Renamed' }, { ...other, name: 'Changed' }, added] });
    const preview = drag.preview();

    drag.drop();

    expect(byId(dropped(drag), 't1')).toMatchObject({ name: 'Renamed', startDate: weekLater.toISOString() });
    expect(byId(dropped(drag), 't2').name).toBe('Changed');
    expect(byId(dropped(drag), 't3')).toBeDefined();
    expect(dropped(drag).map(({ position, ...t }) => t)).toEqual(preview.map(({ position, ...t }) => t));
    expect(drag.commitDirect).toHaveBeenCalledWith(dropped(drag), []);
  });

  it.each(['move', 'resize-right'])('should_neither_revive_nor_record_a_deleted_task_on_%s', (type) => {
    const drag = startDrag({ type });
    drag.change({ tasks: [other] });
    expect(drag.preview()).toEqual([other]);

    drag.drop();

    expect(drag.setTasks).not.toHaveBeenCalled();
    expect(drag.commitDirect).not.toHaveBeenCalled();
    expect(drag.onResizeCommit).not.toHaveBeenCalled();
    expect(drag.result.current.dragState).toBeNull();
  });

  it('should_move_the_rest_of_a_selection_without_the_deleted_task', () => {
    const drag = startDrag({ selected: ['t1', 't2'] });
    drag.change({ tasks: [other] });

    drag.drop();

    expect(dropped(drag).map(t => t.id)).toEqual(['t2']);
    expect(dropped(drag)[0].startDate).not.toBe(other.startDate);
  });

  const lanes = (ids) => ({ id: 's', viewMode: 'swimlane', lanes: ids.map(id => ({ id })) });

  it.each([
    ['team', { teamId: 'g', insertIndex: 0 }, [{ id: 'g', viewMode: 'gantt' }], []],
    ['lane', { teamId: 's', laneId: 'l1' }, [lanes(['l1'])], [lanes([])]],
    ['staging_team', { teamId: 's' }, [lanes([])], []],
  ])('should_not_drop_into_a_deleted_%s', (_, target, before, after) => {
    hover.target = target;
    const drag = startDrag({ teams: before });
    drag.change({ teams: after });
    expect(drag.preview()).toEqual([task, other]);

    drag.drop();

    expect(drag.setTasks).not.toHaveBeenCalled();
    expect(drag.commitDirect).not.toHaveBeenCalled();
  });

  it('should_resolve_resize_collisions_in_the_lane_the_task_is_in_now', () => {
    const inLane = { ...task, teamId: 's', laneId: 'l1' };
    const neighbor = { ...other, teamId: 's', laneId: 'l2', startDate: '2026-01-19T00:00:00.000Z' };
    const drag = startDrag({ tasks: [inLane, neighbor], teams: [lanes(['l1', 'l2'])], type: 'resize-right' });
    drag.change({ tasks: [{ ...inLane, laneId: 'l2' }, neighbor] });

    drag.drop();

    expect(byId(dropped(drag), 't1')).toMatchObject({ laneId: 'l2', duration: 3 });
    expect(new Date(byId(dropped(drag), 't2').startDate).getTime()).toBeGreaterThan(new Date(neighbor.startDate).getTime());
  });
});
