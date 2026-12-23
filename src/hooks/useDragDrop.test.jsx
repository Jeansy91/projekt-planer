// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useDragDrop } from './useDragDrop';

vi.mock('../utils/hoverDetection', () => ({ detectHoverTarget: () => ({ teamId: null, insertIndex: 0 }) }));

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
