import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCloudSyncCoordinator } from './cloudSyncCoordinator';
import { fromDbTaskChange, toDbTask } from '../data/supabaseMappers';
import { compactTeamStaging, getStagingTasks } from './staging';

// Stub sbProject — records ops; resolves immediately.
const makeStubProject = () => {
  const calls = [];
  return {
    calls,
    upsertTask: vi.fn(async (t, pid) => { calls.push(['upsertTask', t, pid]); }),
    removeTask: vi.fn(async (id) => { calls.push(['removeTask', id]); }),
    upsertTeam: vi.fn(async (t, pid, pos) => { calls.push(['upsertTeam', t, pid, pos]); }),
    removeTeam: vi.fn(async (id) => { calls.push(['removeTeam', id]); }),
    upsertLane: vi.fn(async (l, tid, pos) => { calls.push(['upsertLane', l, tid, pos]); }),
    removeLane: vi.fn(async (id) => { calls.push(['removeLane', id]); }),
    updateProjectSettings: vi.fn(async (pid, settings) => { calls.push(['updateProjectSettings', pid, settings]); }),
  };
};

const makeInMemoryMutators = () => {
  let tasks = [];
  let teams = [];
  let title = '';
  return {
    state: () => ({ tasks, teams, title }),
    applyTasks: (fn) => { tasks = fn(tasks); },
    applyTeams: (fn) => { teams = fn(teams); },
    applyTitle: (value) => { title = value; },
    seed: ({ tasks: t, teams: tm, title: ti }) => {
      if (t) tasks = t;
      if (tm) teams = tm;
      if (ti !== undefined) title = ti;
    },
  };
};

const flush = () => new Promise(resolve => setTimeout(resolve, 250));

