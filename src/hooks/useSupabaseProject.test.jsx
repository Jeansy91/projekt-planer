// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSupabaseProject } from './useSupabaseProject';
import { reconstructStateAt } from '../utils/historyCore';

const { calls, results } = vi.hoisted(() => ({ calls: [], results: {} }));

vi.mock('../data/supabase', () => ({
  supabase: {
    from: (table) => ({
      // Every filter chain resolves to the result configured for its table
      select: () => {
        const query = Promise.resolve(results[table]);
        for (const filter of ['eq', 'in', 'match', 'order', 'limit', 'single', 'maybeSingle']) query[filter] = () => query;
        return query;
      },
      upsert: async (payload) => {
        calls.push(['upsert', table, payload]);
        return { error: null };
      },
      delete: () => ({
        eq: (column, value) => ({
          select: async () => {
            calls.push(['delete', table, column, value]);
            return { data: results.deletedRows ?? [{ id: value }], error: results.deleteError ?? null };
          },
        }),
      }),
      insert: (payload) => {
        calls.push(['insert', table, payload]);
        const result = Promise.resolve({ error: table === results.failingInsert ? { message: 'boom' } : null });
        result.select = () => ({ single: async () => ({ data: { id: 'project' }, error: null }) });
        return result;
      },
    }),
  },
}));

const fullTask = {
  id: 'task', title: 'T', startDate: '2026-01-05T00:00:00.000Z', duration: 3, color: 'red',
  teamId: 'team', laneId: 'lane', notes: 'N', position: 4, todos: [{ id: 'todo' }],
  dueDate: '2026-02-01', done: true, milestone: true, dependsOn: ['bare-task'], unknown: 'dropped',
};
const bareTask = { id: 'bare-task' };

const fullRow = {
  title: 'T', start_date: '2026-01-05T00:00:00.000Z', duration: 3, color: 'red',
  notes: 'N', position: 4, todos: [{ id: 'todo' }], due_date: '2026-02-01', done: true, milestone: true, depends_on: ['bare-task'],
};
const bareRow = {
  title: undefined, start_date: undefined, duration: undefined, color: undefined,
  team_id: null, lane_id: null, notes: '', position: 0, todos: [], due_date: null, done: false, milestone: false, depends_on: [],
};

const fullTeam = { id: 'team', name: 'A', color: 'red', icon: 'star', viewMode: 'list', collapsed: true, position: 9 };
const fullTeamRow = { name: 'A', color: 'red', icon: 'star', view_mode: 'list' };
const bareTeamRow = { name: undefined, color: 'blue', icon: 'users', view_mode: 'gantt' };

const render = () => renderHook(() => useSupabaseProject({ id: 'user' })).result.current;

