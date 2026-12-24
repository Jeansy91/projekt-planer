import { describe, it, expect, afterEach, vi } from 'vitest';
import { getWeekNumber, toDateKey, toLocalMonday } from './dateUtils';
import { fromDbTask, fromDbTaskChange, toDbTask } from '../data/supabaseMappers';
import { validateProject } from './validateProject';
import { normalizeHistoryDates } from './historyCore';
import { createCloudSyncCoordinator } from './cloudSyncCoordinator';
import { createPendingFlushRegistry } from './pendingFlushRegistry';
import { compactTeamStaging } from './staging';
import { taskBoxPx } from './taskRowGeometry';
import { effectiveDueDate } from './todoUtils';
import { projectDrag } from './dragProjection';

const timeZone = process.env.TZ;
const inZone = (zone) => { process.env.TZ = zone; };
afterEach(() => {
  if (timeZone === undefined) delete process.env.TZ;
  else process.env.TZ = timeZone;
});

const ZONES = [
  'Etc/GMT+12', 'Pacific/Honolulu', 'America/New_York', 'Europe/London', 'Europe/Berlin',
  'Pacific/Auckland', 'Pacific/Kiritimati',
];
// Around New Year and around the DST changes in Europe, America and New Zealand
const MONDAYS = [
  [2026, 0, 5], [2026, 2, 9], [2026, 2, 30], [2026, 3, 6], [2026, 8, 28], [2026, 9, 26], [2026, 10, 2], [2026, 11, 28],
];
const written = (zone, [y, m, d]) => { inZone(zone); return new Date(y, m, d).toISOString(); };

describe('toLocalMonday', () => {
  it.each(ZONES)('should_give_every_reader_the_same_monday_as_written_in_%s', (writer) => {
    for (const monday of MONDAYS) {
      const stored = written(writer, monday);
      const week = getWeekNumber(new Date(...monday));
      for (const reader of ZONES) {
        inZone(reader);
        const read = toLocalMonday(stored);
        expect(read).toBe(new Date(...monday).toISOString());
        expect(getWeekNumber(new Date(read))).toBe(week);
        expect(toLocalMonday(read)).toBe(read);
      }
    }
  });

  it('should_not_change_anything_in_the_zone_of_the_writer', () => {
    inZone('Europe/Berlin');
    for (const stored of ['2026-03-22T23:00:00.000Z', '2026-03-29T22:00:00.000Z', '2026-10-18T22:00:00.000Z', '2026-10-25T23:00:00.000Z']) {
      expect(toLocalMonday(stored)).toBe(stored);
    }
  });

  it('should_read_the_timestamp_format_of_the_database', () => {
    inZone('America/New_York');
    expect(toLocalMonday('2026-12-27T23:00:00+00:00')).toBe('2026-12-28T05:00:00.000Z');
  });

  it.each(['2026-12-30T12:00:00.000Z', '2026-12-27T09:59:00.000Z', '2026-12-28T14:01:00.000Z', 'soon', '', null, undefined])(
    'should_keep_%s', (value) => {
      expect(toLocalMonday(value)).toBe(value);
    });
});

