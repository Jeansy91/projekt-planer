import { describe, it, expect } from 'vitest';
import { applyChange } from './undoMerge';

const WEEK = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26', '2026-02-02', '2026-02-09', '2026-02-16']
  .map(day => new Date(`${day}T00:00:00`).toISOString());

const task = (id, overrides = {}) => ({
  id, title: `T-${id}`, startDate: WEEK[0], duration: 1, color: 'blue',
  teamId: null, laneId: null, notes: '', position: 0, ...overrides,
});
const lane = (id, name = id) => ({ id, name });
const team = (id, overrides = {}) => ({ id, name: id, viewMode: 'gantt', lanes: [], ...overrides });
const state = (tasks = [], teams = [], title = 'P') => ({ tasks, teams, title });

// Undo of the step before → after on the current state
const undo = (current, before, after) => applyChange(current, after, before);
const redo = (current, before, after) => applyChange(current, before, after);
const ids = (list) => list.map(x => x.id);

describe('applyChange without changes of others', () => {
  it('should_return_the_state_of_the_step_unchanged', () => {
    const before = state([task('a'), task('b')], [team('x', { collapsed: true }), team('y')]);
    const after = state([task('b')], [team('y'), team('x')], 'Q');

    const result = undo({ ...after }, before, after);

    expect(result.tasks).toBe(before.tasks);
    expect(result.teams).toBe(before.teams);
    expect(result.title).toBe('P');
  });
});

describe('applyChange with changes of others', () => {
  it('should_revert_the_own_field_and_keep_a_field_others_changed', () => {
    const before = state([task('a')]);
    const after = state([task('a', { title: 'mine' })]);
    const current = state([task('a', { title: 'mine', color: 'red' })]);

    const result = undo(current, before, after);

    expect(result.tasks).toEqual([task('a', { color: 'red' })]);
    expect(redo(result, before, after).tasks).toEqual(current.tasks);
  });

  it('should_keep_a_value_others_set_after_the_own_one', () => {
    const before = state([task('a')], [], 'P');
    const after = state([task('a', { title: 'mine' })], [], 'mine');
    const current = state([task('a', { title: 'theirs' })], [], 'theirs');

    const result = undo(current, before, after);

    expect(result.tasks).toEqual(current.tasks);
    expect(result.title).toBe('theirs');
    expect(redo(result, before, after).tasks).toEqual(current.tasks);
  });

  it('should_keep_the_whole_placement_when_others_moved_the_task_on', () => {
    const teams = [team('x', { lanes: [lane('l1')] }), team('y', { lanes: [lane('l2')] }), team('z')];
    const before = state([task('a', { teamId: 'x', laneId: 'l1' })], teams);
    const after = state([task('a', { teamId: 'y', laneId: 'l2' })], teams);
    const current = state([task('a', { teamId: 'z' })], teams);

    expect(undo(current, before, after).tasks[0]).toMatchObject({ teamId: 'z', laneId: null });
  });

  it('should_not_split_a_resize_when_others_moved_the_task', () => {
    const before = state([task('a', { startDate: WEEK[2], duration: 1 })]);
    const after = state([task('a', { startDate: WEEK[1], duration: 2 })]);
    const current = state([task('a', { startDate: WEEK[4], duration: 2 })]);

    expect(undo(current, before, after).tasks).toEqual(current.tasks);
  });

  it('should_bring_back_deleted_and_remove_created_objects_and_keep_new_ones', () => {
    const before = state([task('a'), task('b')]);
    const after = state([task('b'), task('c')]);
    const current = state([task('r'), task('b'), task('c', { title: 'edited by others' })]);

    const result = undo(current, before, after);

    expect(ids(result.tasks)).toEqual(['a', 'r', 'b']);
    expect(ids(redo(result, before, after).tasks)).toEqual(['r', 'c', 'b']);
  });

  it('should_not_recreate_a_task_others_deleted', () => {
    const before = state([task('a'), task('b')]);
    const after = state([task('a', { title: 'mine' }), task('b')]);
    const current = state([task('b')]);

    expect(ids(undo(current, before, after).tasks)).toEqual(['b']);
  });

  it('should_drop_references_to_teams_and_lanes_that_are_gone', () => {
    const x = team('x', { lanes: [lane('l1')] });
    const before = state([task('a', { teamId: 'x', laneId: 'l1' })], [x]);
    const after = state([], [x]);
    const current = state([], []);

    expect(undo(current, before, after).tasks[0]).toMatchObject({ teamId: null, laneId: null });
  });

  it('should_release_tasks_of_others_in_a_team_whose_creation_is_undone', () => {
    const before = state([], []);
    const after = state([], [team('x')]);
    const current = state([task('r', { teamId: 'x' })], [team('x', { name: 'renamed' })]);

    const result = undo(current, before, after);

    expect(result.teams).toEqual([]);
    expect(result.tasks[0].teamId).toBeNull();
  });

  it('should_keep_the_current_placement_when_the_old_team_is_gone', () => {
    const before = state([task('a', { teamId: 'x' })], [team('x'), team('y')]);
    const after = state([task('a', { teamId: 'y' })], [team('x'), team('y')]);
    const current = state([task('a', { teamId: 'y' })], [team('y')]);

    expect(undo(current, before, after).tasks[0].teamId).toBe('y');
  });

  it('should_move_a_lane_back_with_the_tasks_others_put_in_it', () => {
    const before = state([], [team('x', { lanes: [lane('l1')] }), team('y')]);
    const after = state([], [team('x'), team('y', { lanes: [lane('l1')] })]);
    const current = state([task('r', { teamId: 'y', laneId: 'l1' })],
      [team('x'), team('y', { lanes: [lane('l1', 'renamed')] })]);

    const result = undo(current, before, after);

    expect(result.teams[0].lanes).toEqual([lane('l1', 'renamed')]);
    expect(result.teams[1].lanes).toEqual([]);
    expect(result.tasks[0]).toMatchObject({ teamId: 'x', laneId: 'l1' });
  });

  it('should_revert_the_own_order_and_keep_new_teams_and_lanes_in_place', () => {
    const before = state([], [team('x', { lanes: [lane('l1'), lane('l2')] }), team('y')]);
    const after = state([], [team('y'), team('x', { lanes: [lane('l2'), lane('l1')] })]);
    const current = state([], [team('y'), team('x', { lanes: [lane('l2'), lane('l1'), lane('r')] }), team('z')]);

    const result = undo(current, before, after);

    expect(ids(result.teams)).toEqual(['x', 'y', 'z']);
    expect(ids(result.teams[0].lanes)).toEqual(['l1', 'l2', 'r']);
  });

  it('should_keep_an_order_others_set_after_the_own_one', () => {
    const [x, y, z] = [team('x'), team('y'), team('z')];
    const current = state([], [z, x, y]);

    const result = undo(current, state([], [x, y, z]), state([], [y, x, z]));

    expect(ids(result.teams)).toEqual(['z', 'x', 'y']);
  });

  it('should_keep_collapsed_and_positions_of_the_current_teams', () => {
    const before = state([], [team('x', { name: 'old', position: 0 })]);
    const after = state([], [team('x', { name: 'new', position: 0 })]);
    const current = state([], [team('x', { name: 'new', position: 3, collapsed: true })]);

    expect(undo(current, before, after).teams[0]).toMatchObject({ name: 'old', position: 3, collapsed: true });
  });
});

