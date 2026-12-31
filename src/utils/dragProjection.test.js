import { toLocalMonday } from './dateUtils';
import { describe, it, expect, afterEach } from 'vitest';
import { projectDrag, reindexGanttPositions } from './dragProjection';

const iso = (d) => new Date(d).toISOString();

const mkTask = (id, overrides = {}) => ({
  id,
  title: id,
  startDate: iso('2026-01-05'), // Monday
  duration: 1,
  color: 'blue',
  teamId: null,
  laneId: null,
  notes: '',
  position: 0,
  ...overrides,
});

describe('projectDrag — move', () => {
  it('should_shift_startDate_by_deltaWeeks_when_moving_within_gantt', () => {
    const tasks = [mkTask('a', { teamId: 'T1' })];
    const op = {
      type: 'move',
      taskIds: ['a'],
      initialStates: [{ id: 'a', startDate: new Date('2026-01-05'), duration: 1 }],
      deltaWeeks: 2,
      sourceContainer: { kind: 'gantt', teamId: 'T1' },
      targetContainer: { kind: 'gantt', teamId: 'T1' },
      insertIndex: 0,
      teams: [{ id: 'T1', viewMode: 'gantt' }],
    };
    const next = projectDrag(tasks, op);
    expect(next[0].startDate).toBe(iso('2026-01-19'));
  });

  it('should_reassign_teamId_and_laneId_when_moving_across_containers', () => {
    const tasks = [mkTask('a', { teamId: 'T1' })];
    const op = {
      type: 'move',
      taskIds: ['a'],
      initialStates: [{ id: 'a', startDate: new Date('2026-01-05'), duration: 1 }],
      deltaWeeks: 0,
      sourceContainer: { kind: 'gantt', teamId: 'T1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T2', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    };
    const next = projectDrag(tasks, op);
    expect(next[0].teamId).toBe('T2');
    expect(next[0].laneId).toBe('L1');
  });

  it('should_push_overlapping_swimlane_tasks_right_on_drop_into_lane', () => {
    const tasks = [
      mkTask('moved', { teamId: 'T1', laneId: 'L1', startDate: iso('2026-01-12'), duration: 2 }),
      mkTask('blocker', { teamId: 'T1', laneId: 'L1', startDate: iso('2026-01-19'), duration: 1 }),
    ];
    const op = {
      type: 'move',
      taskIds: ['moved'],
      initialStates: [{ id: 'moved', startDate: new Date('2026-01-05'), duration: 2 }],
      deltaWeeks: 1, // shifts moved from 01-05 → 01-12, overlapping blocker at 01-19? blocker at 01-19 (week 2 after 01-05)
      sourceContainer: { kind: 'lane', laneId: 'L1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T1', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    };
    const next = projectDrag(tasks, op);
    const blocker = next.find(t => t.id === 'blocker');
    // moved ends week of 01-19; blocker should push to 01-26
    expect(new Date(blocker.startDate).getTime()).toBeGreaterThan(new Date(iso('2026-01-19')).getTime());
  });

  it('should_compact_source_staging_when_task_leaves', () => {
    const tasks = [
      mkTask('leaving', { teamId: 'T1', startDate: iso('2026-01-05'), duration: 1 }),
      mkTask('staying', { teamId: 'T1', startDate: iso('2026-01-12'), duration: 1 }),
    ];
    const op = {
      type: 'move',
      taskIds: ['leaving'],
      initialStates: [{ id: 'leaving', startDate: new Date('2026-01-05'), duration: 1 }],
      deltaWeeks: 0,
      sourceContainer: { kind: 'staging', teamId: 'T1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T1', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    };
    const next = projectDrag(tasks, op);
    const staying = next.find(t => t.id === 'staying');
    // staying should be packed at the anchor (its own old startDate of 01-12 was the only remaining)
    expect(staying.startDate).toBe(iso('2026-01-12'));
  });
});

describe('projectDrag — resize', () => {
  it('should_extend_duration_on_resize_right', () => {
    const tasks = [mkTask('a', { teamId: 'T1', laneId: 'L1', duration: 2 })];
    const op = {
      type: 'resize-right',
      taskIds: ['a'],
      initialStates: [{ id: 'a', startDate: new Date('2026-01-05'), duration: 2 }],
      deltaWeeks: 3,
      sourceContainer: { kind: 'lane', laneId: 'L1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T1', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    };
    const next = projectDrag(tasks, op);
    expect(next[0].duration).toBe(5);
  });

  it('should_clamp_resize_left_against_neighbor', () => {
    const tasks = [
      mkTask('left', { teamId: 'T1', laneId: 'L1', startDate: iso('2026-01-05'), duration: 1 }),
      mkTask('right', { teamId: 'T1', laneId: 'L1', startDate: iso('2026-01-19'), duration: 2 }),
    ];
    // Try to resize 'right' left by 3 weeks — would push it into 'left'. Should clamp.
    const op = {
      type: 'resize-left',
      taskIds: ['right'],
      initialStates: [{ id: 'right', startDate: new Date('2026-01-19'), duration: 2 }],
      deltaWeeks: -3,
      sourceContainer: { kind: 'lane', laneId: 'L1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T1', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    };
    const next = projectDrag(tasks, op);
    const right = next.find(t => t.id === 'right');
    // Should not start before 'left' ends (01-12 = week after 01-05).
    expect(new Date(right.startDate).getTime()).toBeGreaterThanOrEqual(new Date(2026, 0, 12).getTime());
  });
});

describe('reindexGanttPositions', () => {
  it('should_renumber_positions_within_target_team', () => {
    const tasks = [
      mkTask('a', { teamId: 'T1', position: 99 }),
      mkTask('b', { teamId: 'T1', position: 99 }),
      mkTask('c', { teamId: 'T2', position: 5 }),
    ];
    const next = reindexGanttPositions(tasks, 'T1');
    expect(next.find(t => t.id === 'a').position).toBe(0);
    expect(next.find(t => t.id === 'b').position).toBe(1);
    expect(next.find(t => t.id === 'c').position).toBe(5);
  });

  it('should_renumber_unassigned_group_when_targetTeamId_is_null', () => {
    const tasks = [
      mkTask('a', { teamId: null, position: 99 }),
      mkTask('b', { teamId: 'T1', position: 5 }),
    ];
    const next = reindexGanttPositions(tasks, null);
    expect(next.find(t => t.id === 'a').position).toBe(0);
    expect(next.find(t => t.id === 'b').position).toBe(5);
  });
});

describe('projectDrag — gantt order when the list differs from the positions', () => {
  // As after a reorder by someone else: only `position` has changed
  const tasks = [
    mkTask('c', { position: 2 }),
    mkTask('a', { position: 0 }),
    mkTask('d', { position: 3 }),
    mkTask('b', { position: 1 }),
  ];
  // The order of the grid
  const shown = (list) => [...list].sort((x, y) => (x.position ?? 0) - (y.position ?? 0)).map(t => t.id);
  const drop = (list, taskIds, insertIndex) => reindexGanttPositions(projectDrag(list, {
    type: 'move',
    taskIds,
    initialStates: taskIds.map(id => ({ id, startDate: new Date('2026-01-05'), duration: 1 })),
    deltaWeeks: 0,
    sourceContainer: { kind: 'gantt', teamId: null },
    targetContainer: { kind: 'gantt', teamId: null },
    insertIndex,
    teams: [],
  }), null);

  it.each([
    [0, ['d', 'a', 'b', 'c']],
    [1, ['a', 'd', 'b', 'c']],
    [3, ['a', 'b', 'c', 'd']],
  ])('should_insert_at_index_%i_of_the_shown_order', (index, expected) => {
    expect(shown(drop(tasks, ['d'], index))).toEqual(expected);
  });

  it('should_keep_the_shown_order_of_several_dragged_tasks', () => {
    expect(shown(drop(tasks, ['c', 'a'], 1))).toEqual(['b', 'a', 'c', 'd']);
  });

  it('should_count_a_task_without_position_as_the_grid_does', () => {
    const list = [mkTask('b', { position: 1 }), mkTask('a', { position: undefined }), mkTask('c', { position: 2 })];

    expect(shown(drop(list, ['c'], 1))).toEqual(['a', 'c', 'b']);
  });
});

describe('projectDrag — start date of a pushed task across time zones', () => {
  const timeZone = process.env.TZ;
  afterEach(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });

  // Pushes the blocker to the week of 2026-01-12, dates are written as a user in `writer` does
  const pushInLane = (writer) => {
    process.env.TZ = writer;
    const monday = new Date(2026, 0, 5);
    const lane = { teamId: 'T1', laneId: 'L1' };
    const next = projectDrag([
      mkTask('moved', { ...lane, startDate: monday.toISOString() }),
      mkTask('blocker', { ...lane, startDate: monday.toISOString() }),
    ], {
      type: 'move',
      taskIds: ['moved'],
      initialStates: [{ id: 'moved', startDate: monday, duration: 1 }],
      deltaWeeks: 0,
      sourceContainer: { kind: 'lane', laneId: 'L1' },
      targetContainer: { kind: 'lane', laneId: 'L1' },
      teams: [{ id: 'T1', viewMode: 'swimlane', lanes: [{ id: 'L1' }] }],
    });
    return next.find(t => t.id === 'blocker').startDate;
  };

  const dayIn = (zone, iso) => {
    process.env.TZ = zone;
    return new Date(toLocalMonday(iso)).toDateString();
  };

  it.each([
    ['America/New_York', ['America/New_York', 'Europe/Berlin']],
    ['Europe/Berlin', ['Europe/Berlin', 'Europe/London']],
  ])('should_keep_a_pushed_task_on_monday_when_written_in_%s', (writer, readers) => {
    const start = pushInLane(writer);

    for (const reader of readers) expect(dayIn(reader, start)).toBe('Mon Jan 12 2026');
  });
});

describe('projectDrag — milestones', () => {
  const tasks = [mkTask('m', { milestone: true, duration: 1 }), mkTask('t', { duration: 2 })];
  const resize = (type) => projectDrag(tasks, {
    type, taskIds: ['m', 't'], deltaWeeks: 1,
    initialStates: tasks.map(t => ({ id: t.id, startDate: new Date(t.startDate), duration: t.duration })),
    sourceContainer: { kind: 'gantt', teamId: tasks[0].teamId ?? null },
    targetContainer: { kind: 'gantt', teamId: tasks[0].teamId ?? null },
  });

  it.each(['resize-right', 'resize-left'])('should_leave_a_milestone_alone_on_%s_of_a_selection', (type) => {
    const [milestone, task] = resize(type);

    expect(milestone).toBe(tasks[0]);
    expect(task.duration).not.toBe(2);
  });
});
