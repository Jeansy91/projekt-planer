// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { StrictMode, useRef, useState } from 'react';
import { useUndoRedo } from './useUndoRedo';
import { useLiveProject } from './useProjectState';
import { useTeamActions } from './useTeamActions';
import { useLaneActions } from './useLaneActions';
import { useProjectStore } from './useProjectStore';
import { useDragDrop } from './useDragDrop';

const hover = vi.hoisted(() => ({ target: null }));
vi.mock('../utils/hoverDetection', () => ({ detectHoverTarget: () => hover.target }));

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
    const { tasks, setTasks, teams, setTeams, projectTitle, setProjectTitle, live } =
      useLiveProject({ tasks: initialTasks, teams: initialTeams, title: initialTitle });
    const [history, setHistory] = useState([]);
    const undo = useUndoRedo({
      tasks, teams, setTasks, setTeams, projectId, projectTitle, setProjectTitle,
      setHistory, user, historyRef: { current: history }, live,
    });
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
      const { tasks, setTasks, teams, setTeams, projectTitle: title, setProjectTitle: setTitle, live } =
        useLiveProject({ tasks: [task('a')], teams: [], title: 'p' });
      const [history, setHistory] = useState([]);
      const undo = useUndoRedo({
        tasks, teams, setTasks, setTeams, projectId: pid, projectTitle: title, setProjectTitle: setTitle,
        setHistory, user: { id: 'u1' }, historyRef: { current: history }, live,
      });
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
    const { tasks, setTasks, teams, setTeams, live } =
      useLiveProject({ tasks: [task('a'), task('b'), task('c')], teams: [], title: 'p' });
    const [entries, setHistory] = useState(history);
    const undo = useUndoRedo({
      tasks, teams, setTasks, setTeams, projectId: 'p1', projectTitle: 'p', setProjectTitle: () => {},
      setHistory, user: { id: 'u1' }, historyRef: { current: entries }, live,
    });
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
    // Not through an action, so it is no step of its own
    act(() => { result.current.setTeams(prev => [...prev].reverse()); });
    act(() => { vi.advanceTimersByTime(900); });
    remote(result, change('a', { color: 'red' }));

    act(() => { result.current.undo.undo(); });

    expect(result.current.teams.map(t => t.id)).toEqual(['x', 'y']);
    expect(fields(result)).toEqual(['a:A:red']);
  });
});

describe('useUndoRedo — own change rendered together with an automatic one', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const change = (id, updates) => prev => prev.map(t => (t.id === id ? { ...t, ...updates } : t));
  const titles = (result) => result.current.tasks.map(t => `${t.id}:${t.title}:${t.color}`);
  const two = () => setup({ initialTasks: [task('a', { title: 'A' }), task('b', { title: 'B' })] });

  const both = (result, own, ...others) => {
    act(() => {
      own(result.current);
      others.forEach(update => {
        result.current.undo.suppressDetection();
        result.current.setTasks(update);
      });
    });
    act(() => { vi.advanceTimersByTime(900); });
  };

  it('should_record_the_own_change_but_not_the_one_of_others', () => {
    const { result } = two();

    both(result, r => r.setTasks(change('a', { title: 'mine' })),
      change('b', { title: 'theirs' }), change('b', { color: 'red' }));

    expect(result.current.history.map(e => e.entityId)).toEqual(['a']);
    act(() => { result.current.undo.undo(); });
    expect(titles(result)).toEqual(['a:A:blue', 'b:theirs:red']);
  });

  it('should_record_it_once_in_strict_mode', () => {
    const { result } = renderHook(() => {
      const { tasks, setTasks, teams, setTeams, projectTitle: title, setProjectTitle: setTitle, live } =
        useLiveProject({ tasks: [task('a', { title: 'A' }), task('b', { title: 'B' })], teams: [], title: 'P' });
      const [history, setHistory] = useState([]);
      const undo = useUndoRedo({
        tasks, teams, setTasks, setTeams, projectId: 'p1', projectTitle: title, setProjectTitle: setTitle,
        setHistory, user: null, live,
      });
      return { tasks, setTasks, title, setTitle, history, undo };
    }, { wrapper: StrictMode });

    both(result, r => { r.setTasks(change('a', { title: 'mine' })); r.setTitle('Q'); },
      change('b', { title: 'theirs' }));

    expect(result.current.history.map(e => e.entityType)).toEqual(['task', 'project']);
    act(() => { result.current.undo.undo(); });
    expect(titles(result)).toEqual(['a:A:blue', 'b:theirs:blue']);
    expect(result.current.title).toBe('P');
  });

  it('should_join_it_with_the_pending_change', () => {
    const { result } = two();
    act(() => { result.current.setTasks(change('a', { title: 'mine' })); });

    both(result, r => r.setTasks(change('a', { color: 'red' })), change('b', { title: 'theirs' }));

    expect(result.current.undo.undoDepth).toBe(1);
    act(() => { result.current.undo.undo(); });
    expect(titles(result)).toEqual(['a:A:blue', 'b:theirs:blue']);
  });

  it('should_record_it_even_if_others_put_the_old_value_back', () => {
    const { result } = two();

    both(result, r => r.setTasks(change('a', { title: 'mine' })), change('a', { title: 'A' }));

    expect(result.current.history).toHaveLength(1);
  });

  it('should_not_record_the_undo_when_an_automatic_change_comes_before_it', () => {
    const { result } = two();
    act(() => { result.current.setTasks(change('a', { title: 'mine' })); });
    act(() => { vi.advanceTimersByTime(900); });

    act(() => {
      result.current.undo.suppressDetection();
      result.current.setTasks(change('b', { title: 'theirs' }));
      result.current.undo.undo();
    });
    act(() => { vi.advanceTimersByTime(900); });

    expect(result.current.history).toHaveLength(0);
    expect(result.current.undo.canUndo).toBe(false);
    expect(titles(result)[0]).toBe('a:A:blue');
  });
});