describe('useSupabaseProject row payloads', () => {
  beforeEach(() => {
    calls.length = 0;
    let n = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `uuid-${++n}`);
  });
  afterEach(() => vi.restoreAllMocks());

  it('upserts a task with all fields', async () => {
    await render().upsertTask(fullTask, 'project');

    expect(calls).toStrictEqual([
      ['upsert', 'tasks', { ...fullRow, id: 'task', project_id: 'project', team_id: 'team', lane_id: 'lane' }],
    ]);
  });

  it('upserts a task with optional fields missing', async () => {
    await render().upsertTask(bareTask, 'project');

    expect(calls).toStrictEqual([['upsert', 'tasks', { ...bareRow, id: 'bare-task', project_id: 'project' }]]);
  });

  it('upserts teams with and without optional fields', async () => {
    const sb = render();
    await sb.upsertTeam(fullTeam, 'project', 2);
    await sb.upsertTeam({ id: 'bare' }, 'project', 0);

    expect(calls).toStrictEqual([
      ['upsert', 'teams', { ...fullTeamRow, id: 'team', project_id: 'project', position: 2 }],
      ['upsert', 'teams', { ...bareTeamRow, id: 'bare', project_id: 'project', position: 0 }],
    ]);
  });

  it('upserts lanes with and without a name', async () => {
    const sb = render();
    await sb.upsertLane({ id: 'lane', name: 'L', teamId: 'other', position: 9 }, 'team', 1);
    await sb.upsertLane({ id: 'bare' }, 'team', 0);

    expect(calls).toStrictEqual([
      ['upsert', 'lanes', { id: 'lane', team_id: 'team', name: 'L', position: 1 }],
      ['upsert', 'lanes', { id: 'bare', team_id: 'team', name: undefined, position: 0 }],
    ]);
  });

  it('uploads the project defaults for missing settings', async () => {
    await render().uploadProject('P', [], [], {});

    expect(calls).toStrictEqual([
      ['insert', 'projects', {
        title: 'P', owner_id: 'user', view_start_date: null, weeks_shown: 12,
        density: 0, unassigned_group_collapsed: false,
      }],
    ]);
  });

  it('uploads a project with remapped ids', async () => {
    const teams = [{ ...fullTeam, lanes: [{ id: 'lane', name: 'L' }, { id: 'lane2' }] }, { id: 'bare' }];
    const settings = { viewStartDate: '2026-01-05', weeksShown: 8, density: 2, unassignedGroupCollapsed: true };

    const result = await render().uploadProject('P', teams, [fullTask, bareTask], settings);

    expect(calls).toStrictEqual([
      ['insert', 'projects', {
        title: 'P', owner_id: 'user', view_start_date: '2026-01-05', weeks_shown: 8,
        density: 2, unassigned_group_collapsed: true,
      }],
      ['insert', 'teams', [
        { ...fullTeamRow, id: 'uuid-1', project_id: 'project', position: 0 },
        { ...bareTeamRow, id: 'uuid-2', project_id: 'project', position: 1 },
      ]],
      ['insert', 'lanes', [
        { id: 'uuid-3', team_id: 'uuid-1', name: 'L', position: 0 },
        { id: 'uuid-4', team_id: 'uuid-1', name: undefined, position: 1 },
      ]],
      ['insert', 'tasks', [
        { ...fullRow, id: 'uuid-5', project_id: 'project', team_id: 'uuid-1', lane_id: 'uuid-3', depends_on: ['uuid-6'] },
        { ...bareRow, id: 'uuid-6', project_id: 'project' },
      ]],
    ]);
    expect(result.project).toStrictEqual({ id: 'project' });
    expect([...result.idMap]).toStrictEqual([
      ['team', 'uuid-1'], ['bare', 'uuid-2'], ['lane', 'uuid-3'], ['lane2', 'uuid-4'],
      ['task', 'uuid-5'], ['bare-task', 'uuid-6'],
    ]);
  });
});