describe('cloudSyncCoordinator — Echo filter', () => {
  let coord, sbProject, mutators, suppressDetection;

  beforeEach(() => {
    sbProject = makeStubProject();
    mutators = makeInMemoryMutators();
    suppressDetection = vi.fn();
    coord = createCloudSyncCoordinator({
      sbProject,
      mutators: { applyTasks: mutators.applyTasks, applyTeams: mutators.applyTeams, applyTitle: mutators.applyTitle },
      suppressDetection,
    });
    coord.setProjectId('P1');
  });

  it('should_drop_echo_when_remote_task_event_matches_pending_flush', async () => {
    // Hold the upsert pending so the registry entry survives long enough for
    // the simulated echo to arrive — this is the realistic race window.
    let resolveUpsert;
    sbProject.upsertTask.mockImplementation(() => new Promise(r => { resolveUpsert = r; }));

    const t = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    const t2 = { id: 'task2', title: 'B', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    mutators.seed({ tasks: [t] });
    coord.noteLocalChange('task', [t]);              // first-seen baseline
    coord.noteLocalChange('task', [t, t2]);          // schedules flush
    await new Promise(r => setTimeout(r, 200));      // let debounce fire; upsert now pending

    // Echo arrives with identical payload while the flush is still in flight.
    coord.onRemoteEvent('task', { eventType: 'INSERT', task: t2 });
    expect(mutators.state().tasks.length).toBe(1);   // echo dropped — task2 not re-added by remote

    resolveUpsert();
    await flush();
  });

  it('should_apply_foreign_event_when_fingerprint_differs', async () => {
    const t = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    mutators.seed({ tasks: [t] });
    coord.noteLocalChange('task', [t]);

    // Foreign UPDATE — different title.
    coord.onRemoteEvent('task', { eventType: 'UPDATE', task: { ...t, title: 'FOREIGN' } });
    expect(mutators.state().tasks[0].title).toBe('FOREIGN');
    expect(suppressDetection).toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — flush', () => {
  let coord, sbProject, mutators;

  beforeEach(() => {
    sbProject = makeStubProject();
    mutators = makeInMemoryMutators();
    coord = createCloudSyncCoordinator({
      sbProject,
      mutators,
      suppressDetection: vi.fn(),
    });
    coord.setProjectId('P1');
  });

  it('should_not_flush_on_first_seen_baseline', async () => {
    const t = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    coord.noteLocalChange('task', [t]);
    await flush();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });

  it('should_flush_added_task_after_debounce', async () => {
    const t1 = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    coord.noteLocalChange('task', [t1]);  // baseline
    coord.noteLocalChange('task', [t1, { ...t1, id: 'task2', title: 'B' }]);
    await flush();
    expect(sbProject.upsertTask).toHaveBeenCalled();
    const upsertedIds = sbProject.upsertTask.mock.calls.map(c => c[0].id);
    expect(upsertedIds).toContain('task2');
  });

  it('should_refuse_suspicious_bulk_team_delete', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const teams = [
      { id: 't1', name: 'A', color: 'blue', lanes: [] },
      { id: 't2', name: 'B', color: 'red', lanes: [] },
      { id: 't3', name: 'C', color: 'green', lanes: [] },
      { id: 't4', name: 'D', color: 'yellow', lanes: [] },
    ];
    coord.noteLocalChange('team', teams);          // baseline
    coord.noteLocalChange('team', [teams[0]]);     // remove 3 of 4 = suspicious
    await flush();
    expect(sbProject.removeTeam).not.toHaveBeenCalled();
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining('suspicious bulk delete'), expect.any(Object));
    consoleWarn.mockRestore();
  });
});

describe('cloudSyncCoordinator — project switch', () => {
  it('should_clear_baselines_when_project_id_changes', async () => {
    const sbProject = makeStubProject();
    const mutators = makeInMemoryMutators();
    const coord = createCloudSyncCoordinator({
      sbProject,
      mutators,
      suppressDetection: vi.fn(),
    });
    coord.setProjectId('P1');
    const t = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
    coord.noteLocalChange('task', [t]);  // baseline for P1

    coord.setProjectId('P2');
    // New project — first noteLocalChange should be baseline, not flush.
    coord.noteLocalChange('task', [{ ...t, title: 'different' }]);
    await flush();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — resync', () => {
  it('should_replace_state_and_advance_baselines_on_resync', async () => {
    const sbProject = makeStubProject();
    const mutators = makeInMemoryMutators();
    const coord = createCloudSyncCoordinator({
      sbProject,
      mutators,
      suppressDetection: vi.fn(),
    });
    coord.setProjectId('P1');

    const fresh = {
      tasks: [{ id: 'fresh1', title: 'X', startDate: '2026-02-02', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 }],
      teams: [{ id: 'tA', name: 'Alpha', color: 'blue', lanes: [] }],
      title: 'NewTitle',
    };
    await coord.resync({ fetchAll: async () => fresh });

    expect(mutators.state().tasks).toEqual(fresh.tasks);
    expect(mutators.state().teams[0].id).toBe('tA');
    expect(mutators.state().title).toBe('NewTitle');

    // After resync, a noteLocalChange equal to the fresh state should NOT flush.
    coord.noteLocalChange('task', fresh.tasks);
    await flush();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — title baseline', () => {
  const setup = () => {
    const sbProject = makeStubProject();
    const mutators = makeInMemoryMutators();
    const coord = createCloudSyncCoordinator({
      sbProject,
      mutators: { applyTasks: mutators.applyTasks, applyTeams: mutators.applyTeams, applyTitle: mutators.applyTitle },
      suppressDetection: vi.fn(),
    });
    return { sbProject, coord };
  };

  it('should_flush_title_when_renamed_before_project_id_was_applied', async () => {
    // Arrange: boot reports the DB title, the user renames while loading
    const { sbProject, coord } = setup();
    coord.seedTitleBaseline('P1', 'Neue Aufgabenplanung');
    coord.setProjectId('P1');

    // Act: first title the watcher sees already differs from the DB
    coord.noteLocalChange('title', 'Renamed');
    await new Promise(resolve => setTimeout(resolve, 700));

    // Assert
    expect(sbProject.updateProjectSettings).toHaveBeenCalledWith('P1', { title: 'Renamed' });
  });

  it('should_not_flush_title_when_first_seen_title_equals_seeded_baseline', async () => {
    // Arrange
    const { sbProject, coord } = setup();
    coord.seedTitleBaseline('P1', 'Same');
    coord.setProjectId('P1');

    // Act
    coord.noteLocalChange('title', 'Same');
    await new Promise(resolve => setTimeout(resolve, 700));

    // Assert
    expect(sbProject.updateProjectSettings).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — save result', () => {
  const task = { id: 'task1', title: 'A', startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0 };
  const team = { id: 't1', name: 'A', color: 'blue', lanes: [] };
  let coord, sbProject, onSaveResult;

  const fail = async () => { throw new Error('offline'); };
  const changeTask = async (title) => {
    coord.noteLocalChange('task', [{ ...task, title }]);
    await flush();
  };

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sbProject = makeStubProject();
    onSaveResult = vi.fn();
    coord = createCloudSyncCoordinator({
      sbProject,
      mutators: makeInMemoryMutators(),
      suppressDetection: vi.fn(),
      onSaveResult,
    });
    coord.setProjectId('P1');
    coord.noteLocalChange('task', [task]);
    coord.noteLocalChange('team', [team]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should_report_failure_after_retry_and_success_after_next_flush', async () => {
    sbProject.upsertTask.mockImplementationOnce(fail).mockImplementationOnce(fail);
    await changeTask('B');
    expect(onSaveResult.mock.calls).toEqual([[false]]);

    await changeTask('C');
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_report_success_when_the_retry_succeeds', async () => {
    sbProject.upsertTask.mockImplementationOnce(fail);
    await changeTask('B');
    expect(onSaveResult.mock.calls).toEqual([[true]]);
  });

  it('should_keep_reporting_failure_while_another_kind_is_still_failing', async () => {
    sbProject.upsertTask.mockImplementation(fail);
    sbProject.updateProjectSettings.mockImplementation(fail);
    coord.noteLocalChange('title', 'Old');
    coord.noteLocalChange('title', 'New');
    await changeTask('B');
    await new Promise(r => setTimeout(r, 400));

    sbProject.upsertTask.mockImplementation(async () => {});
    await changeTask('C');
    coord.noteLocalChange('team', [{ ...team, name: 'B' }]);
    await flush();
    expect(onSaveResult).toHaveBeenLastCalledWith(false);

    sbProject.updateProjectSettings.mockImplementation(async () => {});
    coord.noteLocalChange('title', 'Newer');
    await new Promise(r => setTimeout(r, 700));
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_not_report_when_a_change_needs_no_database_write', async () => {
    coord.noteLocalChange('team', [{ ...team, collapsed: true }]);
    await flush();
    expect(onSaveResult).not.toHaveBeenCalled();
  });

  it('should_ignore_the_result_of_a_flush_for_the_previous_project', async () => {
    let reject;
    sbProject.upsertTeam
      .mockImplementationOnce(() => new Promise((_, r) => { reject = r; }))
      .mockImplementationOnce(fail);
    coord.noteLocalChange('team', [{ ...team, name: 'B' }]);
    coord.setProjectId('P2');
    reject(new Error('offline'));
    await flush();
    expect(onSaveResult).not.toHaveBeenCalled();
  });
});

// Coordinator whose local state mirrors what the React watcher would report.
const makeApp = ({ tasks = [], teams = [], title = 'Title', canWrite } = {}) => {
  const sbProject = makeStubProject();
  const mutators = makeInMemoryMutators();
  const onSaveResult = vi.fn();
  const coord = createCloudSyncCoordinator({
    sbProject, mutators, suppressDetection: vi.fn(), onSaveResult, canWrite,
  });
  coord.setProjectId('P1');
  mutators.seed({ tasks, teams, title });
  coord.noteLocalChange('task', tasks);
  coord.noteLocalChange('team', teams);
  coord.noteLocalChange('title', title);

  // A local edit: change the state, then let the watcher report it.
  const edit = (kind, next) => {
    mutators.seed({ [{ task: 'tasks', team: 'teams', title: 'title' }[kind]]: next });
    coord.noteLocalChange(kind, next);
  };
  return { sbProject, mutators, onSaveResult, coord, edit };
};

const mkTask = (id, extra = {}) => ({
  id, title: id, startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, position: 0, ...extra,
});
const mkTeam = (id, extra = {}) => ({ id, name: id, color: 'blue', icon: 'users', viewMode: 'gantt', lanes: [], ...extra });
const mkLane = (id, extra = {}) => ({ id, name: id, ...extra });
const offline = async () => { throw new Error('offline'); };
const settle = () => vi.advanceTimersByTimeAsync(3000);
const useQuietFakeTimers = () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
};
const written = (mock) => mock.mock.calls.map(c => c[0].id ?? c[0]);

describe('cloudSyncCoordinator — partially successful flush', () => {
  useQuietFakeTimers();

  const failFor = (mock, id) => mock.mockImplementation(async (value) => {
    if ((value.id ?? value) === id) throw new Error('offline');
  });

  it('should_remove_the_saved_part_when_it_is_undone_after_a_partial_failure', async () => {
    const { sbProject, edit } = makeApp({ tasks: [mkTask('a')] });
    failFor(sbProject.upsertTask, 'c');
    edit('task', [mkTask('a'), mkTask('b'), mkTask('c')]);
    await settle();

    edit('task', [mkTask('a')]);
    await settle();

    expect(written(sbProject.removeTask)).toEqual(['b']);
  });

  it('should_remove_a_saved_team_when_it_is_undone_after_a_partial_failure', async () => {
    const { sbProject, edit } = makeApp({ teams: [mkTeam('t1')] });
    failFor(sbProject.upsertTeam, 't3');
    edit('team', [mkTeam('t1'), mkTeam('t2'), mkTeam('t3')]);
    await settle();

    edit('team', [mkTeam('t1')]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t2']);
  });

  it('should_resend_the_old_lane_order_when_a_partly_saved_swap_is_undone', async () => {
    const before = [mkTeam('t1', { lanes: [mkLane('a'), mkLane('b')] })];
    const { sbProject, edit } = makeApp({ teams: before });
    failFor(sbProject.upsertLane, 'a');
    edit('team', [mkTeam('t1', { lanes: [mkLane('b'), mkLane('a')] })]);
    await settle();

    sbProject.upsertLane.mockReset().mockImplementation(async () => {});
    edit('team', before);
    await settle();

    expect(sbProject.upsertLane.mock.calls.map(c => [c[0].id, c[2]]).sort()).toEqual([['a', 0], ['b', 1]]);
  });

  it('should_resend_the_old_team_order_when_a_partly_saved_reorder_is_undone', async () => {
    const before = [mkTeam('t1'), mkTeam('t2')];
    const { sbProject, edit } = makeApp({ teams: before });
    failFor(sbProject.upsertTeam, 't1');
    edit('team', [before[1], before[0]]);
    await settle();

    sbProject.upsertTeam.mockReset().mockImplementation(async () => {});
    edit('team', [...before]);
    await settle();

    expect(sbProject.upsertTeam.mock.calls.map(c => [c[0].id, c[2]])).toEqual([['t1', 0], ['t2', 1]]);
  });

  it('should_delete_a_team_that_was_undone_while_its_insert_was_in_flight', async () => {
    const { sbProject, edit } = makeApp({ teams: [mkTeam('t1')] });
    let finish;
    sbProject.upsertTeam.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    edit('team', [mkTeam('t1'), mkTeam('t2')]);
    edit('team', [mkTeam('t1')]);
    finish();
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t2']);
  });

  it('should_rewrite_a_task_when_a_team_delete_is_undone_after_its_removal_failed', async () => {
    const team = mkTeam('t1');
    const task = mkTask('a', { teamId: 't1' });
    const { sbProject, edit } = makeApp({ teams: [team, mkTeam('t2')], tasks: [task] });
    sbProject.removeTask.mockImplementation(offline);
    edit('team', [mkTeam('t2')]);
    edit('task', []);
    await settle();

    edit('team', [team, mkTeam('t2')]);
    edit('task', [task]);
    await settle();

    // The database cleared team_id when the team was deleted.
    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_keep_a_remote_change_that_arrives_during_a_flush', async () => {
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    let finish;
    sbProject.upsertTask.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    edit('task', [mkTask('a', { title: 'mine' })]);
    await vi.advanceTimersByTimeAsync(200);

    coord.onRemoteEvent('task', { eventType: 'UPDATE', task: mkTask('a', { title: 'theirs' }) });
    coord.noteLocalChange('task', mutators.state().tasks);
    finish();
    await settle();

    expect(sbProject.upsertTask).toHaveBeenCalledTimes(1);
    expect(mutators.state().tasks[0].title).toBe('theirs');
  });
});

describe('cloudSyncCoordinator — resending unsaved changes', () => {
  useQuietFakeTimers();

  const failedTaskEdit = async (options) => {
    const app = makeApp({ tasks: [mkTask('a')], teams: [mkTeam('t1')], ...options });
    app.sbProject.upsertTask.mockImplementation(offline);
    app.edit('task', [mkTask('a', { title: 'mine' })]);
    await settle();
    app.sbProject.upsertTask.mockReset().mockImplementation(async () => {});
    return app;
  };

  it('should_resend_failed_tasks_when_a_team_changes', async () => {
    const { sbProject, edit, onSaveResult } = await failedTaskEdit();
    edit('team', [mkTeam('t1', { name: 'renamed' })]);
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['a']);
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_resend_failed_tasks_when_the_title_changes', async () => {
    const { sbProject, edit } = await failedTaskEdit();
    edit('title', 'New');
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_resend_failed_teams_and_title_when_a_task_changes', async () => {
    const { sbProject, edit, onSaveResult } = makeApp({ teams: [mkTeam('t1')] });
    sbProject.upsertTeam.mockImplementation(offline);
    sbProject.updateProjectSettings.mockImplementation(offline);
    edit('team', [mkTeam('t1', { name: 'renamed' })]);
    edit('title', 'New');
    await settle();
    sbProject.upsertTeam.mockReset().mockImplementation(async () => {});
    sbProject.updateProjectSettings.mockReset().mockImplementation(async () => {});

    edit('task', [mkTask('a')]);
    await settle();

    expect(written(sbProject.upsertTeam)).toEqual(['t1']);
    expect(sbProject.updateProjectSettings).toHaveBeenCalledWith('P1', { title: 'New' });
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_not_retry_on_its_own_while_saving_keeps_failing', async () => {
    const { sbProject, edit } = makeApp({ teams: [mkTeam('t1')] });
    sbProject.upsertTask.mockImplementation(offline);
    sbProject.upsertTeam.mockImplementation(offline);
    sbProject.updateProjectSettings.mockImplementation(offline);
    edit('team', [mkTeam('t1', { name: 'renamed' })]);
    edit('task', [mkTask('a')]);
    edit('title', 'New');
    await vi.advanceTimersByTimeAsync(60_000);
    const sent = () => [sbProject.upsertTask, sbProject.upsertTeam, sbProject.updateProjectSettings]
      .map(m => m.mock.calls.length);
    const after = sent();

    await vi.advanceTimersByTimeAsync(60_000);

    expect(sent()).toEqual(after);
  });

  it('should_clear_the_save_error_when_the_failed_change_is_undone', async () => {
    const { edit, onSaveResult, sbProject } = await failedTaskEdit();
    edit('task', [mkTask('a')]);
    await settle();

    expect(sbProject.upsertTask).not.toHaveBeenCalled();
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_not_resend_for_a_viewer_when_something_else_changes', async () => {
    const { sbProject, edit } = await failedTaskEdit({ canWrite: () => false });
    edit('team', [mkTeam('t1', { collapsed: true })]);
    await settle();

    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — resync with unsaved changes', () => {
  useQuietFakeTimers();

  const server = ({ tasks = [], teams = [], title = 'Title' } = {}) =>
    ({ fetchAll: async () => structuredClone({ tasks, teams, title }) });
  // A fetch that resolves when the test says so.
  const heldFetch = () => {
    let resolve;
    const fetchAll = vi.fn(() => new Promise(r => { resolve = r; }));
    return { loaders: { fetchAll }, respond: (data) => resolve(structuredClone(data)) };
  };
  const byId = (list) => Object.fromEntries(list.map(x => [x.id, x]));
  const laneNames = (teams) => teams.map(t => [t.id, t.lanes.map(l => l.name)]);

  it('should_keep_and_send_pending_task_changes_and_take_the_rest_from_the_server', async () => {
    const [a, b, c] = [mkTask('a'), mkTask('b'), mkTask('c')];
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [a, b, c] });
    edit('task', [{ ...a, title: 'mine' }, b, mkTask('new')]);

    await coord.resync(server({ tasks: [a, { ...b, title: 'theirs' }, c, mkTask('other')] }));
    coord.noteLocalChange('task', mutators.state().tasks);
    await settle();

    expect(Object.values(byId(mutators.state().tasks)).map(t => t.title).sort())
      .toEqual(['mine', 'new', 'other', 'theirs']);
    expect(written(sbProject.upsertTask).sort()).toEqual(['a', 'new']);
    expect(written(sbProject.removeTask)).toEqual(['c']);
  });

  it('should_let_the_unsaved_change_win_over_a_remote_one_on_the_same_task', async () => {
    const a = mkTask('a');
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [a] });
    edit('task', [{ ...a, title: 'mine' }]);

    await coord.resync(server({ tasks: [{ ...a, title: 'theirs' }] }));
    await settle();

    expect(mutators.state().tasks[0].title).toBe('mine');
    expect(sbProject.upsertTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'mine' }), 'P1');
  });

  it('should_resend_changes_that_failed_to_save_while_offline', async () => {
    const [a, team] = [mkTask('a'), mkTeam('t1')];
    const { sbProject, mutators, coord, edit, onSaveResult } = makeApp({ tasks: [a], teams: [team] });
    sbProject.upsertTask.mockImplementation(offline);
    sbProject.upsertTeam.mockImplementation(offline);
    sbProject.updateProjectSettings.mockImplementation(offline);
    edit('task', [{ ...a, title: 'mine' }]);
    edit('team', [{ ...team, name: 'mine' }]);
    edit('title', 'mine');
    await settle();
    [sbProject.upsertTask, sbProject.upsertTeam, sbProject.updateProjectSettings]
      .forEach(m => m.mockReset().mockImplementation(async () => {}));

    await coord.resync(server({ tasks: [a], teams: [team] }));
    await settle();

    expect(mutators.state().title).toBe('mine');
    expect(mutators.state().tasks[0].title).toBe('mine');
    expect(mutators.state().teams[0].name).toBe('mine');
    expect(written(sbProject.upsertTask)).toEqual(['a']);
    expect(written(sbProject.upsertTeam)).toEqual(['t1']);
    expect(sbProject.updateProjectSettings).toHaveBeenCalledWith('P1', { title: 'mine' });
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_resend_unsaved_changes_when_the_resync_itself_fails', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    edit('task', [mkTask('a', { title: 'mine' })]);

    await coord.resync({ fetchAll: async () => null });
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_keep_the_unsaved_title_and_take_a_remote_title_otherwise', async () => {
    const { mutators, coord, edit, sbProject } = makeApp();
    await coord.resync(server({ title: 'theirs' }));
    expect(mutators.state().title).toBe('theirs');

    edit('title', 'mine');
    await coord.resync(server({ title: 'theirs again' }));
    await settle();

    expect(mutators.state().title).toBe('mine');
    expect(sbProject.updateProjectSettings).toHaveBeenLastCalledWith('P1', { title: 'mine' });
  });

  it('should_keep_changes_made_while_fetching_and_send_them_afterwards', async () => {
    const a = mkTask('a');
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [a] });
    const { loaders, respond } = heldFetch();
    const done = coord.resync(loaders);

    edit('task', [{ ...a, title: 'mine' }]);
    await settle();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();

    respond({ tasks: [a], teams: [], title: 'Title' });
    await done;
    await settle();

    expect(mutators.state().tasks[0].title).toBe('mine');
    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_wait_for_a_running_flush_before_fetching', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    let finish;
    sbProject.upsertTask.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    edit('task', [mkTask('a', { title: 'mine' })]);
    await vi.advanceTimersByTimeAsync(200);
    const fetchAll = vi.fn(async () => null);

    const done = coord.resync({ fetchAll });
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchAll).not.toHaveBeenCalled();
    finish();
    await done;

    expect(fetchAll).toHaveBeenCalled();
  });

  it('should_keep_remote_events_that_arrive_while_fetching', async () => {
    const [a, b] = [mkTask('a'), mkTask('b')];
    const { sbProject, mutators, coord } = makeApp({ tasks: [a, b] });
    const { loaders, respond } = heldFetch();
    const done = coord.resync(loaders);
    await vi.advanceTimersByTimeAsync(0);

    coord.onRemoteEvent('task', { eventType: 'UPDATE', task: { ...a, title: 'theirs' } });
    coord.onRemoteEvent('task', { eventType: 'INSERT', task: mkTask('c') });
    coord.onRemoteEvent('task', { eventType: 'DELETE', oldId: 'b' });
    coord.onRemoteEvent('project', { project: { title: 'theirs' } });
    // The snapshot was taken before these changes.
    respond({ tasks: [a, b], teams: [], title: 'Title' });
    await done;
    coord.noteLocalChange('task', mutators.state().tasks);
    await settle();

    expect(mutators.state().tasks.map(t => t.title)).toEqual(['theirs', 'c']);
    expect(mutators.state().title).toBe('theirs');
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
    expect(sbProject.removeTask).not.toHaveBeenCalled();
  });

  it('should_drop_the_result_when_the_project_changes_while_fetching', async () => {
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    const { loaders, respond } = heldFetch();
    const done = coord.resync(loaders);
    await vi.advanceTimersByTimeAsync(0);

    coord.setProjectId('P2');
    mutators.seed({ tasks: [mkTask('z')] });
    coord.noteLocalChange('task', [mkTask('z')]);
    edit('task', [mkTask('z', { title: 'mine' })]);
    await settle();
    respond({ tasks: [mkTask('a')], teams: [], title: 'Old' });
    await done;

    expect(mutators.state().tasks.map(t => t.id)).toEqual(['z']);
    expect(sbProject.upsertTask.mock.calls.map(c => c[1])).toEqual(['P2']);
  });

  it('should_resume_saving_when_the_fetch_never_answers', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    coord.resync({ fetchAll: () => new Promise(() => {}) });
    edit('task', [mkTask('a', { title: 'mine' })]);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_clear_references_to_teams_and_lanes_deleted_by_others', async () => {
    const keep = mkTeam('t1', { lanes: [mkLane('l1')] });
    const gone = mkTeam('t2');
    const { sbProject, mutators, coord, edit } = makeApp({ teams: [keep, gone], tasks: [mkTask('a', { teamId: 't2' })] });
    edit('task', [
      mkTask('a', { teamId: 't2', title: 'mine' }),
      mkTask('b', { teamId: 't1', laneId: 'l1' }),
    ]);

    await coord.resync(server({ teams: [mkTeam('t1')], tasks: [mkTask('a')] }));
    await settle();

    expect(mutators.state().teams.map(t => t.id)).toEqual(['t1']);
    const tasks = byId(mutators.state().tasks);
    expect([tasks.a.teamId, tasks.b.teamId, tasks.b.laneId]).toEqual([null, 't1', null]);
    expect(sbProject.upsertTeam).not.toHaveBeenCalled();
    expect(sbProject.upsertLane).not.toHaveBeenCalled();
    expect(sbProject.upsertTask.mock.calls.map(c => [c[0].id, c[0].teamId, c[0].laneId]).sort())
      .toEqual([['a', null, null], ['b', 't1', null]]);
  });

  it('should_bring_back_a_remotely_deleted_team_only_when_it_has_unsaved_changes', async () => {
    const teams = [mkTeam('t1'), mkTeam('t2', { lanes: [mkLane('old')] }), mkTeam('t3')];
    const { sbProject, mutators, coord, edit } = makeApp({ teams });
    sbProject.upsertLane.mockImplementation(offline);
    edit('team', [teams[0], { ...teams[1], lanes: [mkLane('old'), mkLane('new')] }, teams[2]]);
    await settle();
    sbProject.upsertLane.mockReset().mockImplementation(async () => {});

    await coord.resync(server({ teams: [mkTeam('t1')] }));
    await settle();

    // t2 returns for its unsaved lane, the untouched lane stays deleted.
    expect(laneNames(mutators.state().teams)).toEqual([['t1', []], ['t2', ['new']]]);
    expect(written(sbProject.upsertTeam)).toEqual(['t2']);
    expect(written(sbProject.upsertLane)).toEqual(['new']);
  });

  it('should_merge_pending_team_and_lane_changes_with_the_server_structure', async () => {
    const t1 = mkTeam('t1', { lanes: [mkLane('a'), mkLane('b')] });
    const t2 = mkTeam('t2');
    const { sbProject, mutators, coord, edit } = makeApp({ teams: [t1, t2] });
    sbProject.upsertTeam.mockImplementation(offline);
    sbProject.upsertLane.mockImplementation(offline);
    sbProject.removeTeam.mockImplementation(offline);
    edit('team', [
      mkTeam('t3'),
      { ...t1, collapsed: true, lanes: [mkLane('a', { name: 'mine' }), mkLane('b')] },
    ]);
    await settle();
    [sbProject.upsertTeam, sbProject.upsertLane, sbProject.removeTeam]
      .forEach(m => m.mockReset().mockImplementation(async () => {}));

    await coord.resync(server({ teams: [
      mkTeam('t1', { lanes: [mkLane('a', { position: 0 }), mkLane('b', { name: 'theirs', position: 1 })] }),
      mkTeam('t2'),
      mkTeam('t4'),
    ] }));
    coord.noteLocalChange('team', mutators.state().teams);
    await settle();

    expect(laneNames(mutators.state().teams)).toEqual([['t3', []], ['t1', ['mine', 'theirs']], ['t4', []]]);
    expect(mutators.state().teams[1].collapsed).toBe(true);
    expect(written(sbProject.removeTeam)).toEqual(['t2']);
    expect(written(sbProject.upsertLane)).toEqual(['a']);
    expect(written(sbProject.upsertTeam)).toEqual(['t3']);
  });

  it('should_keep_a_pending_team_reorder', async () => {
    const teams = [mkTeam('t1'), mkTeam('t2')];
    const { sbProject, mutators, coord, edit } = makeApp({ teams });
    sbProject.upsertTeam.mockImplementation(offline);
    edit('team', [teams[1], teams[0]]);
    await settle();
    sbProject.upsertTeam.mockReset().mockImplementation(async () => {});

    await coord.resync(server({ teams }));
    await settle();

    expect(mutators.state().teams.map(t => t.id)).toEqual(['t2', 't1']);
    expect(sbProject.upsertTeam.mock.calls.map(c => [c[0].id, c[2]])).toEqual([['t2', 0], ['t1', 1]]);
  });

  it('should_restore_the_server_structure_after_a_refused_bulk_delete', async () => {
    const teams = ['t1', 't2', 't3', 't4'].map(id => mkTeam(id));
    const { sbProject, mutators, coord, edit } = makeApp({ teams });
    edit('team', [teams[0]]);

    // Another user added teams, so the same removals would no longer look suspicious.
    await coord.resync(server({ teams: [...teams, mkTeam('t5'), mkTeam('t6'), mkTeam('t7')] }));
    await settle();

    expect(mutators.state().teams).toHaveLength(7);
    expect(sbProject.removeTeam).not.toHaveBeenCalled();
  });

  it('should_keep_an_unsaved_local_change_across_a_remote_lane_event', async () => {
    const t1 = mkTeam('t1', { lanes: [mkLane('a')] });
    const { sbProject, mutators, coord, edit } = makeApp({ teams: [t1] });
    sbProject.upsertTeam.mockImplementation(offline);
    edit('team', [{ ...t1, name: 'mine' }]);
    await settle();
    coord.onRemoteEvent('lane', { eventType: 'INSERT', lane: { id: 'b', name: 'b', teamId: 't1', position: 1 } });
    sbProject.upsertTeam.mockReset().mockImplementation(async () => {});

    await coord.resync(server({ teams: [
      mkTeam('t1', { lanes: [mkLane('a', { position: 0 }), mkLane('b', { position: 1 })] }),
    ] }));
    await settle();

    expect(mutators.state().teams[0].name).toBe('mine');
    expect(written(sbProject.upsertTeam)).toEqual(['t1']);
  });

  it('should_not_write_anything_for_a_viewer', async () => {
    const a = mkTask('a');
    const { sbProject, mutators, coord, edit } = makeApp({ tasks: [a], canWrite: () => false });
    // Changes the app makes on its own, such as packing a staging row.
    sbProject.upsertTask.mockImplementation(offline);
    edit('task', [{ ...a, startDate: '2026-02-02' }]);
    await settle();
    sbProject.upsertTask.mockClear();

    await coord.resync(server({ tasks: [a] }));
    coord.noteLocalChange('task', mutators.state().tasks);
    await settle();

    expect(mutators.state().tasks).toEqual([a]);
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — refused bulk delete', () => {
  useQuietFakeTimers();

  const teams = ['t1', 't2', 't3', 't4'].map(id => mkTeam(id));

  it('should_report_that_a_refused_delete_is_not_saved', async () => {
    const { onSaveResult, edit } = makeApp({ teams });
    edit('team', [teams[0]]);
    await settle();

    expect(onSaveResult).toHaveBeenLastCalledWith(false);
  });

  it('should_withdraw_the_report_once_there_is_no_difference_left', async () => {
    const { onSaveResult, sbProject, edit } = makeApp({ teams });
    edit('team', [teams[0]]);
    await settle();
    edit('team', teams);
    await settle();

    expect(sbProject.removeTeam).not.toHaveBeenCalled();
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_withdraw_the_report_once_the_rest_is_saved', async () => {
    const { onSaveResult, sbProject, edit } = makeApp({ teams });
    edit('team', [teams[0]]);
    await settle();
    edit('team', [teams[0], teams[1], teams[2]]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t4']);
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });
});

describe('cloudSyncCoordinator — deleting a team after a refused lane delete', () => {
  useQuietFakeTimers();

  const lanes = ['a', 'b', 'c', 'd'].map(id => mkLane(id));
  const t1 = mkTeam('t1', { lanes });
  const t2 = mkTeam('t2');
  const inLane = mkTask('x', { teamId: 't1', laneId: 'a' });

  const refusedLaneDelete = async () => {
    const app = makeApp({ tasks: [inLane], teams: [t1, t2] });
    app.edit('team', [{ ...t1, lanes: [lanes[3]] }, t2]);
    app.edit('task', [{ ...inLane, laneId: null }]);
    await settle();
    expect(app.onSaveResult).toHaveBeenLastCalledWith(false);
    expect(app.sbProject.upsertTask).not.toHaveBeenCalled();
    return app;
  };

  it('should_send_the_team_delete_with_its_lanes_and_clear_the_error', async () => {
    const { sbProject, onSaveResult, edit } = await refusedLaneDelete();

    edit('task', []);
    edit('team', [t2]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t1']);
    expect(written(sbProject.removeTask)).toEqual(['x']);
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_send_the_held_task_change_when_the_task_outlives_the_team', async () => {
    const { sbProject, onSaveResult, edit } = await refusedLaneDelete();

    edit('task', [{ ...inLane, title: 'mine', teamId: null, laneId: null }]);
    edit('team', [t2]);
    await settle();

    expect(sbProject.upsertTask.mock.calls.map(c => [c[0].title, c[0].teamId, c[0].laneId])).toEqual([['mine', null, null]]);
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_keep_the_lanes_of_other_teams_refused', async () => {
    const other = mkTeam('t3', { lanes: [mkLane('e'), mkLane('f')] });
    const first = mkTeam('t1', { lanes: [mkLane('a'), mkLane('b')] });
    const { sbProject, onSaveResult, edit } = makeApp({ teams: [first, other] });
    edit('team', [{ ...first, lanes: [] }, { ...other, lanes: [] }]);
    await settle();

    edit('team', [{ ...other, lanes: [] }]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t1']);
    expect(written(sbProject.removeLane)).not.toContain('e');
    expect(written(sbProject.removeLane)).not.toContain('f');
    expect(onSaveResult).toHaveBeenLastCalledWith(false);
  });

  it('should_keep_the_lanes_refused_when_their_team_goes_in_a_refused_delete', async () => {
    const teams = [t1, t2, mkTeam('t3'), mkTeam('t4')];
    const { sbProject, onSaveResult, edit } = makeApp({ teams });
    edit('team', [{ ...t1, lanes: [lanes[3]] }, ...teams.slice(1)]);
    edit('team', [teams[3]]);
    await settle();

    expect(sbProject.removeTeam).not.toHaveBeenCalled();
    expect(sbProject.removeLane).not.toHaveBeenCalled();
    expect(onSaveResult).toHaveBeenLastCalledWith(false);
  });
});

describe('cloudSyncCoordinator — lane order on remote events', () => {
  useQuietFakeTimers();

  const lane = (id, position) => ({ id, name: id, teamId: 't1', position });
  const names = (mutators) => mutators.state().teams[0].lanes.map(l => l.name);
  // Lanes from the first load and locally added ones carry no position.
  const threeLanes = () => makeApp({ teams: [mkTeam('t1', { lanes: [mkLane('a'), mkLane('b'), mkLane('c')] })] });

  it('should_keep_the_order_when_a_lane_without_a_position_is_renamed_remotely', async () => {
    const { mutators, coord, sbProject } = threeLanes();
    coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane: { ...lane('b', 1), name: 'B' } });
    coord.noteLocalChange('team', mutators.state().teams);
    await settle();

    expect(names(mutators)).toEqual(['a', 'B', 'c']);
    expect(sbProject.upsertLane).not.toHaveBeenCalled();
  });

  it('should_keep_the_order_after_a_local_reorder_left_positions_outdated', async () => {
    const lanes = [mkLane('a', { position: 0 }), mkLane('b', { position: 1 }), mkLane('c', { position: 2 })];
    const { mutators, coord, edit } = makeApp({ teams: [mkTeam('t1', { lanes })] });
    edit('team', [mkTeam('t1', { lanes: [lanes[2], lanes[0], lanes[1]] })]);
    await settle();

    coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane: { ...lane('a', 1), name: 'A' } });

    expect(names(mutators)).toEqual(['c', 'A', 'b']);
  });

  it('should_follow_a_remote_reorder_in_any_order_of_events', async () => {
    const events = [lane('c', 0), lane('a', 1), lane('b', 2)];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
      const { mutators, coord, sbProject } = threeLanes();
      order.forEach(i => coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane: events[i] }));
      coord.noteLocalChange('team', mutators.state().teams);
      await settle();

      expect(names(mutators)).toEqual(['c', 'a', 'b']);
      expect(sbProject.upsertLane).not.toHaveBeenCalled();
    }
  });

  it('should_insert_a_remote_lane_at_its_position_among_lanes_without_one', () => {
    const { mutators, coord } = threeLanes();
    coord.onRemoteEvent('lane', { eventType: 'INSERT', lane: lane('d', 3) });

    expect(names(mutators)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('cloudSyncCoordinator — leaving a project', () => {
  useQuietFakeTimers();

  const projectsOf = (mock) => mock.mock.calls.map(c => c[1]);

  it('should_send_debounced_task_and_title_changes_when_leaving', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    edit('task', [mkTask('a', { title: 'mine' })]);
    edit('title', 'New');

    coord.dispose();
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['a']);
    expect(projectsOf(sbProject.upsertTask)).toEqual(['P1']);
    expect(sbProject.updateProjectSettings).toHaveBeenCalledWith('P1', { title: 'New' });
  });

  it('should_send_the_state_of_the_left_project_when_switching', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    edit('task', [mkTask('a', { title: 'mine' })]);

    coord.setProjectId('P2');
    coord.noteLocalChange('task', [mkTask('z')]);
    await settle();

    expect(sbProject.upsertTask.mock.calls.map(c => [c[0].id, c[1]])).toEqual([['a', 'P1']]);
    expect(sbProject.removeTask).not.toHaveBeenCalled();
  });

  it('should_send_teams_before_tasks_when_leaving', async () => {
    const { sbProject, coord, edit } = makeApp();
    edit('team', [mkTeam('t1')]);
    edit('task', [mkTask('a', { teamId: 't1' })]);

    coord.dispose();
    await settle();

    expect(sbProject.calls.map(c => c[0])).toEqual(['upsertTeam', 'upsertTask']);
  });

  it('should_send_changes_waiting_for_a_running_flush_or_resync_when_leaving', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    let finish;
    sbProject.upsertTask.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    edit('task', [mkTask('a'), mkTask('b')]);
    await vi.advanceTimersByTimeAsync(200);
    coord.resync({ fetchAll: () => new Promise(() => {}) });
    // The insert of b is still running when it is deleted again.
    edit('task', [mkTask('a', { title: 'mine' })]);

    coord.dispose();
    finish();
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['b', 'a']);
    expect(written(sbProject.removeTask)).toEqual(['b']);
  });

  it('should_not_send_anything_when_a_viewer_leaves', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')], canWrite: () => false });
    edit('task', [mkTask('a', { title: 'mine' })]);

    coord.dispose();
    await settle();

    expect(sbProject.calls).toEqual([]);
  });

  it('should_not_report_or_change_state_after_leaving', async () => {
    const { sbProject, coord, edit, mutators, onSaveResult } = makeApp({ tasks: [mkTask('a')] });
    sbProject.upsertTask.mockImplementation(offline);
    edit('task', [mkTask('a', { title: 'mine' })]);
    const apply = vi.spyOn(mutators, 'applyTasks');

    coord.dispose();
    await settle();

    expect(sbProject.upsertTask).toHaveBeenCalled();
    expect(onSaveResult).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it('should_keep_working_after_dispose', async () => {
    const { sbProject, coord } = makeApp({ tasks: [mkTask('a')] });
    coord.dispose();
    coord.setProjectId('P1');
    coord.noteLocalChange('task', [mkTask('a')]);
    coord.noteLocalChange('task', [mkTask('a', { title: 'mine' })]);
    await settle();

    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_send_right_away_when_flushing_now', async () => {
    const { sbProject, coord, edit } = makeApp({ tasks: [mkTask('a')] });
    edit('task', [mkTask('a', { title: 'mine' })]);

    coord.flushNow();
    await vi.advanceTimersByTimeAsync(0);

    expect(written(sbProject.upsertTask)).toEqual(['a']);
  });
});

