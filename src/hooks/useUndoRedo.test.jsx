// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { useUndoRedo } from './useUndoRedo';

// Composes useUndoRedo with React state slots so a test can drive the hook
// the way App.jsx does: setTasks/setTeams flow back into the hook on rerender.
const setup = ({
  initialTasks = [],
  initialTeams = [],
  initialTitle = 'Untitled',
  projectId = 'p1',
  user = { id: 'u1' },
} = {}) => {
  return renderHook(() => {
    const [tasks, setTasks] = useState(initialTasks);
    const [teams, setTeams] = useState(initialTeams);
    const [projectTitle, setProjectTitle] = useState(initialTitle);
    const [history, setHistory] = useState([]);
    const undo = useUndoRedo(
      tasks, teams, setTasks, setTeams, projectId, projectTitle, setProjectTitle,
      setHistory, user, undefined, undefined, { current: history }
    );
    return { tasks, setTasks, teams, setTeams, projectTitle, setProjectTitle, history, undo };
  });
};

const task = (id, overrides = {}) => ({
  id, title: `T-${id}`, startDate: '2026-01-05', duration: 1,
  color: 'blue', teamId: null, laneId: null, notes: '', position: 0,
  ...overrides,
});

describe('useUndoRedo — debounced commits', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('records a history entry after the debounce window', () => {
    const { result } = setup();
    act(() => { result.current.setTasks([task('a')]); });
    expect(result.current.history).toHaveLength(0); // not yet debounced

    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0]).toMatchObject({ action: 'created', entityType: 'task', entityId: 'a' });
  });

  it('coalesces rapid edits into a single debounced entry', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'B' })]); });
    act(() => { vi.advanceTimersByTime(400); });
    act(() => { result.current.setTasks([task('a', { title: 'C' })]); });
    act(() => { vi.advanceTimersByTime(900); });

    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0].changes.title).toEqual({ from: 'A', to: 'C' });
  });

  it('skips detection when suppressDetection is called', () => {
    const { result } = setup();
    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks([task('a')]);
    });
    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.history).toHaveLength(0);
  });

  it('should_record_the_next_change_after_a_suppressed_update_that_changed_nothing', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks(prev => prev);
    });
    act(() => { result.current.setTasks([task('a', { title: 'B' })]); });
    act(() => { vi.advanceTimersByTime(900); });

    expect(result.current.history).toHaveLength(1);
    expect(result.current.undo.undoDepth).toBe(1);
  });

  it('should_keep_a_pending_change_when_an_update_that_changes_nothing_is_suppressed', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'B' })]); });
    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks(prev => prev);
    });
    act(() => { vi.advanceTimersByTime(900); });

    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0].changes.title).toEqual({ from: 'A', to: 'B' });
  });

  it('should_suppress_only_the_automatic_change_while_a_change_is_pending', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'B' })]); });
    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks(prev => [...prev, task('remote')]);
    });
    act(() => { vi.advanceTimersByTime(900); });

    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0]).toMatchObject({ entityId: 'a', changes: { title: { from: 'A', to: 'B' } } });
    expect(result.current.undo.undoDepth).toBe(1);
  });

  it('flushPending commits without waiting for the debounce', () => {
    const { result } = setup();
    act(() => { result.current.setTasks([task('a')]); });
    expect(result.current.history).toHaveLength(0);
    act(() => { result.current.undo.flushPending(); });
    expect(result.current.history).toHaveLength(1);
  });
});

describe('useUndoRedo — undo / redo', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('undo reverts the last committed change and populates redo', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'A2' })]); });
    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.undo.canUndo).toBe(true);

    act(() => { result.current.undo.undo(); });
    expect(result.current.tasks[0].title).toBe('A');
    expect(result.current.undo.canRedo).toBe(true);
    expect(result.current.history).toHaveLength(0);

    act(() => { result.current.undo.redo(); });
    expect(result.current.tasks[0].title).toBe('A2');
    expect(result.current.history).toHaveLength(1);
  });

  it('a new edit clears the redo stack', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'A2' })]); });
    act(() => { vi.advanceTimersByTime(900); });
    act(() => { result.current.undo.undo(); });
    expect(result.current.undo.canRedo).toBe(true);

    act(() => { result.current.setTasks([task('a', { title: 'A3' })]); });
    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.undo.canRedo).toBe(false);
  });
});

