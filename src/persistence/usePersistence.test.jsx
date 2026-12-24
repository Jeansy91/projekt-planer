// @vitest-environment jsdom
import { validateProject } from '../utils/validateProject';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useEffect, useRef, useState } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { usePersistence } from './usePersistence';
import { useLiveProject } from '../hooks/useProjectState';
import { useUndoRedo } from '../hooks/useUndoRedo';
import { loadProjectFromLS, loadProjectList, deleteProjectFromLS, saveProjectToLS } from '../data/localStorage';
import { saveHistory } from '../data/historyDB';

vi.mock('../data/historyDB', () => ({ saveHistory: vi.fn(async () => {}), deleteHistory: vi.fn(async () => {}) }));

const stateWith = (projectTitle) => ({ projectId: 'P1', projectTitle, tasks: [], teams: [] });

const fakeFileHandle = () => {
  const writes = [];
  return {
    writes,
    createWritable: async () => ({ write: async (data) => { writes.push(JSON.parse(data)); }, close: async () => {} }),
  };
};

const renderPersistence = (props) => renderHook((p) => usePersistence(p), {
  initialProps: {
    state: stateWith('Plan'), storageType: 'local', fileHandle: null,
    setSaveStatus: vi.fn(), initialLoadDone: { current: true }, includeHistoryInFile: false,
    ...props,
  },
});

describe('usePersistence — pending saves', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('should_write_a_pending_save_when_unmounted', () => {
    const { unmount } = renderPersistence();
    unmount();
    expect(loadProjectFromLS('P1')?.title).toBe('Plan');
  });

  it('should_write_before_the_next_view_reads_the_project_list', () => {
    let leave;
    let listed;
    const Project = () => {
      usePersistence({
        state: stateWith('Plan'), storageType: 'local', fileHandle: null,
        setSaveStatus: () => {}, initialLoadDone: { current: true },
      });
      return null;
    };
    const Router = () => {
      const [isHome, setIsHome] = useState(false);
      leave = () => setIsHome(true);
      useEffect(() => { if (isHome) listed = loadProjectList(); }, [isHome]);
      return isHome ? null : <Project />;
    };
    render(<Router />);
    act(() => leave());
    expect(listed.map(p => p.title)).toEqual(['Plan']);
  });

  it('should_not_bring_back_a_project_deleted_after_leaving', () => {
    const { unmount } = renderPersistence();
    unmount();
    deleteProjectFromLS('P1');
    vi.advanceTimersByTime(5000);
    expect(loadProjectFromLS('P1')).toBeNull();
  });

  it('should_complete_a_pending_file_write_when_unmounted', async () => {
    const fileHandle = fakeFileHandle();
    const { unmount } = renderPersistence({ storageType: 'file', fileHandle });
    unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fileHandle.writes.map(w => w.projectTitle)).toEqual(['Plan']);
  });

  it('should_write_a_pending_save_to_the_previous_target_when_the_target_changes', async () => {
    const first = fakeFileHandle();
    const second = fakeFileHandle();
    const props = {
      state: stateWith('Plan'), storageType: 'file', fileHandle: first,
      setSaveStatus: vi.fn(), initialLoadDone: { current: true }, includeHistoryInFile: false,
    };
    const { rerender } = renderPersistence(props);
    rerender({ ...props, fileHandle: second });
    await vi.advanceTimersByTimeAsync(5000);
    expect(first.writes).toHaveLength(1);
    expect(second.writes).toHaveLength(0);
  });
});

describe('usePersistence — project deleted in another tab', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    saveHistory.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const props = (projectTitle, setSaveStatus) => ({
    state: { ...stateWith(projectTitle), history: [] }, storageType: 'local', fileHandle: null,
    setSaveStatus, initialLoadDone: { current: true }, includeHistoryInFile: false,
  });

  it('should_not_recreate_a_saved_project_and_report_it', () => {
    const setSaveStatus = vi.fn();
    const { rerender } = renderPersistence(props('Plan', setSaveStatus));
    vi.advanceTimersByTime(500);
    deleteProjectFromLS('P1');
    saveHistory.mockClear();

    rerender(props('Edited', setSaveStatus));
    vi.advanceTimersByTime(500);

    expect(loadProjectFromLS('P1')).toBeNull();
    expect(loadProjectList()).toEqual([]);
    expect(saveHistory).not.toHaveBeenCalled();
    expect(setSaveStatus).toHaveBeenLastCalledWith('deleted');
  });

  it('should_not_recreate_an_opened_project_that_was_not_saved_again_yet', () => {
    saveProjectToLS('P1', 'Plan', [], []);
    const { unmount } = renderPersistence(props('Plan', vi.fn()));
    deleteProjectFromLS('P1');
    unmount();

    expect(loadProjectFromLS('P1')).toBeNull();
    expect(loadProjectList()).toEqual([]);
  });
});

