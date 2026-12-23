import { describe, it, expect } from 'vitest';
import { compactStagingRow, getStagingTasks } from './staging';

const week = (n) => new Date(Date.UTC(2026, 0, 5 + n * 7)).toISOString();
const task = (id, overrides = {}) => ({ id, teamId: 'T', laneId: null, startDate: week(0), duration: 1, ...overrides });

describe('getStagingTasks', () => {
  it('should_return_the_laneless_tasks_of_the_team_sorted_by_start_date', () => {
    const tasks = [
      task('late', { startDate: week(5) }),
      task('lane', { laneId: 'L' }),
      task('other', { teamId: 'U' }),
      task('early', { startDate: week(1) }),
      task('tied', { startDate: week(1) }),
    ];

    expect(getStagingTasks(tasks, 'T').map(t => t.id)).toEqual(['early', 'tied', 'late']);
    expect(tasks.map(t => t.id)).toEqual(['late', 'lane', 'other', 'early', 'tied']);
  });
});

describe('compactStagingRow', () => {
  it('should_pack_tasks_contiguously_from_the_anchor_in_the_given_order', () => {
    const row = [task('a', { startDate: week(9), duration: 2 }), task('b', { duration: 3 }), task('c')];

    expect(compactStagingRow(row, week(1))).toEqual([
      { ...row[0], startDate: week(1) },
      { ...row[1], startDate: week(3) },
      { ...row[2], startDate: week(6) },
    ]);
  });

  it('should_return_an_empty_row_for_no_tasks', () => {
    expect(compactStagingRow([], week(0))).toEqual([]);
  });
});