describe('start dates written in Berlin', () => {
  const berlin = (day) => written('Europe/Berlin', [2026, 11, day]);
  const row = (id, start_date, extra = {}) => ({ id, title: id, start_date, duration: 1, team_id: 's', lane_id: 'l', ...extra });

  it.each(ZONES)('should_give_the_same_weeks_everywhere_read_in_%s', (reader) => {
    const rows = [row('a', berlin(28)), row('b', berlin(28), { lane_id: null }), row('c', written('Europe/Berlin', [2027, 0, 4]), { lane_id: null })];
    const viewStored = berlin(21);
    const anchorStored = berlin(28);
    inZone(reader);
    const tasks = rows.map(fromDbTask);
    const [a] = tasks;

    expect(toDateKey(new Date(a.startDate))).toBe('2026-12-28');
    expect(effectiveDueDate(a)).toBe('2027-01-03');
    const viewStartDate = new Date(toLocalMonday(viewStored));
    expect(taskBoxPx({ task: a, viewStartDate, weeksShown: 10, innerWidth: 1000 }).leftPx).toBeCloseTo(100, 0);
    // The staging row is already packed, so loading rebases nothing
    expect(compactTeamStaging(tasks, 's', toLocalMonday(anchorStored))).toBe(tasks);

    const pushed = projectDrag([a, { ...a, id: 'blocker' }], {
      type: 'move', taskIds: ['a'],
      initialStates: [{ id: 'a', startDate: new Date(a.startDate), duration: 1 }],
      deltaWeeks: 0,
      sourceContainer: { kind: 'lane', laneId: 'l' },
      targetContainer: { kind: 'lane', laneId: 'l' },
      teams: [{ id: 's', viewMode: 'swimlane', lanes: [{ id: 'l' }] }],
    });
    expect(pushed.find(t => t.id === 'blocker').startDate).toBe(new Date(2027, 0, 4).toISOString());
  });

  it('should_normalize_files_and_history_and_keep_other_fields', () => {
    const stored = berlin(28);
    inZone('America/New_York');
    const local = '2026-12-28T05:00:00.000Z';
    const history = [
      { id: '1', changes: { startDate: { from: stored, to: '2026-12-30T12:00:00.000Z' } } },
      { id: '2', changes: { _snapshot: { id: 't', startDate: stored } } },
      { id: '3', changes: { _snapshot: { id: 'team' } } },
      { id: '4', changes: null },
    ];
    const project = validateProject({ tasks: [{ id: 't', startDate: stored }, { id: 'u' }], history });

    expect(project.tasks[0].startDate).toBe(local);
    expect(project.tasks[1]).not.toHaveProperty('startDate');
    expect(project.history).toEqual(normalizeHistoryDates(history));
    expect(project.history).toEqual([
      { id: '1', changes: { startDate: { from: local, to: '2026-12-30T12:00:00.000Z' } } },
      { id: '2', changes: { _snapshot: { id: 't', startDate: local } } },
      history[2],
      history[3],
    ]);
  });

  it('should_recognize_the_echo_of_an_own_write', () => {
    inZone('America/New_York');
    const registry = createPendingFlushRegistry();
    const task = fromDbTask(row('a', '2026-12-28T05:00:00.000Z'));
    registry.add('task', 'a', task);

    expect(registry.isEcho('task', 'a', fromDbTaskChange(row('a', '2026-12-28T05:00:00+00:00')))).toBe(true);
  });
});

describe('cloud sync between Berlin and New York', () => {
  // A client only acts while the process is in its zone
  const client = (zone, rows) => {
    inZone(zone);
    let tasks = rows.map(fromDbTask);
    const sbProject = { upsertTask: vi.fn(async () => {}), removeTask: vi.fn(async () => {}) };
    const coordinator = createCloudSyncCoordinator({
      sbProject, canWrite: () => true,
      mutators: { applyTasks: (fn) => { tasks = fn(tasks); }, applyTeams: () => {}, applyTitle: () => {} },
    });
    coordinator.setProjectId('P');
    coordinator.noteLocalChange('task', tasks);
    const act = async (fn) => {
      inZone(zone);
      fn();
      coordinator.noteLocalChange('task', tasks);
      await vi.advanceTimersByTimeAsync(2000);
    };
    return {
      sbProject,
      task: () => tasks[0],
      load: () => act(() => {}),
      rename: (title) => act(() => { tasks = tasks.map(t => ({ ...t, title })); }),
      receive: (dbRow) => act(() => coordinator.onRemoteEvent('task', { eventType: 'UPDATE', task: fromDbTaskChange(dbRow) })),
      resync: () => act(() => coordinator.resync({ fetchAll: async () => ({ tasks: rows.map(fromDbTask), teams: null, title: null }) })),
      sent: () => {
        const dbRow = toDbTask(sbProject.upsertTask.mock.lastCall[0]);
        return { ...dbRow, start_date: dbRow.start_date.replace('.000Z', '+00:00') };
      },
    };
  };

  it('should_write_only_changes_and_not_answer_each_other', async () => {
    vi.useFakeTimers();
    const rows = [{ id: 'a', title: 'A', start_date: '2026-12-27T23:00:00+00:00', duration: 1, color: 'blue' }];
    const berlin = client('Europe/Berlin', rows);
    const newYork = client('America/New_York', rows);
    await berlin.load();
    await newYork.load();
    await newYork.resync();
    expect(berlin.sbProject.upsertTask).not.toHaveBeenCalled();
    expect(newYork.sbProject.upsertTask).not.toHaveBeenCalled();

    await newYork.rename('B');
    expect(newYork.sent().start_date).toBe('2026-12-28T05:00:00+00:00');
    await berlin.receive(newYork.sent());
    await newYork.receive(newYork.sent());

    expect(berlin.task()).toMatchObject({ title: 'B', startDate: '2026-12-27T23:00:00.000Z' });
    expect(newYork.task()).toMatchObject({ title: 'B', startDate: '2026-12-28T05:00:00.000Z' });
    expect(berlin.sbProject.upsertTask).not.toHaveBeenCalled();
    expect(newYork.sbProject.upsertTask).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