describe('usePersistence — leaving with a pending history entry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(saveHistory).mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // The order of the hooks in App: the store's effects come before persistence
  const renderProject = (initialLoadDone) => renderHook(() => {
    const { tasks, setTasks, teams, setTeams, live } = useLiveProject({ tasks: [], teams: [], title: 'Plan' });
    const [history, setHistory] = useState([]);
    const historyRef = useRef(history);
    useEffect(() => { historyRef.current = history; }, [history]);
    useUndoRedo({
      tasks, teams, setTasks, setTeams, projectId: 'P1', projectTitle: 'Plan', setProjectTitle: () => {},
      setHistory, user: null, historyRef, live,
    });
    usePersistence({
      state: { ...stateWith('Plan'), tasks, teams, history }, storageType: 'local', fileHandle: null,
      setSaveStatus: () => {}, initialLoadDone, includeHistoryInFile: false, historyRef,
    });
    return { setTasks };
  });

  it('should_save_the_entry_that_is_still_debounced', () => {
    const { result, unmount } = renderProject({ current: true });
    act(() => { result.current.setTasks([{ id: 'a', title: 'A' }]); });
    // The state is saved by now, the entry not yet committed
    act(() => { vi.advanceTimersByTime(600); });
    unmount();

    expect(saveHistory).toHaveBeenLastCalledWith('P1', [expect.objectContaining({ action: 'created', entityId: 'a' })]);
    expect(loadProjectFromLS('P1').tasks).toHaveLength(1);
  });

  it.each(['beforeunload', 'pagehide'])('should_save_the_debounced_entry_once_on_%s', (type) => {
    const { result, unmount } = renderProject({ current: true });
    act(() => { result.current.setTasks([{ id: 'a', title: 'A' }]); });
    act(() => { vi.advanceTimersByTime(600); });
    vi.mocked(saveHistory).mockClear();

    // Nothing renders while the page unloads
    window.dispatchEvent(new Event(type));
    expect(saveHistory).toHaveBeenCalledExactlyOnceWith('P1', [expect.objectContaining({ action: 'created', entityId: 'a' })]);

    act(() => { vi.advanceTimersByTime(5000); });
    unmount();
    expect(vi.mocked(saveHistory).mock.lastCall[1]).toHaveLength(1);
  });
});

describe('usePersistence — opened file', () => {
  beforeEach(() => vi.useFakeTimers());

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const content = { viewStartDate: '2020-01-06', weeksShown: 8, history: [] };
  const state = {
    ...stateWith('Plan'), history: [], viewStartDate: '2025-01-06', weeksShown: 12, density: 0,
    teams: [{ id: 's', viewMode: 'swimlane' }],
    tasks: [{ id: 'a', teamId: 's', laneId: null, duration: 1, startDate: '2020-01-06T00:00:00.000Z' }],
  };
  const open = () => {
    const fileHandle = fakeFileHandle();
    const props = {
      state, storageType: 'file', fileHandle, openedFile: { handle: fileHandle, content },
      setSaveStatus: vi.fn(), initialLoadDone: { current: true }, includeHistoryInFile: true,
    };
    return { ...renderPersistence(props), props, writes: fileHandle.writes };
  };

  it('should_not_write_the_file_without_a_change', async () => {
    const { rerender, unmount, props, writes } = open();
    // Automatic updates after loading: copied list, rebased staging row, density of the user
    rerender({ ...props, state: { ...state, density: 1, tasks: [{ ...state.tasks[0], startDate: '2025-01-06T00:00:00.000Z' }] } });
    await vi.advanceTimersByTimeAsync(5000);
    window.dispatchEvent(new Event('beforeunload'));
    unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toEqual([]);
  });

  it('should_not_write_back_start_dates_read_in_another_time_zone', async () => {
    const timeZone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      // Written in Berlin, loaded like an opened file
      const file = { tasks: [{ id: 'a', teamId: null, duration: 1, startDate: '2026-12-27T23:00:00.000Z' }], teams: [] };
      const loaded = { ...state, ...validateProject(file), viewStartDate: state.viewStartDate };
      const fileHandle = fakeFileHandle();
      const props = {
        state: loaded, storageType: 'file', fileHandle, openedFile: { handle: fileHandle, content: file },
        setSaveStatus: vi.fn(), initialLoadDone: { current: true },
      };
      const { rerender } = renderPersistence(props);
      rerender({ ...props, state: { ...loaded, tasks: [...loaded.tasks] } });
      await vi.advanceTimersByTimeAsync(5000);
      expect(fileHandle.writes).toEqual([]);

      rerender({ ...props, state: { ...loaded, projectTitle: 'Renamed' } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(fileHandle.writes.at(-1).tasks[0].startDate).toBe('2026-12-28T05:00:00.000Z');
    } finally {
      if (timeZone === undefined) delete process.env.TZ;
      else process.env.TZ = timeZone;
    }
  });

  it('should_keep_the_view_values_of_the_file_until_the_view_changes', async () => {
    const { rerender, props, writes } = open();
    rerender({ ...props, state: { ...state, projectTitle: 'Renamed' } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes.at(-1)).toMatchObject({ projectTitle: 'Renamed', viewStartDate: '2020-01-06', weeksShown: 8, history: [] });

    rerender({ ...props, state: { ...state, weeksShown: 26 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes.at(-1)).toMatchObject({ projectTitle: 'Plan', viewStartDate: '2020-01-06', weeksShown: 26 });
  });
});
