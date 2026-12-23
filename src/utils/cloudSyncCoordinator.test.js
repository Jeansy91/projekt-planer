import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCloudSyncCoordinator } from './cloudSyncCoordinator';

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
