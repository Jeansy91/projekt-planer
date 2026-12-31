import { describe, it, expect, vi } from 'vitest';
import { detectChanges, stampEntries, reconstructStateAt, remapHistoryIds } from './historyCore';

const task = (id, overrides = {}) => ({
  id, title: `T-${id}`, startDate: '2026-01-05', duration: 1,
  color: 'blue', teamId: null, laneId: null, notes: '', position: 0,
  ...overrides,
});
const team = (id, overrides = {}) => ({
  id, name: `Team ${id}`, color: 'green', icon: null,
  viewMode: 'gantt', collapsed: false, position: 0, lanes: [],
  ...overrides,
});
const snap = (tasks = [], teams = [], title = 'P') => ({ tasks, teams, title });

describe('detectChanges', () => {
  it('emits created/deleted/updated for tasks', () => {
    const prev = snap([task('a'), task('b')]);
    const next = snap([task('a', { title: 'A2' }), task('c')]);
    const entries = detectChanges(prev, next, { projectId: 'p' });
    expect(entries.find(e => e.action === 'created' && e.entityId === 'c')).toBeTruthy();
    expect(entries.find(e => e.action === 'deleted' && e.entityId === 'b')).toBeTruthy();
    expect(entries.find(e => e.action === 'updated' && e.entityId === 'a').changes.title)
      .toEqual({ from: 'T-a', to: 'A2' });
  });

  it('classifies date-only changes as moved/resized', () => {
    const prev = snap([task('a')]);
    const moved = detectChanges(prev, snap([task('a', { startDate: '2026-02-01' })]), { projectId: 'p' });
    const resized = detectChanges(prev, snap([task('a', { duration: 3 })]), { projectId: 'p' });
    expect(moved[0].action).toBe('moved');
    expect(resized[0].action).toBe('resized');
  });

  it('attaches _snapshot to deleted tasks for cross-session restore', () => {
    const prev = snap([task('a', { notes: 'keep me' })]);
    const [del] = detectChanges(prev, snap([]), { projectId: 'p' });
    expect(del.changes._snapshot.notes).toBe('keep me');
  });

  it('skips title diff when prev.title is null (uninitialised snapshot)', () => {
    const prev = { tasks: [], teams: [], title: null };
    const entries = detectChanges(prev, snap([], [], 'First'), { projectId: 'p' });
    expect(entries.find(e => e.entityType === 'project')).toBeUndefined();
  });

  it('emits a project entry when title changes', () => {
    const entries = detectChanges(snap([], [], 'Old'), snap([], [], 'New'), { projectId: 'p1' });
    expect(entries[0]).toMatchObject({
      action: 'updated', entityType: 'project', entityId: 'p1',
      changes: { title: { from: 'Old', to: 'New' } },
    });
  });

  it('does not track moves within a swimlane teams unassigned lane', () => {
    const sw = team('t1', { viewMode: 'swimlane' });
    const prev = snap([task('a', { teamId: 't1', laneId: null, startDate: '2026-01-05' })], [sw]);
    const next = snap([task('a', { teamId: 't1', laneId: null, startDate: '2026-02-01' })], [sw]);
    expect(detectChanges(prev, next, { projectId: 'p' })).toEqual([]);
  });
});

describe('staging compaction', () => {
  it('should_not_record_the_move_of_a_staged_task_without_a_laneId_field', () => {
    const teams = [team('t1', { viewMode: 'swimlane' })];
    const { laneId, ...staged } = task('a', { teamId: 't1' });

    expect(detectChanges(snap([staged], teams), snap([{ ...staged, startDate: '2026-01-12' }], teams))).toEqual([]);
  });
});