describe('useUndoRedo — commitDirect', () => {
  it('commits immediately and skips debounce', () => {
    const { result } = setup({ initialTasks: [task('a')] });
    const next = [task('a'), task('b')];
    act(() => {
      result.current.setTasks(next);
      result.current.undo.commitDirect(next, result.current.teams);
    });
    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0]).toMatchObject({ action: 'created', entityId: 'b' });
  });
});

describe('useUndoRedo — project switch', () => {
  it('clears undo / redo stacks on project id change', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ pid }) => {
      const [tasks, setTasks] = useState([task('a')]);
      const [teams, setTeams] = useState([]);
      const [title, setTitle] = useState('p');
      const [history, setHistory] = useState([]);
      const undo = useUndoRedo(
        tasks, teams, setTasks, setTeams, pid, title, setTitle,
        setHistory, { id: 'u1' }, undefined, undefined, { current: history }
      );
      return { tasks, setTasks, undo, history };
    }, { initialProps: { pid: 'p1' } });

    act(() => { result.current.setTasks([task('a'), task('b')]); });
    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.undo.canUndo).toBe(true);

    act(() => { rerender({ pid: 'p2' }); });
    expect(result.current.undo.canUndo).toBe(false);
    expect(result.current.undo.canRedo).toBe(false);
    vi.useRealTimers();
  });
});

describe('useUndoRedo — restoreToEntry', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('restores to an in-session entry via snapshot', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'A2' })]); });
    act(() => { vi.advanceTimersByTime(900); });
    act(() => { result.current.setTasks([task('a', { title: 'A3' })]); });
    act(() => { vi.advanceTimersByTime(900); });

    const firstEntry = result.current.history[result.current.history.length - 1];
    act(() => { result.current.undo.restoreToEntry(firstEntry.id); });
    expect(result.current.tasks[0].title).toBe('A2');
  });

  it('canRestoreEntry returns false for the most recent entry (no-op)', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'A2' })]); });
    act(() => { vi.advanceTimersByTime(900); });
    const newest = result.current.history[0];
    expect(result.current.undo.canRestoreEntry(newest.id)).toBe(false);
  });
});

describe('useUndoRedo — restoring a stored action with several entries', () => {
  const entry = (id, timestamp, entityId) => ({
    id, timestamp, userId: 'u1', action: 'created', entityType: 'task', entityId,
  });
  // newest first, as loaded from a former session
  const stored = [entry('e3', '2026-01-03', 'c'), entry('e2b', '2026-01-02', 'b'), entry('e2a', '2026-01-02', 'a')];

  const renderStored = (history) => renderHook(() => {
    const [tasks, setTasks] = useState([task('a'), task('b'), task('c')]);
    const [teams, setTeams] = useState([]);
    const [entries, setHistory] = useState(history);
    const undo = useUndoRedo(
      tasks, teams, setTasks, setTeams, 'p1', 'p', () => {}, setHistory, { id: 'u1' }, undefined, undefined, { current: entries }
    );
    return { tasks, history: entries, undo };
  });

  it('should_keep_all_entries_of_the_restored_action', () => {
    const { result } = renderStored(stored);
    act(() => { result.current.undo.restoreToEntry('e2a'); });

    expect(result.current.tasks.map(t => t.id)).toEqual(['a', 'b']);
    expect(result.current.history.map(e => e.id)).toEqual(['e2b', 'e2a']);
  });

  it('should_not_offer_to_restore_the_newest_action', () => {
    const { result } = renderStored(stored.slice(1));

    expect(result.current.undo.canRestoreEntry('e2a')).toBe(false);
  });
});

