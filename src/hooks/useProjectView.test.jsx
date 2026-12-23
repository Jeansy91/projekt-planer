// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useProjectViewSave } from './useProjectView';

const collapsedTeamIds = [];

const renderViewSave = (sbProject) => renderHook((props) => useProjectViewSave({
  enabled: true, sbProject, viewStartDate: '2026-01-05', collapsedTeamIds, unassignedCollapsed: false, ...props,
}), { initialProps: { projectId: 'p1', weeksShown: 12 } });

describe('useProjectViewSave — leaving', () => {
  let sbProject;

  beforeEach(() => {
    vi.useFakeTimers();
    sbProject = { saveUserProjectSettings: vi.fn(async () => {}) };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const changeView = (rerender) => {
    rerender({ projectId: 'p1', weeksShown: 20 });
  };

  const expected = ['p1', { viewStartDate: '2026-01-05', weeksShown: 20, collapsedTeamIds, unassignedCollapsed: false }];

  it('should_save_a_pending_change_when_unmounted', () => {
    const { rerender, unmount } = renderViewSave(sbProject);
    changeView(rerender);
    unmount();

    expect(sbProject.saveUserProjectSettings).toHaveBeenCalledExactlyOnceWith(...expected);
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserProjectSettings).toHaveBeenCalledOnce();
  });

  it('should_save_a_pending_change_for_the_project_that_is_left', () => {
    const { rerender } = renderViewSave(sbProject);
    changeView(rerender);
    rerender({ projectId: 'p2', weeksShown: 20 });

    expect(sbProject.saveUserProjectSettings).toHaveBeenCalledExactlyOnceWith(...expected);
  });
});

describe('useProjectViewSave — loading', () => {
  let sbProject;

  beforeEach(() => {
    vi.useFakeTimers();
    sbProject = { saveUserProjectSettings: vi.fn(async () => {}) };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const settings = (weeksShown) => ({ viewStartDate: '2026-01-05', weeksShown, collapsedTeamIds, unassignedCollapsed: false });

  it('should_save_the_first_change_but_not_the_loaded_view', () => {
    const { rerender } = renderViewSave(sbProject);
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserProjectSettings).not.toHaveBeenCalled();

    rerender({ projectId: 'p1', weeksShown: 16 });
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserProjectSettings).toHaveBeenCalledExactlyOnceWith('p1', settings(16));
  });

  it('should_save_the_first_change_but_not_the_loaded_view_after_a_project_switch', () => {
    const { rerender } = renderViewSave(sbProject);
    rerender({ projectId: 'p2', weeksShown: 26 });
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserProjectSettings).not.toHaveBeenCalled();

    rerender({ projectId: 'p2', weeksShown: 16 });
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserProjectSettings).toHaveBeenCalledExactlyOnceWith('p2', settings(16));
  });
});