describe('cloudSyncCoordinator — bulk delete guard per change', () => {
  useQuietFakeTimers();

  const teams = ['t1', 't2', 't3', 't4'].map(id => mkTeam(id));
  const tasks = teams.map(t => mkTask(`task-${t.id}`, { teamId: t.id }));
  const server = () => ({ fetchAll: async () => structuredClone({ teams, tasks, title: 'Title' }) });

  it('should_delete_teams_removed_one_after_another_while_offline', async () => {
    const { sbProject, coord, edit, mutators } = makeApp({ teams });
    sbProject.removeTeam.mockImplementation(offline);
    for (const count of [3, 2, 1]) {
      edit('team', teams.slice(0, count));
      await settle();
    }
    sbProject.removeTeam.mockReset().mockImplementation(async () => {});

    await coord.resync(server());
    await settle();

    expect(mutators.state().teams.map(t => t.id)).toEqual(['t1']);
    expect(written(sbProject.removeTeam).sort()).toEqual(['t2', 't3', 't4']);
  });

  it('should_keep_refusing_a_wipe_after_a_later_change', async () => {
    const { sbProject, edit, onSaveResult } = makeApp({ teams });
    edit('team', []);
    await settle();
    edit('team', [mkTeam('new')]);
    await settle();

    expect(sbProject.removeTeam).not.toHaveBeenCalled();
    expect(written(sbProject.upsertTeam)).toEqual(['new']);
    expect(onSaveResult).toHaveBeenLastCalledWith(false);
  });

  it('should_not_send_the_task_changes_of_a_refused_delete', async () => {
    const { sbProject, coord, edit, mutators } = makeApp({ teams, tasks });
    // One step: three Teams go, their Tasks are deleted or lose the reference.
    edit('task', [tasks[0], { ...tasks[1], teamId: null }]);
    edit('team', [teams[0]]);
    await settle();
    expect(sbProject.removeTask).not.toHaveBeenCalled();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();

    await coord.resync(server());
    await settle();

    expect(mutators.state().tasks).toEqual(tasks);
    expect(sbProject.removeTask).not.toHaveBeenCalled();
    expect(sbProject.upsertTask).not.toHaveBeenCalled();
  });

  it('should_not_send_a_refused_delete_when_leaving', async () => {
    const { sbProject, coord, edit } = makeApp({ teams, tasks });
    edit('task', []);
    edit('team', []);

    coord.dispose();
    await settle();

    expect(sbProject.removeTeam).not.toHaveBeenCalled();
    expect(sbProject.removeTask).not.toHaveBeenCalled();
  });
});