describe('useSupabaseProject upload of the history', () => {
  beforeEach(() => {
    calls.length = 0;
    delete results.failingInsert;
  });
  afterEach(() => vi.restoreAllMocks());

  const at = '2026-01-05T10:00:00.000Z';
  const entry = (id, rest) => ({ id, timestamp: at, userId: 'user', action: 'updated', entityType: 'task', entityId: 'task', entityName: 'T', ...rest });
  const history = [
    entry('1', { changes: { teamId: { from: null, to: 'team' }, laneId: { from: 'gone', to: 'lane' }, notes: { from: 'a', to: 'b', rawFrom: '<p>a</p>' } } }),
    entry('2', { action: 'deleted', entityId: 'old', changes: { _snapshot: { id: 'old', teamId: 'team', laneId: null } } }),
    entry('3', { action: 'deleted', entityType: 'team', entityId: 'gone-team', userId: 'other', userName: 'O', changes: { _snapshot: { id: 'gone-team', lanes: [{ id: 'gone' }] } } }),
    entry('4', { entityType: 'project', entityId: 'local-id', userId: null, changes: { title: { from: 'A', to: 'B' } } }),
  ];
  const upload = () => render().uploadProject('P', [{ id: 'team', lanes: [{ id: 'lane' }] }], [{ id: 'task', teamId: 'team' }], {}, history);
  const historyRows = () => calls.find(([, table]) => table === 'project_history')[2];

  it('should_upload_it_with_the_new_ids', async () => {
    const { idMap } = await upload();
    const [update, deletedTask, deletedTeam, rename] = historyRows();
    const id = (old) => idMap.get(old);

    expect(update).toMatchObject({ project_id: 'project', entity_id: id('task'), user_id: 'user', created_at: at });
    expect(update.changes).toEqual({
      teamId: { from: null, to: id('team') }, laneId: { from: id('gone'), to: id('lane') },
      notes: { from: 'a', to: 'b', rawFrom: '<p>a</p>' },
    });
    expect(deletedTask.changes._snapshot).toEqual({ id: deletedTask.entity_id, teamId: id('team'), laneId: null });
    expect(deletedTeam).toMatchObject({ entity_id: id('gone-team'), user_id: null, user_name: 'O' });
    expect(deletedTeam.changes._snapshot).toEqual({ id: id('gone-team'), lanes: [{ id: id('gone') }] });
    expect(rename).toMatchObject({ entity_id: 'project', user_id: null });
    expect(historyRows().map(r => r.id)).not.toContain('1');
  });

  it('should_restore_to_an_uploaded_entry', async () => {
    const { idMap } = await upload();
    const loaded = historyRows().map(r => ({
      id: r.id, timestamp: r.created_at, userId: r.user_id, action: r.action,
      entityType: r.entity_type, entityId: r.entity_id, changes: r.changes,
    }));
    const older = { ...loaded[0], id: 'target', timestamp: '2026-01-01T00:00:00.000Z' };

    const state = reconstructStateAt('target', [loaded[1], older], { tasks: [], teams: [], title: 'P' });

    expect(state.tasks).toEqual([expect.objectContaining({ teamId: idMap.get('team') })]);
  });

  it('should_keep_the_project_when_only_the_history_fails', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    results.failingInsert = 'project_history';

    await expect(upload()).resolves.toMatchObject({ project: { id: 'project' } });

    expect(log).toHaveBeenCalled();
    expect(calls.filter(([operation]) => operation === 'delete')).toEqual([]);
  });
});

describe('useSupabaseProject loadProject', () => {
  const ok = (data) => ({ data, error: null });
  const failed = (code) => ({ data: null, error: { code, message: 'boom' } });

  beforeEach(() => {
    Object.assign(results, {
      projects: ok({ id: 'p1', title: 'P', owner_id: 'other' }),
      teams: ok([{ id: 'team', name: 'A', position: 0 }]),
      lanes: ok([{ id: 'lane', team_id: 'team', name: 'L', position: 0 }]),
      tasks: ok([{ id: 'task', title: 'T' }]),
      project_members: ok({ role: 'editor' }),
    });
  });

  it('loads a shared project with the membership role', async () => {
    const project = await render().loadProject('p1');

    expect(project).toMatchObject({ id: 'p1', title: 'P', ownerId: 'other', role: 'editor' });
    expect(project.teams[0].lanes).toStrictEqual([{ id: 'lane', name: 'L' }]);
    expect(project.tasks.map(t => t.id)).toStrictEqual(['task']);
  });

  it('falls back to viewer without a membership row', async () => {
    results.project_members = ok(null);

    expect((await render().loadProject('p1')).role).toBe('viewer');
  });

  it.each([
    ['projects', 'loadProject'],
    ['teams', 'loadTeams'],
    ['lanes', 'loadLanes'],
    ['tasks', 'loadTasks'],
    ['project_members', 'loadMembership'],
  ])('throws when the %s query fails', async (table, operation) => {
    results[table] = failed('57014');

    await expect(render().loadProject('p1')).rejects.toThrow(`[Supabase] ${operation}: boom`);
  });

  it.each(['PGRST116', '22P02'])('returns null for the project error %s', async (code) => {
    results.projects = failed(code);

    expect(await render().loadProject('p1')).toBeNull();
  });
});

