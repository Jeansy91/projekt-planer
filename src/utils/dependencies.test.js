import { describe, it, expect } from 'vitest';
import { allowedPredecessors, getLinks, getPredecessors, getSuccessors, isConflict } from './dependencies';

const task = (id, week, fields) => ({
  id, title: id, duration: 2, startDate: new Date(2027, 2, 1 + week * 7).toISOString(), ...fields,
});
const ids = (tasks) => tasks.map(t => t.id);

describe('isConflict', () => {
  it.each([[0, true], [1, true], [2, false], [3, false], [-1, true]])('should_compare_whole_weeks_for_a_start_in_week_%i', (week, expected) => {
    expect(isConflict(task('a', 0), task('b', week))).toBe(expected);
  });

  it('should_ignore_the_hour_a_dst_change_takes_from_a_week', () => {
    // Europe switches to summer time on 28 March 2027
    expect(isConflict(task('a', 3, { duration: 1 }), task('b', 4))).toBe(false);
    expect(isConflict(task('a', 3, { duration: 2 }), task('b', 4))).toBe(true);
  });
});

describe('dependencies', () => {
  const tasks = [task('a', 0), task('b', 2, { dependsOn: ['a', 'deleted'] }), task('c', 3, { dependsOn: ['b'] }), task('d', 0)];

  it('should_ignore_ids_of_deleted_tasks', () => {
    expect(ids(getPredecessors(tasks[1], tasks))).toEqual(['a']);
    expect(getLinks(tasks).map(l => [l.from.id, l.to.id, l.conflict])).toEqual([['a', 'b', false], ['b', 'c', true]]);
  });

  it('should_list_successors', () => {
    expect(ids(getSuccessors(tasks[0], tasks))).toEqual(['b']);
  });

  it('should_not_offer_itself_chosen_tasks_or_transitive_successors', () => {
    expect(ids(allowedPredecessors(tasks[0], tasks))).toEqual(['d']);
    expect(ids(allowedPredecessors(tasks[2], tasks))).toEqual(['a', 'd']);
  });

  it('should_end_on_data_that_already_has_a_cycle', () => {
    const cycle = [task('a', 0, { dependsOn: ['b'] }), task('b', 0, { dependsOn: ['a'] })];

    expect(allowedPredecessors(cycle[0], cycle)).toEqual([]);
  });
});