describe('cloudSyncCoordinator — team order on remote events', () => {
  useQuietFakeTimers();

  const ids = (mutators) => mutators.state().teams.map(t => t.id);
  const event = (id, position, extra = {}) => ({ ...mkTeam(id), position, ...extra });
  // Teams from the first load carry a position, locally added ones do not.
  const withAddedTeam = async () => {
    const loaded = [mkTeam('t1', { position: 0 }), mkTeam('t2', { position: 1 })];
    const app = makeApp({ teams: loaded });
    app.edit('team', [...loaded, mkTeam('new')]);
    await settle();
    app.sbProject.upsertTeam.mockClear();
    return app;
  };

  it('should_keep_a_locally_added_team_in_place_when_another_team_is_renamed_remotely', async () => {
    const { mutators, coord, sbProject } = await withAddedTeam();
    coord.onRemoteEvent('team', { eventType: 'UPDATE', team: event('t2', 1, { name: 'T2' }) });
    coord.noteLocalChange('team', mutators.state().teams);
    await settle();

    expect(ids(mutators)).toEqual(['t1', 't2', 'new']);
    expect(sbProject.upsertTeam).not.toHaveBeenCalled();
  });

  it('should_keep_a_locally_added_team_in_place_when_a_team_is_added_remotely', async () => {
    const { mutators, coord } = await withAddedTeam();
    coord.onRemoteEvent('team', { eventType: 'INSERT', team: event('other', 3) });

    expect(ids(mutators)).toEqual(['t1', 't2', 'new', 'other']);
  });

  it('should_follow_a_remote_team_reorder_in_any_order_of_events', async () => {
    const events = [event('c', 0), event('a', 1), event('b', 2)];
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const teams = ['a', 'b', 'c'].map((id, position) => mkTeam(id, { position }));
      const { mutators, coord, sbProject } = makeApp({ teams });
      order.forEach(i => coord.onRemoteEvent('team', { eventType: 'UPDATE', team: events[i] }));
      coord.noteLocalChange('team', mutators.state().teams);
      await settle();

      expect(ids(mutators)).toEqual(['c', 'a', 'b']);
      expect(sbProject.upsertTeam).not.toHaveBeenCalled();
    }
  });

  it('should_keep_an_unsaved_team_reorder_when_a_team_is_renamed_remotely', async () => {
    const teams = ['a', 'b'].map((id, position) => mkTeam(id, { position }));
    const { mutators, coord, edit, sbProject } = makeApp({ teams });
    sbProject.upsertTeam.mockImplementation(offline);
    edit('team', [teams[1], teams[0]]);
    await settle();

    coord.onRemoteEvent('team', { eventType: 'UPDATE', team: event('a', 0, { name: 'A' }) });

    expect(mutators.state().teams.map(t => t.name)).toEqual(['b', 'A']);
  });
});