describe('useSupabaseProject upload cleanup', () => {
  beforeEach(() => {
    calls.length = 0;
  });
  afterEach(() => {
    delete results.failingInsert;
    delete results.deleteError;
    vi.restoreAllMocks();
  });

  const upload = () => render().uploadProject(
    'Plan', [{ id: 'team', lanes: [{ id: 'lane' }] }], [{ id: 'task', teamId: 'team' }], {},
  );
  const deletions = () => calls.filter(([operation]) => operation === 'delete');

  it.each(['teams', 'lanes', 'tasks'])('should_delete_the_new_project_when_inserting_%s_fails', async (table) => {
    results.failingInsert = table;

    await expect(upload()).rejects.toThrow('boom');

    expect(deletions()).toEqual([['delete', 'projects', 'id', 'project']]);
  });

  it('should_keep_the_upload_error_when_the_cleanup_fails_too', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    results.failingInsert = 'tasks';
    results.deleteError = { message: 'offline' };

    await expect(upload()).rejects.toThrow('uploadTasks');

    expect(log).toHaveBeenCalled();
  });

  it('should_not_delete_anything_after_a_successful_upload', async () => {
    await upload();

    expect(deletions()).toEqual([]);
  });
});

describe('useSupabaseProject deleteProject', () => {
  afterEach(() => {
    delete results.deletedRows;
    delete results.deleteError;
  });

  it('should_report_a_deleted_project', async () => {
    expect(await render().deleteProject('p1')).toBe(true);
  });

  it('should_report_a_failed_delete', async () => {
    results.deleteError = { message: 'offline' };

    expect(await render().deleteProject('p1')).toBe(false);
  });

  it('should_report_a_delete_that_matches_no_row_as_failed', async () => {
    results.deletedRows = [];

    expect(await render().deleteProject('p1')).toBe(false);
  });
});

describe('useSupabaseProject listed roles', () => {
  afterEach(() => {
    delete results.projects;
    delete results.project_members;
  });

  it('should_assume_viewer_when_the_role_of_a_shared_project_is_unknown', async () => {
    results.projects = { data: [
      { id: 'own', owner_id: 'user' },
      { id: 'member', owner_id: 'other' },
      { id: 'no-role', owner_id: 'other' },
      { id: 'no-membership', owner_id: 'other' },
    ] };
    results.project_members = { data: [{ project_id: 'member', role: 'editor' }, { project_id: 'no-role', role: null }] };

    const listed = await render().listProjects();

    expect(listed.map(p => p.role)).toEqual(['owner', 'editor', 'viewer', 'viewer']);
  });
});

describe('useSupabaseProject start dates of another time zone', () => {
  const timeZone = process.env.TZ;
  beforeEach(() => { process.env.TZ = 'America/New_York'; });
  afterEach(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });

  // Monday, 28 December, as written in Berlin
  const stored = '2026-12-27T23:00:00+00:00';
  const local = '2026-12-28T05:00:00.000Z';

  it('should_load_view_settings_and_history_as_local_monday', async () => {
    Object.assign(results, {
      projects: { data: { id: 'project', owner_id: 'user', view_start_date: stored } },
      teams: { data: [] },
      tasks: { data: [] },
      user_project_settings: { data: { view_start_date: stored } },
      project_history: { data: [{ id: 'h', changes: { startDate: { from: stored, to: stored } } }] },
    });
    const sb = render();

    expect((await sb.loadProject('project')).viewStartDate).toBe(local);
    expect((await sb.loadUserProjectSettings('project')).viewStartDate).toBe(local);
    expect((await sb.loadHistory('project'))[0].changes.startDate).toEqual({ from: local, to: local });
  });
});

describe('useSupabaseProject list that cannot be read', () => {
  afterEach(() => {
    delete results.projects;
    delete results.project_members;
  });

  it.each(['projects', 'project_members'])('should_throw_when_reading_%s_fails', async (table) => {
    results.projects = { data: [{ id: 'own', owner_id: 'user' }] };
    results[table] = { data: null, error: { message: 'boom' } };

    await expect(render().listProjects()).rejects.toThrow('boom');
  });
});