describe('useUndoRedo — reordering', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const initialTeams = [
    { id: 'x', name: 'x', lanes: [{ id: 'l1', name: '1' }, { id: 'l2', name: '2' }] },
    { id: 'y', name: 'y', lanes: [] },
    { id: 'z', name: 'z', lanes: [] },
  ];
  const withActions = () => {
    const onCommit = vi.fn();
    const onDelete = vi.fn();
    const rendered = renderHook(() => {
      const { tasks, setTasks, teams, setTeams, projectTitle: title, setProjectTitle: setTitle, live } =
        useLiveProject({ tasks: [task('a', { title: 'A', teamId: 'x', laneId: 'l1' })], teams: initialTeams, title: 'P' });
      const [history, setHistory] = useState([]);
      const historyRef = useRef(history);
      historyRef.current = history;
      const undo = useUndoRedo({
        tasks, teams, setTasks, setTeams, projectId: 'p1', projectTitle: title, setProjectTitle: setTitle,
        setHistory, user: null, onHistoryCommit: onCommit, onHistoryDelete: onDelete, historyRef, live,
      });
      const args = [setTeams, setTasks, undo.flushPending, undo.commitTeamsDirect, undo.commitDirect, undo.getSnapshot];
      return { tasks, setTasks, teams, setTeams, history, undo, ...useTeamActions(...args), ...useLaneActions(...args) };
    });
    return { ...rendered, onCommit, onDelete };
  };
  const order = (result) => result.current.teams.map(t => t.id).join('');
  const lanes = (result) => result.current.teams.map(t => t.lanes.map(l => l.id).join(','));
  const run = (result, fn) => {
    act(() => { fn(result.current); });
    act(() => { vi.advanceTimersByTime(900); });
  };

  it('should_undo_and_redo_reordering_teams_as_the_first_action', () => {
    const { result, onCommit, onDelete } = withActions();
    run(result, r => r.moveTeamDown('x'));

    expect(result.current.undo.undoDepth).toBe(1);
    run(result, r => r.undo.undo());
    expect(order(result)).toBe('xyz');
    run(result, r => r.undo.redo());
    expect(order(result)).toBe('yxz');
    expect(result.current.history).toHaveLength(0);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('should_make_one_step_per_quick_move', () => {
    const { result } = withActions();
    run(result, r => { r.moveTeamDown('x'); r.moveTeamDown('x'); r.moveTeamUp('z'); });
    expect(order(result)).toBe('zyx');

    expect(result.current.undo.undoDepth).toBe(3);
    run(result, r => r.undo.undo());
    expect(order(result)).toBe('yzx');
    run(result, r => r.undo.undo());
    run(result, r => r.undo.undo());
    expect(order(result)).toBe('xyz');
  });

  it('should_undo_reordering_lanes_and_ignore_a_drop_in_place', () => {
    const { result } = withActions();
    run(result, r => r.moveLane('x', 'x', 'l1', 0));
    expect(result.current.undo.canUndo).toBe(false);

    run(result, r => r.moveLane('x', 'x', 'l1', 1));
    expect(lanes(result)[0]).toBe('l2,l1');
    run(result, r => r.undo.undo());
    expect(lanes(result)[0]).toBe('l1,l2');
  });

  it('should_undo_moving_a_lane_to_another_team', () => {
    const { result } = withActions();
    run(result, r => r.moveLane('x', 'y', 'l1', 0));

    run(result, r => r.undo.undo());

    expect(lanes(result)).toEqual(['l1,l2', '', '']);
    expect(result.current.tasks[0].teamId).toBe('x');
  });

  it('should_restore_the_order_after_an_entry_when_restoring_it', () => {
    const { result } = withActions();
    const rename = (title) => run(result, r => r.setTasks(prev => prev.map(t => ({ ...t, title }))));
    rename('B');
    const entry = result.current.history[0];
    run(result, r => r.moveTeamDown('x'));
    vi.setSystemTime(Date.now() + 1000);
    rename('C');
    run(result, r => r.moveTeamDown('x'));

    act(() => { expect(result.current.undo.canRestoreEntry(entry.id)).toBe(true); });
    run(result, r => r.undo.restoreToEntry(entry.id));

    expect(order(result)).toBe('xyz');
    expect(result.current.tasks[0].title).toBe('B');
    expect(result.current.history).toEqual([entry]);
    expect(result.current.undo.undoDepth).toBe(1);
  });

  const collapsed = (result) => result.current.teams.filter(t => t.collapsed).map(t => t.id).sort().join('');

  it.each([
    ['team', r => r.updateTeam('y', { name: 'renamed' })],
    ['reorder', r => r.moveTeamDown('x')],
    ['lane', r => r.addLane('y', 'new')],
  ])('should_leave_collapsing_alone_on_undo_and_redo_of_a_%s_step', (_, action) => {
    const { result } = withActions();
    run(result, action);
    run(result, r => r.toggleCollapse('x'));

    run(result, r => r.undo.undo());
    expect(collapsed(result)).toBe('x');
    run(result, r => r.toggleCollapse('x'));
    run(result, r => r.undo.redo());
    expect(collapsed(result)).toBe('');
  });

  it('should_leave_collapsing_alone_on_restoring_an_entry', () => {
    const { result } = withActions();
    run(result, r => r.addTeam('first'));
    const entry = result.current.history[0];
    vi.setSystemTime(Date.now() + 1000);
    run(result, r => r.addTeam('second'));
    run(result, r => r.toggleCollapse('x'));

    run(result, r => r.undo.restoreToEntry(entry.id));

    expect(result.current.teams).toHaveLength(4);
    expect(collapsed(result)).toBe('x');
  });

  it('should_not_make_a_step_of_collapsing_or_of_reordering_by_others', () => {
    const { result } = withActions();
    run(result, r => r.toggleCollapse('x'));
    run(result, r => { r.undo.suppressDetection(); r.setTeams(prev => [...prev].reverse()); });

    expect(result.current.undo.canUndo).toBe(false);
  });
});

describe('useProjectStore — change of others not rendered yet', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const WEEK = 100;
  const run = (result, fn) => {
    act(() => { fn(result.current); });
    act(() => { vi.advanceTimersByTime(900); });
  };
  const render = () => {
    const containerRef = { current: document.createElement('div') };
    const rendered = renderHook(() => {
      const store = useProjectStore();
      const drag = useDragDrop({
        ...store, containerRef, weeksShown: 10, containerWidth: 1000, ROW_HEIGHT: 36, ROW_GAP: 8,
      });
      return { ...store, drag };
    });
    act(() => { vi.advanceTimersByTime(900); });
    act(() => {
      rendered.result.current.suppressDetection();
      rendered.result.current.setTeams([{ id: 'x', name: 'x', lanes: [] }]);
      rendered.result.current.setTasks([task('a', { title: 'A' }), task('b', { title: 'B' })]);
    });
    run(rendered.result, r => r.updateTask('a', { title: 'A2' }));
    return rendered;
  };

  // As Cloud sync applies a remote event, rendered only after what follows
  const theirs = (store) => {
    store.suppressDetection(() => {
      store.setTasks(prev => [...prev.map(t => (t.id === 'b' ? { ...t, title: 'theirs' } : t)), task('r', { title: 'R' })]);
    });
    store.suppressDetection(() => { store.setProjectTitle('their title'); });
  };
  // As Cloud sync did it before: the flag stays until the next render
  const theirsFlagged = (store) => {
    store.suppressDetection();
    store.setTasks(prev => [...prev.map(t => (t.id === 'b' ? { ...t, title: 'theirs' } : t)), task('r', { title: 'R' })]);
    store.setProjectTitle('their title');
  };
  const titles = (result) => result.current.tasks.map(t => t.title);
  const expectTheirs = (result) => {
    expect(titles(result)).toEqual(expect.arrayContaining(['theirs', 'R']));
    expect(result.current.projectTitle).toBe('their title');
    expect(result.current.history.map(e => e.entityId)).not.toContain('r');
    expect(result.current.history.map(e => e.entityType)).not.toContain('project');
  };

  const drop = (result) => {
    hover.target = { teamId: null, insertIndex: 0 };
    const mouse = (name) => { window.dispatchEvent(new MouseEvent(name, { clientX: WEEK })); };
    act(() => result.current.drag.handleMouseDown(
      { clientX: 0, clientY: 0, stopPropagation: () => {}, preventDefault: () => {} },
      result.current.tasks.find(t => t.id === 'a'), 'move', [],
    ));
    act(() => { mouse('mousemove'); });
    return () => mouse('mouseup');
  };

  describe.each([['automatic update', theirs], ['flagged update', theirsFlagged]])('%s', (_, others) => {
    it.each([
      ['task_action', r => r.addTask('new', new Date('2026-01-05'))],
      ['deleting_a_task', r => r.deleteTask('a')],
      ['team_action', r => r.addTeam('new')],
      ['deleting_a_team', r => r.deleteTeam('x')],
    ])('should_keep_it_apart_from_a_%s', (_name, action) => {
      const { result } = render();
      const before = result.current.tasks;

      run(result, r => { others(r); action(r); });

      expectTheirs(result);
      expect(result.current.undoDepth).toBe(2);
      run(result, r => r.undo());
      expectTheirs(result);
      expect(titles(result).slice(0, 2)).toEqual(before.map(t => (t.id === 'b' ? 'theirs' : t.title)));
      expect(result.current.tasks).toHaveLength(3);
    });

    it('should_keep_it_apart_from_undo_and_redo', () => {
      const { result } = render();

      run(result, r => { others(r); r.undo(); });
      expectTheirs(result);
      expect(titles(result)).toEqual(['A', 'theirs', 'R']);
      expect(result.current.undoDepth).toBe(0);

      run(result, r => {
        r.suppressDetection(() => r.setTasks(prev => prev.map(t => (t.id === 'r' ? { ...t, color: 'red' } : t))));
        r.redo();
      });
      expectTheirs(result);
      expect(titles(result)).toEqual(['A2', 'theirs', 'R']);
      expect(result.current.tasks[2].color).toBe('red');
      expect(result.current.undoDepth).toBe(1);
    });

    it('should_keep_it_apart_from_a_drop', () => {
      const { result } = render();
      const release = drop(result);

      run(result, r => { others(r); release(); });

      expectTheirs(result);
      expect(result.current.undoDepth).toBe(2);
      expect(result.current.tasks.find(t => t.id === 'a').startDate).not.toBe('2026-01-05');
      run(result, r => r.undo());
      expectTheirs(result);
      expect(result.current.tasks.find(t => t.id === 'a').startDate).toBe('2026-01-05');
    });
  });

  it.each([
    ['after_it', (r, own) => { theirs(r); own(); }],
    ['between_two', (r, own) => { theirs(r); own(); r.suppressDetection(() => r.setTasks(prev => [...prev, task('r2')])); }],
  ])('should_record_an_own_change_made_in_the_same_batch_%s', (_, batch) => {
    const { result } = render();

    run(result, r => batch(r, () => r.updateTask('a', { color: 'red' })));

    expect(result.current.undoDepth).toBe(2);
    run(result, r => r.undo());
    expectTheirs(result);
    expect(result.current.tasks[0]).toMatchObject({ title: 'A2', color: 'blue' });
  });
});
