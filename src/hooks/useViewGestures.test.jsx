// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useViewGestures } from './useViewGestures';

const touch = (target, type, x) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.touches = x === undefined ? [] : [{ clientX: x, clientY: 0 }];
  target.dispatchEvent(event);
};

const setup = (canEdit) => {
  const container = document.body.appendChild(document.createElement('div'));
  const task = container.appendChild(document.createElement('div'));
  task.dataset.taskId = 't1';
  const resizeHandle = task.appendChild(document.createElement('div'));
  const shiftView = vi.fn();
  renderHook(() => useViewGestures({
    containerRef: { current: container }, setWeeksShown: vi.fn(),
    shiftViewRef: { current: shiftView }, maxWeeks: 52, canEdit,
  }));
  const swipe = (target) => {
    touch(target, 'touchstart', 300);
    touch(target, 'touchmove', 100);
    touch(target, 'touchend');
  };
  return { container, task, resizeHandle, shiftView, swipe };
};

describe('useViewGestures — touch swipe', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  it('should_not_swipe_when_a_task_or_its_resize_handle_is_dragged', () => {
    const { task, resizeHandle, shiftView, swipe } = setup(true);
    swipe(task);
    swipe(resizeHandle);
    expect(shiftView).not.toHaveBeenCalled();
  });

  it('should_swipe_on_the_empty_grid', () => {
    const { container, shiftView, swipe } = setup(true);
    swipe(container);
    expect(shiftView).toHaveBeenCalledWith(1);
  });

  it('should_swipe_on_a_task_without_edit_rights', () => {
    const { task, shiftView, swipe } = setup(false);
    swipe(task);
    expect(shiftView).toHaveBeenCalledWith(1);
  });

  it('should_forget_an_unfinished_swipe_when_a_task_is_touched', () => {
    const { container, task, shiftView } = setup(true);
    touch(container, 'touchstart', 300);
    touch(task, 'touchstart', 300);
    touch(task, 'touchmove', 100);
    expect(shiftView).not.toHaveBeenCalled();
  });

  it('should_end_the_swipe_when_the_touch_is_cancelled', () => {
    const { container, shiftView } = setup(true);
    touch(container, 'touchstart', 300);
    touch(container, 'touchcancel');
    touch(container, 'touchmove', 100);
    expect(shiftView).not.toHaveBeenCalled();
  });
});

describe('useViewGestures — zoom with a stored value above the limit', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  const zoom = (deltaY) => {
    const container = document.body.appendChild(document.createElement('div'));
    let weeks = 52;
    renderHook(() => useViewGestures({
      containerRef: { current: container }, setWeeksShown: (update) => { weeks = update(weeks); },
      shiftViewRef: { current: vi.fn() }, maxWeeks: 12, canEdit: true,
    }));
    container.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, cancelable: true }));
    return weeks;
  };

  it('should_zoom_in_from_the_shown_weeks', () => {
    expect(zoom(-100)).toBe(11);
  });

  it('should_keep_the_stored_weeks_when_zooming_out_at_the_limit', () => {
    expect(zoom(100)).toBe(52);
  });
});