describe('useUndoRedo — changes of others', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const edit = (result, id, updates) => {
    act(() => { result.current.setTasks(prev => prev.map(t => (t.id === id ? { ...t, ...updates } : t))); });
    act(() => { vi.advanceTimersByTime(900); });
  };
  // As Cloud sync applies a remote event
  const remote = (result, update) => {
    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks(update);
    });
  };
  const change = (id, updates) => prev => prev.map(t => (t.id === id ? { ...t, ...updates } : t));
  const fields = (result) => result.current.tasks.map(t => `${t.id}:${t.title}:${t.color}`);

  it('should_keep_changes_of_others_across_undo_and_redo_of_several_steps', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' }), task('b', { title: 'B' })] });
    edit(result, 'a', { title: 'A2' });
    remote(result, change('b', { title: 'theirs' }));
    edit(result, 'a', { color: 'red' });
    remote(result, prev => [...prev, task('r', { title: 'R' })]);

    act(() => { result.current.undo.undo(); });
    expect(fields(result)).toEqual(['a:A2:blue', 'b:theirs:blue', 'r:R:blue']);
    remote(result, change('a', { notes: 'theirs' }));
    act(() => { result.current.undo.undo(); });
    expect(fields(result)).toEqual(['a:A:blue', 'b:theirs:blue', 'r:R:blue']);
    act(() => { result.current.undo.redo(); });
    act(() => { result.current.undo.redo(); });

    expect(fields(result)).toEqual(['a:A2:red', 'b:theirs:blue', 'r:R:blue']);
    expect(result.current.tasks[0].notes).toBe('theirs');
    expect(result.current.history).toHaveLength(2);
    expect(result.current.undo.undoDepth).toBe(2);
    expect(result.current.undo.canRedo).toBe(false);
  });

  it('should_not_take_back_a_change_of_others_that_arrived_while_the_own_one_was_pending', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    act(() => { result.current.setTasks([task('a', { title: 'A2' })]); });
    remote(result, change('a', { color: 'red' }));

    act(() => { result.current.undo.undo(); });
    expect(fields(result)).toEqual(['a:A:red']);
    act(() => { result.current.undo.redo(); });
    expect(fields(result)).toEqual(['a:A2:red']);
  });

  it('should_use_up_a_step_others_have_overwritten_and_record_the_next_change', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    edit(result, 'a', { title: 'A2' });
    remote(result, change('a', { title: 'theirs' }));

    act(() => { result.current.undo.undo(); });
    expect(fields(result)).toEqual(['a:theirs:blue']);
    expect(result.current.history).toHaveLength(0);
    expect(result.current.undo.canUndo).toBe(false);
    expect(result.current.undo.canRedo).toBe(true);

    edit(result, 'a', { title: 'mine' });
    expect(result.current.undo.undoDepth).toBe(1);
    act(() => { result.current.undo.undo(); });
    expect(fields(result)).toEqual(['a:theirs:blue']);
  });

  it('should_undo_two_steps_at_once_on_top_of_a_change_of_others', () => {
    const { result } = setup({ initialTasks: [task('a', { title: 'A' })] });
    edit(result, 'a', { title: 'A2' });
    edit(result, 'a', { title: 'A3' });
    remote(result, change('a', { color: 'red' }));

    act(() => { result.current.undo.undo(); result.current.undo.undo(); });

    expect(fields(result)).toEqual(['a:A:red']);
  });

  it('should_take_back_an_unrecorded_own_change_along_with_the_step_before_it', () => {
    const { result } = setup({
      initialTasks: [task('a', { title: 'A' })],
      initialTeams: [{ id: 'x', name: 'x' }, { id: 'y', name: 'y' }],
    });
    edit(result, 'a', { title: 'A2' });
    // Reordering Teams records nothing
    act(() => { result.current.setTeams(prev => [...prev].reverse()); });
    act(() => { vi.advanceTimersByTime(900); });
    remote(result, change('a', { color: 'red' }));

    act(() => { result.current.undo.undo(); });

    expect(result.current.teams.map(t => t.id)).toEqual(['x', 'y']);
    expect(fields(result)).toEqual(['a:A:red']);
  });
});