describe('applyChange with a repacked Staging row', () => {
  const teams = [team('x', { viewMode: 'swimlane', lanes: [lane('l1')] })];
  const staged = (id, week) => task(id, { teamId: 'x', startDate: WEEK[week] });
  const row = (tasks) => tasks.filter(t => !t.laneId)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map(t => [t.id, WEEK.indexOf(t.startDate)]);

  it('should_bring_back_a_deleted_task_at_its_place_in_the_row', () => {
    const before = state([staged('a', 0), staged('b', 1), staged('c', 2)], teams);
    const after = state([staged('a', 0), staged('c', 1)], teams);
    const current = state([staged('a', 4), staged('c', 5)], teams);

    const result = undo(current, before, after);

    expect(row(result.tasks)).toEqual([['a', 4], ['b', 5], ['c', 6]]);
  });

  it('should_return_a_task_to_its_lane_week_although_the_row_was_repacked', () => {
    const inLane = task('a', { teamId: 'x', laneId: 'l1', startDate: WEEK[3] });
    const before = state([inLane, staged('b', 0)], teams);
    const after = state([staged('a', 1), staged('b', 0)], teams);
    const current = state([staged('a', 5), staged('b', 4)], teams);

    const result = undo(current, before, after);

    expect(result.tasks[0]).toEqual(inLane);
    expect(row(result.tasks)).toEqual([['b', 4]]);
  });
});

describe('applyChange with milestones and predecessors', () => {
  const before = state([task('a', { duration: 3 }), task('b')]);
  const after = state([task('a', { duration: 1, milestone: true }), task('b', { dependsOn: ['a'] })]);

  it('should_undo_and_redo_both_fields', () => {
    expect(undo(after, before, after).tasks).toMatchObject([{ duration: 3 }, {}]);
    expect(undo(after, before, after).tasks[0].milestone).toBeFalsy();
    expect(redo(before, before, after).tasks).toMatchObject([{ duration: 1, milestone: true }, { dependsOn: ['a'] }]);
  });

  it('should_keep_a_redone_milestone_at_one_week_when_others_have_resized_the_task', () => {
    const current = state([task('a', { duration: 5 }), task('b')]);

    expect(redo(current, before, after).tasks[0]).toMatchObject({ milestone: true, duration: 1 });
  });
});