describe('todo, due date and done tracking', () => {
  const todos = [{ id: 'x', title: 'X', status: 'open', dueDate: null }];

  it('ignores equal content and missing fields', () => {
    const same = detectChanges(snap([task('a', { todos })]), snap([task('a', { todos: structuredClone(todos) })]));
    const missing = detectChanges(snap([task('a')]), snap([task('a', { todos: [], dueDate: null, done: false })]));
    expect([...same, ...missing]).toEqual([]);
  });

  it('records changes that can be reverse-applied', () => {
    const prev = snap([task('a')]);
    const next = snap([task('a', { todos, dueDate: '2026-02-01', done: true })]);
    const [entry] = stampEntries(detectChanges(prev, next));
    expect(entry.changes).toEqual({
      todos: { from: [], to: todos },
      dueDate: { from: null, to: '2026-02-01' },
      done: { from: false, to: true },
    });
    const older = { id: 'older', action: 'created', entityType: 'team', entityId: 'z' };
    const [restored] = reconstructStateAt('older', [entry, older], next).tasks;
    expect(restored).toMatchObject({ todos: [], dueDate: null, done: false });
  });

  it('keeps null as the previous value of an assignment', () => {
    const [entry] = detectChanges(snap([task('a')]), snap([task('a', { teamId: 't' })]));
    expect(entry.changes.teamId).toEqual({ from: null, to: 't' });
    expect(entry.changes.teamId.from).toBeNull();
  });

  it('keeps todos in the snapshot of a deleted task', () => {
    const [del] = detectChanges(snap([task('a', { todos })]), snap([]));
    expect(del.changes._snapshot.todos).toEqual(todos);
  });
});

describe('stampEntries', () => {
  it('adds id, timestamp, and userId to each entry', () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce('uuid-1').mockReturnValueOnce('uuid-2');
    const stamped = stampEntries(
      [{ action: 'created', entityType: 'task', entityId: 'a', entityName: 'A' },
       { action: 'deleted', entityType: 'task', entityId: 'b', entityName: 'B' }],
      { userId: 'user-1', now: '2026-05-21T00:00:00.000Z' }
    );
    expect(stamped[0]).toMatchObject({ id: 'uuid-1', timestamp: '2026-05-21T00:00:00.000Z', userId: 'user-1', action: 'created' });
    expect(stamped[1].id).toBe('uuid-2');
  });
});

describe('reconstructStateAt', () => {
  it('reverse-applies more recent entries to recover state right after the target was committed', () => {
    const current = snap([task('a', { title: 'A renamed' }), task('c')], [], 'New title');
    const history = [
      // newest first
      { id: 'e3', action: 'updated', entityType: 'project', entityId: 'p', changes: { title: { from: 'Old title', to: 'New title' } } },
      { id: 'e2', action: 'created', entityType: 'task', entityId: 'c' },
      { id: 'e1', action: 'updated', entityType: 'task', entityId: 'a', changes: { title: { from: 'A', to: 'A renamed' } } },
    ];
    const restored = reconstructStateAt('e1', history, current);
    // After e1: task a was just renamed to "A renamed"; c not yet created; title still old.
    expect(restored.tasks.find(t => t.id === 'a').title).toBe('A renamed');
    expect(restored.tasks.find(t => t.id === 'c')).toBeUndefined();
    expect(restored.title).toBe('Old title');
  });

  it('returns null for unknown entryId', () => {
    expect(reconstructStateAt('ghost', [], snap())).toBeNull();
  });
});

describe('restoring to an action with several entries', () => {
  const at = (timestamp, id, entityId) => ({
    id, timestamp, userId: 'u', action: 'updated', entityType: 'task', entityId,
    changes: { title: { from: `${entityId} old`, to: `${entityId} new` } },
  });
  const history = [at('2026-01-03', 'e3', 'c'), at('2026-01-02', 'e2b', 'b'), at('2026-01-02', 'e2a', 'a')];
  const current = snap(['a', 'b', 'c'].map(id => task(id, { title: `${id} new` })));

  it.each(['e2a', 'e2b'])('should_keep_the_whole_action_when_restoring_to_%s', (id) => {
    const restored = reconstructStateAt(id, history, current);

    expect(restored.tasks.map(t => t.title)).toEqual(['a new', 'b new', 'c old']);
  });
});