describe('cloudSyncCoordinator — remote update of a locally deleted object', () => {
  useQuietFakeTimers();

  const lane = { id: 'a', name: 'theirs', teamId: 't1', position: 0 };
  const teams = [mkTeam('t1', { lanes: [mkLane('a')] }), mkTeam('t2')];

  it('should_keep_an_unsaved_lane_delete', async () => {
    const { mutators, coord, edit, sbProject } = makeApp({ teams });
    edit('team', [mkTeam('t1'), teams[1]]);

    coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane });
    coord.noteLocalChange('team', mutators.state().teams);
    await settle();

    expect(mutators.state().teams[0].lanes).toEqual([]);
    expect(written(sbProject.removeLane)).toContain('a');
  });

  it('should_keep_unsaved_team_and_task_deletes', async () => {
    const task = mkTask('x', { teamId: 't1' });
    const { mutators, coord, edit, sbProject } = makeApp({ teams, tasks: [task] });
    edit('task', []);
    edit('team', [teams[1]]);

    coord.onRemoteEvent('team', { eventType: 'UPDATE', team: { ...mkTeam('t1'), name: 'theirs', position: 0 } });
    coord.onRemoteEvent('task', { eventType: 'UPDATE', task: { ...task, title: 'theirs' } });
    coord.noteLocalChange('team', mutators.state().teams);
    coord.noteLocalChange('task', mutators.state().tasks);
    await settle();

    expect(mutators.state().teams.map(t => t.id)).toEqual(['t2']);
    expect(mutators.state().tasks).toEqual([]);
    // Sent again if the update arrived while the delete was still running.
    expect(written(sbProject.removeTeam)).toContain('t1');
    expect(written(sbProject.removeTask)).toContain('x');
  });
});

