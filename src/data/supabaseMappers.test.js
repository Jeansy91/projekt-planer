import { describe, it, expect } from 'vitest';
import {
  fromDbTask, fromDbTaskChange, fromDbTeam, fromDbTeams, fromDbLane, toDbTask, toDbTeam, toDbLane,
} from './supabaseMappers';

describe('task mapping', () => {
  it('maps todos, due date and done with empty defaults', () => {
    expect(fromDbTask({ id: 'a' })).toMatchObject({ todos: [], dueDate: null, done: false });
    expect(fromDbTask({ id: 'a', due_date: '2026-01-02', done: true }))
      .toMatchObject({ dueDate: '2026-01-02', done: true });
  });

  it('omits values a change event left out', () => {
    const task = fromDbTaskChange({ id: 'a', title: 'T' });
    expect(task).not.toHaveProperty('todos');
    expect(task).not.toHaveProperty('notes');
    expect(task).not.toHaveProperty('dependsOn');
  });
});

describe('row mapping', () => {
  const task = {
    id: 'task', title: 'T', startDate: new Date(2026, 0, 5).toISOString(), duration: 3, color: 'red',
    teamId: 'team', laneId: 'lane', notes: 'N', position: 4, todos: [{ id: 'todo' }],
    dueDate: '2026-02-01', done: true, milestone: true, dependsOn: ['other'],
  };

  it('round trips a task', () => {
    expect(fromDbTask(toDbTask(task))).toStrictEqual(task);
  });

  it('writes empty values for missing optional task fields', () => {
    expect(toDbTask({ id: 'a' })).toMatchObject({
      team_id: null, lane_id: null, notes: '', position: 0, todos: [], due_date: null, done: false,
      milestone: false, depends_on: [],
    });
  });

  it('round trips a team, apart from the collapsed state that is not written', () => {
    const team = { id: 'team', name: 'A', color: 'red', icon: 'star', viewMode: 'list' };
    expect(fromDbTeam({ ...toDbTeam(team), position: 2 }))
      .toStrictEqual({ ...team, collapsed: undefined, position: 2 });
  });

  it('writes team defaults', () => {
    expect(toDbTeam({ id: 'a', name: 'A' }))
      .toStrictEqual({ id: 'a', name: 'A', color: 'blue', icon: 'users', view_mode: 'gantt' });
  });

  it('round trips a lane', () => {
    const lane = { id: 'lane', name: 'L' };
    expect(fromDbLane({ ...toDbLane(lane), team_id: 'team', position: 1 }))
      .toStrictEqual({ ...lane, teamId: 'team', position: 1 });
  });
});

describe('team assembly', () => {
  it('nests sorted lanes without their position into sorted teams', () => {
    const teams = [
      { id: 'tm2', name: 'Beta', color: 'g', icon: null, view_mode: 'list', collapsed: true, position: 1 },
      { id: 'tm1', name: 'Alpha', color: 'b', icon: 'star', view_mode: 'swimlane', collapsed: false, position: 0 },
    ];
    const lanes = [
      { id: 'l2', team_id: 'tm1', name: 'Lane 2', position: 1 },
      { id: 'l1', team_id: 'tm1', name: 'Lane 1', position: 0 },
    ];

    expect(fromDbTeams(teams, lanes)).toStrictEqual([
      {
        id: 'tm1', name: 'Alpha', color: 'b', icon: 'star', viewMode: 'swimlane', collapsed: false, position: 0,
        lanes: [{ id: 'l1', name: 'Lane 1' }, { id: 'l2', name: 'Lane 2' }],
      },
      { id: 'tm2', name: 'Beta', color: 'g', icon: null, viewMode: 'list', collapsed: true, position: 1, lanes: [] },
    ]);
  });
});
