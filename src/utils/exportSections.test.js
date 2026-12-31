import { describe, it, expect } from 'vitest';
import { exportSections } from './exportSections';

const task = (id, fields) => ({ id, teamId: null, laneId: null, startDate: '2026-11-02T00:00:00', duration: 1, ...fields });
const teams = [
  { id: 'g', viewMode: 'gantt', lanes: [] },
  { id: 'empty', viewMode: 'gantt', lanes: [] },
  { id: 's', viewMode: 'swimlane', lanes: [{ id: 'l2' }, { id: 'l1' }] },
];

const order = (tasks) => exportSections(tasks, teams).map(({ team, groups }) =>
  [team?.id ?? null, groups.map(({ lane, tasks: rows }) => [lane?.id ?? null, rows.map(row => row.id)])]);

describe('exportSections', () => {
  it('should_put_teams_in_project_order_with_unassigned_last', () => {
    const tasks = [task('u'), task('s1', { teamId: 's', laneId: 'l1' }), task('g1', { teamId: 'g' })];

    expect(order(tasks).map(([teamId]) => teamId)).toEqual(['g', 's', null]);
  });

  it('should_order_gantt_rows_by_position', () => {
    const tasks = [task('b', { teamId: 'g', position: 1 }), task('a', { teamId: 'g', position: 0 })];

    expect(order(tasks)).toEqual([['g', [[null, ['a', 'b']]]]]);
  });

  it('should_order_swimlane_rows_by_lane_then_start_with_staging_last', () => {
    const tasks = [
      task('staged', { teamId: 's', startDate: '2026-01-05T00:00:00' }),
      task('l1-late', { teamId: 's', laneId: 'l1', startDate: '2026-12-07T00:00:00' }),
      task('l1-early', { teamId: 's', laneId: 'l1' }),
      task('l2', { teamId: 's', laneId: 'l2', startDate: '2027-01-04T00:00:00' }),
    ];

    expect(order(tasks)).toEqual([['s', [['l2', ['l2']], ['l1', ['l1-early', 'l1-late']], [null, ['staged']]]]]);
  });
});