describe('cloudSyncCoordinator — late echoes', () => {
  useQuietFakeTimers();

  const report = ({ coord, mutators }) => {
    coord.noteLocalChange('task', mutators.state().tasks);
    coord.noteLocalChange('team', mutators.state().teams);
  };
  // A task event the way Realtime delivers it.
  const taskEvent = (eventType, task) => ({ eventType, task: fromDbTaskChange(toDbTask(task)) });
  const title = (mutators) => mutators.state().tasks[0]?.title;

  it('should_keep_a_newer_unsaved_change_when_an_older_echo_arrives', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    app.edit('task', [mkTask('a', { title: 'one' })]);
    await settle();
    app.edit('task', [mkTask('a', { title: 'two' })]);

    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: 'one' })));
    report(app);
    await settle();

    expect(title(app.mutators)).toBe('two');
    expect(app.sbProject.upsertTask.mock.calls.at(-1)[0].title).toBe('two');
  });

  it('should_not_step_back_through_echoes_of_saved_changes', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    for (const name of ['one', 'two']) {
      app.edit('task', [mkTask('a', { title: name })]);
      await settle();
    }

    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: 'one' })));

    expect(title(app.mutators)).toBe('two');
  });

  it('should_recognise_an_echo_without_the_unchanged_large_columns', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    app.edit('task', [mkTask('a', { title: 'one', notes: 'long', todos: [] })]);
    await settle();
    app.edit('task', [mkTask('a', { title: 'two', notes: 'long', todos: [] })]);

    const echo = taskEvent('UPDATE', mkTask('a', { title: 'one' }));
    delete echo.task.notes;
    delete echo.task.todos;
    app.coord.onRemoteEvent('task', echo);

    expect(title(app.mutators)).toBe('two');
  });

  it('should_apply_a_remote_change_that_equals_an_already_echoed_state', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    for (const name of ['one', 'two']) {
      app.edit('task', [mkTask('a', { title: name })]);
      await settle();
      app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: name })));
    }

    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: 'one' })));

    expect(title(app.mutators)).toBe('one');
  });

  it('should_end_with_the_own_write_when_a_remote_one_was_committed_before_it', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    app.edit('task', [mkTask('a', { title: 'mine' })]);
    await settle();

    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: 'theirs' })));
    report(app);
    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a', { title: 'mine' })));
    report(app);
    await settle();

    expect(title(app.mutators)).toBe('mine');
    expect(app.sbProject.upsertTask).toHaveBeenCalledTimes(1);
  });

  it('should_keep_an_unsent_field_when_a_remote_event_changes_another_one', async () => {
    const app = makeApp({ tasks: [mkTask('a', { teamId: 't1' })], teams: [mkTeam('t1')] });
    app.edit('task', [mkTask('a', { teamId: 't1', title: 'mine' })]);

    app.coord.onRemoteEvent('task', taskEvent('UPDATE', mkTask('a')));
    report(app);
    await settle();

    expect(app.mutators.state().tasks[0]).toMatchObject({ title: 'mine', teamId: null });
    expect(app.sbProject.upsertTask.mock.calls.at(-1)[0]).toMatchObject({ title: 'mine', teamId: null });
  });

  it('should_not_bring_back_a_deleted_task_with_its_late_insert_echo', async () => {
    const app = makeApp();
    app.edit('task', [mkTask('a')]);
    await settle();
    app.edit('task', []);
    await settle();

    app.coord.onRemoteEvent('task', taskEvent('INSERT', mkTask('a')));
    expect(app.mutators.state().tasks).toEqual([]);
    app.coord.onRemoteEvent('task', { eventType: 'DELETE', oldId: 'a' });
    expect(app.mutators.state().tasks).toEqual([]);
  });

  it('should_keep_a_restored_task_when_the_echo_of_its_delete_arrives', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    app.edit('task', []);
    await settle();
    app.edit('task', [mkTask('a')]);

    app.coord.onRemoteEvent('task', { eventType: 'DELETE', oldId: 'a' });
    report(app);
    await settle();

    expect(title(app.mutators)).toBe('a');
    expect(written(app.sbProject.upsertTask)).toEqual(['a']);
  });

  it('should_restore_an_own_write_that_followed_a_remote_delete', async () => {
    const app = makeApp({ tasks: [mkTask('a')] });
    app.edit('task', [mkTask('a', { title: 'mine' })]);
    await settle();

    app.coord.onRemoteEvent('task', { eventType: 'DELETE', oldId: 'a' });
    report(app);
    app.coord.onRemoteEvent('task', taskEvent('INSERT', mkTask('a', { title: 'mine' })));

    expect(title(app.mutators)).toBe('mine');
  });

  it('should_ignore_late_echoes_of_teams_and_lanes', async () => {
    const team = mkTeam('t1', { position: 0, lanes: [mkLane('a')] });
    const app = makeApp({ teams: [team] });
    for (const name of ['one', 'two']) {
      app.edit('team', [{ ...team, name, lanes: [mkLane('a', { name })] }]);
      await settle();
    }
    app.edit('team', [{ ...team, name: 'three', lanes: [] }]);
    await settle();

    app.coord.onRemoteEvent('team', { eventType: 'UPDATE', team: { ...mkTeam('t1'), name: 'one', position: 0 } });
    app.coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane: { id: 'a', name: 'one', teamId: 't1', position: 0 } });

    expect(app.mutators.state().teams).toMatchObject([{ name: 'three', lanes: [] }]);
  });

  it('should_keep_a_saved_lane_delete_when_an_older_remote_update_arrives_late', async () => {
    const app = makeApp({ teams: [mkTeam('t1', { lanes: [mkLane('a')] })] });
    app.edit('team', [mkTeam('t1')]);
    await settle();

    app.coord.onRemoteEvent('lane', { eventType: 'UPDATE', lane: { id: 'a', name: 'theirs', teamId: 't1', position: 0 } });

    expect(app.mutators.state().teams[0].lanes).toEqual([]);
  });

  it('should_keep_a_newer_title_when_an_older_echo_arrives', async () => {
    const app = makeApp();
    for (const name of ['one', 'two']) {
      app.edit('title', name);
      await settle();
    }
    app.edit('title', 'three');

    app.coord.onRemoteEvent('project', { project: { title: 'one' } });
    await settle();

    expect(app.mutators.state().title).toBe('three');
    expect(app.sbProject.updateProjectSettings).toHaveBeenLastCalledWith('P1', { title: 'three' });
  });
});

