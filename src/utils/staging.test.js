import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { compactStagingRow, compactTeamStaging, getStagingTasks, writeStartDates } from './staging';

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

  describe('across a DST change', () => {
    const timeZone = process.env.TZ;
    // CI runs in UTC, where the drift cannot show
    beforeAll(() => { process.env.TZ = 'Europe/Berlin'; });
    afterAll(() => {
      if (timeZone === undefined) delete process.env.TZ;
      else process.env.TZ = timeZone;
    });

    it.each([
      ['March', [2026, 2, 23], [2026, 2, 30]],
      ['October', [2026, 9, 19], [2026, 9, 26]],
    ])('should_keep_tasks_on_local_monday_midnight_in_%s', (_, first, second) => {
      const anchor = new Date(...first).toISOString();

      const [, next] = compactStagingRow([task('a'), task('b')], anchor);

      expect(next.startDate).toBe(new Date(...second).toISOString());
    });
  });

  it('should_return_an_empty_row_for_no_tasks', () => {
    expect(compactStagingRow([], week(0))).toEqual([]);
  });
});

describe('writeStartDates', () => {
  it('should_replace_only_the_tasks_that_moved', () => {
    const tasks = [task('a'), task('b'), task('c')];

    const next = writeStartDates(tasks, [tasks[0], { ...tasks[1], startDate: week(2) }]);

    expect(next).toEqual([tasks[0], { ...tasks[1], startDate: week(2) }, tasks[2]]);
    expect(next[0]).toBe(tasks[0]);
    expect(next[2]).toBe(tasks[2]);
  });

  it('should_return_the_same_list_when_nothing_moved', () => {
    const tasks = [task('a'), task('b')];

    expect(writeStartDates(tasks, [tasks[1]])).toBe(tasks);
  });
});

describe('compactTeamStaging', () => {
  const tasks = [task('b', { startDate: week(5) }), task('a', { startDate: week(2), duration: 2 })];

  it('should_compact_from_the_first_task_without_an_anchor', () => {
    expect(compactTeamStaging(tasks, 'T')).toEqual([{ ...tasks[0], startDate: week(4) }, tasks[1]]);
  });

  it('should_compact_from_the_anchor', () => {
    expect(compactTeamStaging(tasks, 'T', week(0))).toEqual([
      { ...tasks[0], startDate: week(2) },
      { ...tasks[1], startDate: week(0) },
    ]);
  });

  it('should_return_the_same_list_for_an_empty_row', () => {
    expect(compactTeamStaging(tasks, 'other', week(0))).toBe(tasks);
  });
});
