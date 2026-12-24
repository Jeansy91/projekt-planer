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

describe('useDragDrop — drop position after changes of others', () => {
  afterEach(cleanup);

  const make = (id, week, extra) => ({
    id, teamId: null, duration: 1, position: week, startDate: new Date(2026, 0, 5 + week * 7).toISOString(), ...extra,
  });
  const rows = {
    gantt: { teams: [], make, ids: (tasks) => tasks.map(t => t.id), target: (index) => ({ teamId: null, insertIndex: index }) },
    staging: {
      teams: [{ id: 's', viewMode: 'swimlane', lanes: [] }],
      make: (id, week) => make(id, week, { teamId: 's', laneId: null }),
      ids: (tasks) => [...tasks].sort((a, b) => new Date(a.startDate) - new Date(b.startDate)).map(t => t.id),
      target: (index) => ({ teamId: 's', insertIndex: 0, stagingInsertIndex: index }),
    },
  };

  // Drags `d` to the given index among a, b, c, then `change` arrives before the drop
  const dropAt = (row, index, change) => {
    hover.target = row.target(index);
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, week) => row.make(id, week));
    const state = { tasks: [a, b, c, d], teams: row.teams };
    const setTasks = vi.fn();
    const containerRef = { current: document.createElement('div') };
    const view = renderHook(() => useDragDrop({
      ...state, setTasks, containerRef, weeksShown: 10, containerWidth: 1000,
      ROW_HEIGHT: 36, ROW_GAP: 8, flushPending: () => {}, getSnapshot: () => state,
    }));
    const mouse = (name) => act(() => { window.dispatchEvent(new MouseEvent(name, { clientX: 0, clientY: 100 })); });
    act(() => view.result.current.handleMouseDown(
      { clientX: 0, clientY: 0, stopPropagation: () => {}, preventDefault: () => {} }, d, 'move', [],
    ));
    mouse('mousemove');
    state.tasks = change(state.tasks, row);
    view.rerender();
    const preview = row.ids(view.result.current.dragPreview.previewTasks);
    const shownIndex = view.result.current.hoverTarget.insertIndex;
    mouse('mouseup');
    const dropped = row.ids(setTasks.mock.calls[0][0]);
    expect(preview).toEqual(dropped);
    return { dropped, shownIndex };
  };

  const without = (...ids) => (tasks) => tasks.filter(t => !ids.includes(t.id));
  const addedOnTop = (tasks, row) => [row.make('x', -1), ...tasks];

  describe.each(Object.keys(rows))('in %s', (kind) => {
    it.each([
      ['nothing_changes', 1, (tasks) => tasks, ['a', 'd', 'b', 'c']],
      ['a_task_above_is_deleted', 2, without('a'), ['b', 'd', 'c']],
      ['a_task_is_added_above', 1, addedOnTop, ['x', 'a', 'd', 'b', 'c']],
      ['the_next_neighbor_is_deleted', 1, without('b'), ['a', 'd', 'c']],
      ['the_next_neighbor_and_one_above_are_deleted', 1, without('a', 'b'), ['d', 'c']],
      ['all_following_neighbors_are_deleted', 2, without('c'), ['a', 'b', 'd']],
      ['a_task_is_added_after_the_end', 3, (tasks, row) => [...tasks, row.make('x', 9)], ['a', 'b', 'c', 'd', 'x']],
    ])('should_drop_beside_the_same_neighbors_when_%s', (_, index, change, expected) => {
      expect(dropAt(rows[kind], index, change).dropped).toEqual(expected);
    });
  });

  it('should_show_the_dragged_task_where_it_will_be_dropped', () => {
    expect(dropAt(rows.gantt, 2, without('a')).shownIndex).toBe(1);
  });
});