describe('restoring lanes', () => {
  const lane = (id, name = `Lane ${id}`) => ({ id, name });
  const swim = (id, lanes) => team(id, { viewMode: 'swimlane', lanes });
  const anchor = { id: 'anchor', action: 'created', entityType: 'team', entityId: 'none', timestamp: '2026-01-01T00:00:00.000Z' };
  const commit = (prev, next, minute = 1) =>
    stampEntries(detectChanges(prev, next, { projectId: 'p' }), { now: `2026-01-01T00:0${minute}:00.000Z` });
  const restore = (history, current) => reconstructStateAt('anchor', [...history, anchor], current);
  const laneIds = (state, teamId) => state.teams.find(t => t.id === teamId).lanes.map(l => l.id);
  const abc = [lane('a'), lane('b'), lane('c')];

  it('removes a created lane', () => {
    const prev = snap([], [swim('t1', [lane('a')])]);
    const next = snap([], [swim('t1', [lane('a'), lane('b')])]);
    expect(restore(commit(prev, next), next).teams).toEqual(prev.teams);
  });

  it('reverts a lane rename', () => {
    const prev = snap([], [swim('t1', []), swim('t2', [lane('a', 'Old')])]);
    const next = snap([], [swim('t1', []), swim('t2', [lane('a', 'New')])]);
    expect(restore(commit(prev, next), next).teams).toEqual(prev.teams);
  });

  it('brings back a deleted lane at its position, with its tasks', () => {
    const tasks = [task('x', { teamId: 't1', laneId: 'b' }), task('y', { teamId: 't1', laneId: 'a' })];
    const prev = snap(tasks, [swim('t1', abc)]);
    const next = snap([tasks[1]], [swim('t1', [abc[0], abc[2]])]);
    const history = commit(prev, next);
    const inputs = structuredClone({ history, next });

    const restored = restore(history, next);

    expect(restored.teams).toEqual(prev.teams);
    expect(restored.tasks.find(t => t.id === 'x')).toMatchObject({ teamId: 't1', laneId: 'b' });
    expect({ history, next }).toEqual(inputs);
  });

  it('keeps the order when several lanes were deleted', () => {
    const prev = snap([], [swim('t1', abc)]);
    const next = snap([], [swim('t1', [abc[1]])]);
    expect(laneIds(restore(commit(prev, next), next), 't1')).toEqual(['a', 'b', 'c']);
  });

  it('appends a lane whose entry has no index', () => {
    const history = [{ id: 'del', action: 'deleted', entityType: 'lane', entityId: 'a', changes: { _snapshot: { id: 'a', name: 'Lane a', teamId: 't1' } } }];
    const restored = restore(history, snap([], [swim('t1', [lane('b')])]));
    expect(restored.teams[0].lanes).toEqual([lane('b'), lane('a')]);
  });

  it('skips a lane whose team does not exist and clears its lane assignment', () => {
    const history = [{ id: 'del', action: 'deleted', entityType: 'lane', entityId: 'a', changes: { _snapshot: { id: 'a', name: 'Lane a', teamId: 'gone' } } }];
    const restored = restore(history, snap([task('x', { laneId: 'a' })], [swim('t1', [])]));
    expect(restored.teams).toEqual([swim('t1', [])]);
    expect(restored.tasks[0].laneId).toBeNull();
  });

  it('does not duplicate a lane restored with its team', () => {
    const start = snap([], [swim('t1', [lane('a'), lane('b')])]);
    const trimmed = snap([], [swim('t1', [lane('a')])]);
    const history = [...commit(trimmed, snap(), 2), ...commit(start, trimmed, 1)];
    expect(laneIds(restore(history, snap()), 't1')).toEqual(['a', 'b']);
    const stale = [{ id: 'del', action: 'deleted', entityType: 'lane', entityId: 'a', changes: { _snapshot: { id: 'a', name: 'Lane a', teamId: 't1' } } }];
    expect(laneIds(restore(stale, trimmed), 't1')).toEqual(['a']);
  });

  it('moves a lane back to its team, whatever the order of the teams', () => {
    const moved = task('x', { teamId: 't1', laneId: 'a' });
    for (const ids of [['t1', 't2'], ['t2', 't1']]) {
      const build = (owner, tasks) => snap(tasks, ids.map(id => swim(id, id === owner ? [lane('a')] : [])));
      const prev = build('t1', [moved]);
      const next = build('t2', [{ ...moved, teamId: 't2' }]);
      const restored = restore(commit(prev, next), next);
      expect(restored.teams).toEqual(prev.teams);
      expect(restored.tasks).toEqual(prev.tasks);
    }
  });

  it('replays several commits back to the start', () => {
    const s0 = snap([], [swim('t1', abc)]);
    const s1 = snap([], [swim('t1', [...abc, lane('d')])]);
    const s2 = snap([], [swim('t1', [abc[0], abc[2], lane('d', 'Renamed')])]);
    const history = [...commit(s1, s2, 2), ...commit(s0, s1, 1)];
    expect(restore(history, s2).teams).toEqual(s0.teams);
  });
});