describe('cloudSyncCoordinator — team positions with gaps', () => {
  useQuietFakeTimers();

  const teams = ['a', 'b', 'c'].map((id, position) => mkTeam(id, { position }));
  const sent = (sbProject) => sbProject.upsertTeam.mock.calls.map(c => [c[0].id, c[2]]);

  // Deleting a team leaves a gap, so the index of a later one is taken.
  it('should_not_save_two_teams_at_the_same_position_after_a_delete', async () => {
    const { sbProject, edit } = makeApp({ teams });
    edit('team', [teams[1], teams[2]]);
    await settle();

    edit('team', [teams[1], { ...teams[2], name: 'C' }]);
    await settle();
    edit('team', [teams[1], { ...teams[2], name: 'C' }, mkTeam('d')]);
    await settle();

    expect(sent(sbProject)).toEqual([['c', 2], ['d', 3]]);
  });

  it('should_rewrite_all_positions_when_there_is_no_room_for_a_team', async () => {
    const { sbProject, edit } = makeApp({ teams });
    edit('team', [teams[0], mkTeam('d'), teams[1], teams[2]]);
    await settle();

    expect(sent(sbProject)).toEqual([['a', 0], ['d', 1], ['b', 2], ['c', 3]]);
  });
});

describe('cloudSyncCoordinator — cascade events of an own delete', () => {
  useQuietFakeTimers();

  // Deleting a Lane and its Team emits one Task event per cascade; the first
  // still names the Team.
  it('should_not_point_a_task_back_at_a_deleted_team', async () => {
    const teams = [mkTeam('t1', { lanes: [mkLane('l1')] }), mkTeam('t2')];
    const task = mkTask('a', { teamId: 't1', laneId: 'l1' });
    const { sbProject, mutators, coord, edit } = makeApp({ teams, tasks: [task] });
    edit('task', [mkTask('a')]);
    edit('team', [teams[1]]);
    await settle();
    edit('task', [mkTask('a', { title: 'mine' })]);

    coord.onRemoteEvent('task', { eventType: 'UPDATE', task: mkTask('a', { teamId: 't1' }) });
    coord.dispose();
    await settle();

    expect(mutators.state().tasks[0].teamId).toBe(null);
    expect(sbProject.upsertTask.mock.calls.at(-1)[0]).toMatchObject({ title: 'mine', teamId: null });
  });

  it('should_not_point_a_task_back_when_the_event_arrives_after_a_resync', async () => {
    const task = mkTask('a', { teamId: 't1' });
    const { mutators, coord, edit } = makeApp({ teams: [mkTeam('t1'), mkTeam('t2')], tasks: [task] });
    edit('task', [mkTask('a')]);
    edit('team', [mkTeam('t2')]);
    await settle();
    await coord.resync({ fetchAll: async () => structuredClone({ tasks: [mkTask('a')], teams: [mkTeam('t2')], title: 'Title' }) });

    coord.onRemoteEvent('task', { eventType: 'UPDATE', task });

    expect(mutators.state().tasks[0].teamId).toBe(null);
  });
});

describe('cloudSyncCoordinator — lanes of a deleted team', () => {
  useQuietFakeTimers();

  const lanes = (...ids) => ids.map(id => mkLane(id));

  it('should_delete_a_team_that_holds_most_of_the_lanes', async () => {
    const teams = [mkTeam('t1', { lanes: lanes('a', 'b', 'c') }), mkTeam('t2', { lanes: lanes('d') })];
    const { sbProject, onSaveResult, edit } = makeApp({ teams });
    edit('team', [teams[1]]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t1']);
    expect(written(sbProject.removeLane)).toEqual(['a', 'b', 'c']);
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });

  it('should_still_refuse_a_lane_wipe_of_a_remaining_team_and_release_it_when_most_lanes_are_back', async () => {
    const teams = [mkTeam('t1', { lanes: lanes('a', 'b', 'c') }), mkTeam('t2', { lanes: lanes('d', 'e', 'f', 'g') })];
    const { sbProject, onSaveResult, edit } = makeApp({ teams });
    edit('team', [mkTeam('t2', { lanes: lanes('g') })]);
    await settle();

    expect(written(sbProject.removeTeam)).toEqual(['t1']);
    expect(written(sbProject.removeLane)).toEqual(['a', 'b', 'c']);
    expect(onSaveResult).toHaveBeenLastCalledWith(false);

    edit('team', [mkTeam('t2', { lanes: lanes('d', 'e', 'g') })]);
    await settle();

    expect(written(sbProject.removeLane)).toContain('f');
    expect(onSaveResult).toHaveBeenLastCalledWith(true);
  });
});

describe('cloudSyncCoordinator — remote project rename', () => {
  const setup = () => {
    const mutators = makeInMemoryMutators();
    const suppressDetection = vi.fn();
    const coord = createCloudSyncCoordinator({ sbProject: makeStubProject(), mutators, suppressDetection });
    coord.setProjectId('P1');
    mutators.seed({ title: 'Title' });
    coord.noteLocalChange('title', 'Title');
    const rename = (title) => coord.onRemoteEvent('project', { eventType: 'UPDATE', project: { title } });
    return { coord, mutators, suppressDetection, rename };
  };

  it('should_keep_a_remote_rename_out_of_the_undo_history', () => {
    const { mutators, suppressDetection, rename } = setup();
    rename('Theirs');

    expect(mutators.state().title).toBe('Theirs');
    expect(suppressDetection).toHaveBeenCalledTimes(1);
  });

  it('should_not_suppress_detection_for_a_dropped_project_event', () => {
    const { coord, suppressDetection, rename } = setup();
    rename('Title');
    coord.noteLocalChange('title', 'Mine');
    rename('Theirs');

    expect(suppressDetection).not.toHaveBeenCalled();
    coord.dispose();
  });
});

// Two users on one DB. Each packs the Staging rows from the own View, as App does
// when the View or the Teams change (ADR 0002: the View is per user).
describe('cloudSyncCoordinator — staging rows of two Views', () => {
  useQuietFakeTimers();

  const week = (n) => new Date(2026, 0, 5 + 7 * n).toISOString();
  const staged = (id, n, extra = {}) => mkTask(id, { teamId: 't1', startDate: week(n), ...extra });
  const swimlane = mkTeam('t1', { viewMode: 'swimlane', lanes: [mkLane('l1')] });

  const makeDb = (tasks) => {
    const rows = new Map(tasks.map(t => [t.id, { ...t }]));
    const users = [];
    const writes = [];
    const emit = (kind, event) => users.forEach(u => setTimeout(() => u.coord.onRemoteEvent(kind, structuredClone(event)), 10));
    const snapshot = () => ({ tasks: [...rows.values()].map(t => ({ ...t })), teams: [structuredClone(swimlane)], title: 'Title' });
    const order = () => [...rows.values()].filter(t => !t.laneId)
      .sort((a, b) => a.startDate.localeCompare(b.startDate)).map(t => t.id);

    const open = (anchor, { canWrite } = {}) => {
      const user = { anchor, tasks: snapshot().tasks, teams: snapshot().teams };
      const sbProject = {
        ...makeStubProject(),
        upsertTask: async (task) => {
          writes.push([task.id, task.startDate]);
          const eventType = rows.has(task.id) ? 'UPDATE' : 'INSERT';
          rows.set(task.id, { ...task });
          emit('task', { eventType, task });
        },
        removeTask: async (id) => {
          writes.push([id, null]);
          rows.delete(id);
          emit('task', { eventType: 'DELETE', oldId: id });
        },
      };
      // Like React: an applied change is reported to the watcher afterwards.
      const apply = (key, kind) => (fn) => {
        const next = fn(user[key]);
        if (next === user[key]) return;
        user[key] = next;
        setTimeout(() => user.coord.noteLocalChange(kind, user[key]), 0);
      };
      user.coord = createCloudSyncCoordinator({
        sbProject, canWrite, stagingAnchor: () => user.anchor,
        mutators: { applyTasks: apply('tasks', 'task'), applyTeams: apply('teams', 'team'), applyTitle: () => {} },
      });
      user.edit = (next) => {
        user.tasks = next;
        user.coord.noteLocalChange('task', next);
      };
      user.scroll = (to) => {
        user.anchor = to;
        const next = compactTeamStaging(user.tasks, 't1', to);
        if (next !== user.tasks) user.edit(next);
      };
      user.row = () => getStagingTasks(user.tasks, 't1').map(t => t.id);
      user.dates = () => getStagingTasks(user.tasks, 't1').map(t => t.startDate);
      user.resync = () => user.coord.resync({ fetchAll: async () => snapshot() });
      user.coord.setProjectId('P1');
      user.coord.noteLocalChange('task', user.tasks);
      user.coord.noteLocalChange('team', user.teams);
      user.scroll(anchor);
      users.push(user);
      return user;
    };
    return { rows, writes, open, order };
  };

  const three = () => [staged('a', 0), staged('b', 1), staged('c', 2)];
  const packed = (anchor) => [anchor, anchor + 1, anchor + 2].map(week);

  it('should_write_nothing_when_users_open_scroll_and_resync', async () => {
    const db = makeDb(three());
    const [ann, ben] = [db.open(week(10)), db.open(week(-4))];
    await settle();
    ann.scroll(week(20));
    ben.scroll(week(3));
    await settle();
    await ann.resync();
    ben.coord.flushNow();
    await settle();

    expect(db.writes).toEqual([]);
    expect(ann.dates()).toEqual(packed(20));
    expect(ben.dates()).toEqual(packed(3));
  });

  it('should_save_a_field_change_without_moving_the_task_in_the_stored_row', async () => {
    const db = makeDb(three());
    const [ann, ben] = [db.open(week(10)), db.open(week(-4))];
    ann.edit(ann.tasks.map(t => (t.id === 'b' ? { ...t, title: 'mine' } : t)));
    await settle();

    expect(db.writes).toEqual([['b', week(1)]]);
    expect(db.order()).toEqual(['a', 'b', 'c']);
    expect(ben.row()).toEqual(['a', 'b', 'c']);
    expect(ben.tasks.find(t => t.id === 'b').title).toBe('mine');
    expect(ben.dates()).toEqual(packed(-4));
  });

  it.each([
    ['reordered', (tasks) => tasks.map(t => ({ ...t, startDate: week({ a: 11, b: 10, c: 12 }[t.id]) })), ['b', 'a', 'c']],
    ['added', (tasks) => [...tasks, staged('d', 13)], ['a', 'b', 'c', 'd']],
    ['pulled_into_a_lane', (tasks) => tasks.map(t => (t.id === 'a' ? { ...t, laneId: 'l1' }
      : { ...t, startDate: week({ b: 10, c: 11 }[t.id]) })), ['b', 'c']],
    ['deleted', (tasks) => tasks.filter(t => t.id !== 'b')
      .map(t => (t.id === 'c' ? { ...t, startDate: week(11) } : t)), ['a', 'c']],
    ['resized', (tasks) => compactTeamStaging(tasks.map(t => (t.id === 'a' ? { ...t, duration: 3 } : t)), 't1', week(10)), ['a', 'b', 'c']],
  ])('should_show_the_same_row_to_the_other_user_when_a_task_is_%s', async (_, change, expected) => {
    const db = makeDb(three());
    const [ann, ben] = [db.open(week(10)), db.open(week(-4))];
    ann.edit(change(ann.tasks));
    await settle();
    const sent = db.writes.length;
    ann.scroll(week(30));
    ben.scroll(week(-9));
    await settle();

    expect(sent).toBeGreaterThan(0);
    expect(db.writes.length).toBe(sent);
    expect(db.order()).toEqual(expected);
    expect(ann.row()).toEqual(expected);
    expect(ben.row()).toEqual(expected);
    expect(ben.dates()[0]).toBe(week(-9));
    expect(new Set(ben.dates()).size).toBe(expected.length);
  });

  it('should_take_a_reorder_of_others_on_resync', async () => {
    const db = makeDb(three());
    const ann = db.open(week(10));
    db.rows.set('c', staged('c', -1));
    await ann.resync();
    await settle();

    expect(ann.row()).toEqual(['c', 'a', 'b']);
    expect(ann.dates()).toEqual(packed(10));
    expect(db.writes).toEqual([]);
  });

  it('should_keep_an_unsaved_reorder_across_a_resync', async () => {
    const db = makeDb(three());
    const [ann, ben] = [db.open(week(10)), db.open(week(-4))];
    ann.edit(ann.tasks.map(t => ({ ...t, startDate: week({ a: 11, b: 10, c: 12 }[t.id]) })));
    await ann.resync();
    await settle();

    expect(db.order()).toEqual(['b', 'a', 'c']);
    expect(ben.row()).toEqual(['b', 'a', 'c']);
  });

  it('should_never_write_for_a_viewer', async () => {
    const db = makeDb(three());
    const ann = db.open(week(10));
    const vera = db.open(week(40), { canWrite: () => false });
    vera.scroll(week(50));
    ann.edit(ann.tasks.map(t => ({ ...t, startDate: week({ a: 12, b: 11, c: 10 }[t.id]) })));
    await settle();

    expect(vera.row()).toEqual(['c', 'b', 'a']);
    expect(vera.dates()).toEqual(packed(50));
    expect(db.writes).toEqual([['a', week(12)], ['b', week(11)], ['c', week(10)]]);
  });

  it.each([
    ['deletes_the_team', { eventType: 'DELETE', oldId: 't1' }],
    ['turns_it_into_a_gantt_team', { eventType: 'UPDATE', team: { ...swimlane, viewMode: 'gantt', position: 0 } }],
  ])('should_write_nothing_when_somebody_else_%s', async (_, event) => {
    const db = makeDb(three());
    const ann = db.open(week(10));
    ann.coord.onRemoteEvent('team', event);
    await settle();

    expect(db.writes).toEqual([]);
    expect(ann.tasks.map(t => t.startDate)).toEqual([week(0), week(1), week(2)]);
  });
});