describe('restoring notes', () => {
  const blocks = (text, styles = {}) =>
    JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text, styles }] }]);
  const anchor = { id: 'anchor', action: 'created', entityType: 'team', entityId: 'none' };
  const roundTrip = (...versions) => {
    const states = versions.map(notes => snap([task('a', { notes })]));
    const history = states.slice(1)
      .map((next, i) => stampEntries(detectChanges(states[i], next)))
      .reverse()
      .flat();
    // Entries are persisted as JSON.
    const persisted = JSON.parse(JSON.stringify(history));
    return reconstructStateAt('anchor', [...persisted, anchor], states.at(-1)).tasks[0].notes;
  };

  it('keeps plain text for display and the previous value for restoring', () => {
    const [entry] = detectChanges(snap([task('a', { notes: blocks('old') })]), snap([task('a', { notes: blocks('new') })]));
    expect(entry.changes.notes).toEqual({ from: 'old', to: 'new', rawFrom: blocks('old') });
  });

  it('restores the formatting over several changes', () => {
    const bold = blocks('first', { bold: true });
    expect(roundTrip(bold, blocks('second'), blocks('third'))).toBe(bold);
  });

  it('restores a change that only affected formatting', () => {
    const bold = blocks('same', { bold: true });
    expect(roundTrip(bold, blocks('same'))).toBe(bold);
  });

  it('restores empty notes', () => {
    expect(roundTrip('', blocks('new'))).toBe('');
  });

  it('falls back to the plain text for entries without rawFrom', () => {
    const history = [{ id: 'e', action: 'updated', entityType: 'task', entityId: 'a', changes: { notes: { from: 'old', to: 'new' } } }, anchor];
    const restored = reconstructStateAt('anchor', history, snap([task('a', { notes: blocks('new') })]));
    expect(restored.tasks[0].notes).toBe('old');
  });
});

describe('milestone and predecessor tracking', () => {
  it('should_compare_predecessors_by_content_and_treat_missing_fields_as_empty', () => {
    const before = snap([task('a', { dependsOn: ['x'] }), task('b')]);
    const after = snap([task('a', { dependsOn: ['x'] }), task('b', { dependsOn: [], milestone: false })]);

    expect(detectChanges(before, after)).toEqual([]);
  });

  it('should_record_and_revert_a_new_milestone_with_predecessors', () => {
    const before = snap([task('a', { duration: 3 })]);
    const after = snap([task('a', { duration: 1, milestone: true, dependsOn: ['x'] })]);
    const [entry] = stampEntries(detectChanges(before, after));

    expect(entry.action).toBe('updated');
    expect(entry.changes).toMatchObject({ milestone: { from: false, to: true }, dependsOn: { from: [], to: ['x'] } });
    expect(reconstructStateAt('older', [entry, { id: 'older', entityType: 'project', action: 'created' }], after).tasks[0])
      .toMatchObject({ duration: 3, milestone: false, dependsOn: [] });
  });

  it('should_restore_both_fields_of_a_deleted_task', () => {
    const before = snap([task('a', { milestone: true, dependsOn: ['x'] })]);
    const [entry] = stampEntries(detectChanges(before, snap([])));

    expect(entry.changes._snapshot).toMatchObject({ milestone: true, dependsOn: ['x'] });
  });

  it('should_remap_predecessors_in_changes_and_snapshots', () => {
    const [changed, deleted] = remapHistoryIds([
      { entityType: 'task', entityId: 'a', changes: { dependsOn: { from: ['x'], to: ['x', 'y'] } } },
      { entityType: 'task', entityId: 'b', changes: { _snapshot: { id: 'b', dependsOn: ['a'] } } },
    ], id => `new-${id}`, 'p');

    expect(changed.changes.dependsOn).toEqual({ from: ['new-x'], to: ['new-x', 'new-y'] });
    expect(deleted.changes._snapshot).toEqual({ id: 'new-b', dependsOn: ['new-a'] });
  });
});
