// @vitest-environment jsdom
// What a user can see of the Cloud sync, from the React state to the stored
// rows. Only the transport below `useSupabaseProject` is replaced.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useCloudSync } from './useCloudSync';
import { useSupabaseProject } from './useSupabaseProject';
import { fromDbTaskChange } from '../data/supabaseMappers';

const { channels, cloud } = vi.hoisted(() => ({ channels: {}, cloud: { db: null } }));

vi.mock('./useRealtimeChannel', () => ({
  useRealtimeChannel: (options) => {
    channels[options.user.id] = options;
    return { activeUsers: [] };
  },
}));

// Transport adapter: the requests of the data API over the fake database.
vi.mock('../data/supabase', () => ({ supabase: {}, isSupabaseConfigured: true }));
vi.mock('../data/apiRequest', () => {
  const answer = (data, error = null) => ({ data: error ? null : data, error });
  const read = (table, filters, pick = (rows) => rows) => {
    const { rows, error } = cloud.db.select(table, filters);
    return answer(error ? null : pick(rows), error);
  };
  const request = (method, path, body) => {
    const [, area, id, child] = path.split('/');
    if (method === 'PUT') return answer(null, cloud.db.upsert(area, body).error);
    if (method === 'PATCH') return answer(null, cloud.db.update(area, id, body).error);
    if (method === 'DELETE') return answer(null, cloud.db.delete(area, id).error);
    if (!child) {
      const { rows, error } = cloud.db.select(area, [['id', id]]);
      return answer(rows?.[0], error ?? (rows.length ? null : { code: 'not_found', message: 'No such project' }));
    }
    if (child === 'membership') {
      return read('project_members', [['project_id', id], ['user_id', cloud.db.member]], (rows) => rows[0] ?? null);
    }
    if (child === 'lanes') {
      const teams = cloud.db.select('teams', [['project_id', id]]);
      if (teams.error) return answer(null, teams.error);
      return read('lanes', [['team_id', teams.rows.map((t) => t.id)]]);
    }
    return read(child, [['project_id', id]]);
  };
  return { apiRequest: async (...args) => request(...args) };
});

const { createFakeCloudDb } = await import('../test/fakeCloudDb');

const PROJECT = 'p1';
const row = (id, extra) => ({
  id, project_id: PROJECT, title: id, start_date: '2026-01-05T00:00:00+00:00', duration: 2,
  color: 'blue', team_id: 'team', lane_id: 'lane', notes: '', position: 0, todos: [], due_date: null,
  done: false, milestone: false, depends_on: [], ...extra,
});

const seed = () => cloud.db.seed({
  projects: [{ id: PROJECT, title: 'Plan', owner_id: 'anna' }],
  project_members: [{ project_id: PROJECT, user_id: 'ben', role: 'editor' }],
  teams: [
    { id: 'team', project_id: PROJECT, name: 'A', color: 'blue', icon: 'users', view_mode: 'gantt', collapsed: false, position: 0 },
    { id: 'team2', project_id: PROJECT, name: 'B', color: 'blue', icon: 'users', view_mode: 'gantt', collapsed: false, position: 1 },
  ],
  lanes: [{ id: 'lane', team_id: 'team', name: 'L', position: 0 }],
  tasks: [row('one'), row('two', { position: 1 })],
});

const wait = (ms = 2000) => act(() => vi.advanceTimersByTimeAsync(ms));

// One user with the project open.
const join = async (id) => {
  const saves = [];
  const user = { id };
  const { result } = renderHook(() => {
    const [tasks, setTasks] = useState([]);
    const [teams, setTeams] = useState([]);
    const [title, setTitle] = useState('');
    const [projectId, setProjectId] = useState(null);
    const sbProject = useSupabaseProject(user);
    // Writes of this member are checked against its own rights.
    const writing = Object.fromEntries(Object.entries(sbProject).map(([name, fn]) => [name, (...args) => {
      cloud.db.member = id;
      return fn(...args);
    }]));
    const sync = useCloudSync({
      enabled: !!projectId, projectId, sbProject: writing, user, tasks, teams, projectTitle: title,
      setTasks, setTeams, setProjectTitle: setTitle,
      onSaveResult: (ok) => saves.push(ok), canWrite: true,
    });
    return { tasks, teams, title, setTasks, setTeams, setTitle, setProjectId, sbProject, sync };
  });

  cloud.db.member = id;
  const project = await result.current.sbProject.loadProject(PROJECT);
  act(() => {
    result.current.setTasks(project.tasks);
    result.current.setTeams(project.teams);
    result.current.setTitle(project.title);
    result.current.setProjectId(PROJECT);
  });
  await wait();

  return {
    saves,
    get: () => result.current,
    edit: async (kind, update) => {
      act(() => result.current[{ tasks: 'setTasks', teams: 'setTeams', title: 'setTitle' }[kind]](update));
      await wait();
    },
    resync: async () => {
      await act(async () => { channels[id].onReconnect(); });
      await wait();
    },
    receive: (kind, event) => act(() => { channels[id][kind](event); }),
  };
};

const patch = (id, changes) => (list) => list.map(x => (x.id === id ? { ...x, ...changes } : x));
const without = (id) => (list) => list.filter(x => x.id !== id);
const stored = (table, id) => cloud.db.tables[table].find(r => r.id === id);
const ids = (table) => cloud.db.tables[table].map(r => r.id);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  cloud.db = createFakeCloudDb();
  seed();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('cloud sync — save', () => {
  it('should_store_added_and_changed_objects_and_the_title', async () => {
    const anna = await join('anna');

    await anna.edit('teams', list => [...list, { id: 'team3', name: 'C', lanes: [{ id: 'lane3', name: 'N' }] }]);
    await anna.edit('tasks', list => [...patch('one', { title: 'renamed', todos: [{ id: 'x', done: true }] })(list),
      { id: 'three', title: 'new', startDate: '2026-02-02T00:00:00.000Z', duration: 1, color: 'red', teamId: 'team3', laneId: 'lane3' }]);
    await anna.edit('title', 'New plan');

    expect(stored('tasks', 'one')).toMatchObject({ title: 'renamed', todos: [{ id: 'x', done: true }], project_id: PROJECT });
    expect(stored('tasks', 'three')).toMatchObject({ title: 'new', team_id: 'team3', lane_id: 'lane3', project_id: PROJECT });
    expect(stored('teams', 'team3')).toMatchObject({ name: 'C', position: 2, project_id: PROJECT });
    expect(stored('lanes', 'lane3')).toMatchObject({ name: 'N', team_id: 'team3', position: 0 });
    expect(stored('projects', PROJECT)).toMatchObject({ title: 'New plan', owner_id: 'anna' });
    expect(anna.saves.every(Boolean)).toBe(true);
  });
});

describe('cloud sync — retry after failure', () => {
  it('should_report_the_failure_and_send_the_change_with_the_next_one', async () => {
    const anna = await join('anna');
    cloud.db.offline = true;

    await anna.edit('tasks', patch('one', { title: 'offline' }));
    await anna.edit('title', 'Offline plan');

    expect(anna.saves.at(-1)).toBe(false);
    expect(stored('tasks', 'one').title).toBe('one');

    cloud.db.offline = false;
    await anna.edit('tasks', patch('two', { title: 'later' }));

    expect(stored('tasks', 'one').title).toBe('offline');
    expect(stored('tasks', 'two').title).toBe('later');
    expect(stored('projects', PROJECT).title).toBe('Offline plan');
    expect(anna.saves.at(-1)).toBe(true);
  });

  it('should_send_an_unsaved_delete_on_resync', async () => {
    const anna = await join('anna');
    cloud.db.offline = true;
    await anna.edit('tasks', without('one'));
    cloud.db.offline = false;

    await anna.resync();

    expect(ids('tasks')).toEqual(['two']);
    expect(anna.get().tasks.map(t => t.id)).toEqual(['two']);
  });

  it('should_report_a_rejected_write_as_not_saved', async () => {
    const vera = await join('vera');
    cloud.db.readOnly.add('vera');

    await vera.edit('tasks', patch('one', { title: 'rejected' }));

    expect(vera.saves.at(-1)).toBe(false);
    expect(stored('tasks', 'one').title).toBe('one');
  });

  it('should_take_a_delete_that_matches_no_row_as_done', async () => {
    const vera = await join('vera');
    cloud.db.readOnly.add('vera');

    await vera.edit('tasks', without('one'));

    expect(vera.saves.every(Boolean)).toBe(true);
    expect(ids('tasks')).toContain('one');
  });
});

describe('cloud sync — two members', () => {
  const update = (id) => ({ eventType: 'UPDATE', task: fromDbTaskChange(stored('tasks', id)), oldId: id });

  it('should_keep_the_changes_of_both_to_different_fields_of_one_task', async () => {
    const anna = await join('anna');
    const ben = await join('ben');

    await anna.edit('tasks', patch('one', { title: 'by Anna' }));
    ben.receive('onTaskChange', update('one'));
    await ben.edit('tasks', patch('one', { duration: 7 }));
    anna.receive('onTaskChange', update('one'));

    expect(stored('tasks', 'one')).toMatchObject({ title: 'by Anna', duration: 7 });
    expect(anna.get().tasks[0]).toMatchObject({ title: 'by Anna', duration: 7 });
    expect(ben.get().tasks[0]).toMatchObject({ title: 'by Anna', duration: 7 });
  });

  it('should_let_the_unsaved_change_of_a_member_win_on_resync', async () => {
    const anna = await join('anna');
    const ben = await join('ben');
    cloud.db.offline = true;
    await ben.edit('tasks', patch('one', { title: 'by Ben' }));
    cloud.db.offline = false;
    await anna.edit('tasks', patch('one', { title: 'by Anna' }));
    await anna.edit('tasks', patch('two', { duration: 9 }));

    await ben.resync();

    expect(stored('tasks', 'one').title).toBe('by Ben');
    expect(stored('tasks', 'two').duration).toBe(9);
    expect(ben.get().tasks.map(t => [t.title, t.duration])).toEqual([['by Ben', 2], ['two', 9]]);
  });
});

describe('cloud sync — delete', () => {
  it('should_delete_a_task_a_lane_and_a_team', async () => {
    const anna = await join('anna');

    await anna.edit('tasks', without('two'));
    await anna.edit('teams', patch('team', { lanes: [] }));
    await anna.edit('teams', without('team2'));

    expect(ids('tasks')).toEqual(['one']);
    expect(ids('lanes')).toEqual([]);
    expect(ids('teams')).toEqual(['team']);
    expect(anna.saves.every(Boolean)).toBe(true);
  });

  it('should_take_a_delete_of_an_object_another_member_already_deleted', async () => {
    const anna = await join('anna');
    const ben = await join('ben');
    await anna.edit('tasks', without('one'));

    await ben.edit('tasks', without('one'));

    expect(ben.saves.every(Boolean)).toBe(true);
    expect(ids('tasks')).toEqual(['two']);
  });
});

describe('cloud sync — resync', () => {
  it('should_load_what_others_changed_and_write_nothing', async () => {
    const anna = await join('anna');
    const ben = await join('ben');
    await anna.edit('tasks', list => without('two')(patch('one', { title: 'changed' })(list)));
    await anna.edit('teams', patch('team', { name: 'Renamed', lanes: [{ id: 'lane', name: 'L2' }] }));
    await anna.edit('title', 'Renamed plan');
    const rows = structuredClone(cloud.db.tables);

    await ben.resync();

    expect(ben.get().tasks.map(t => t.title)).toEqual(['changed']);
    expect(ben.get().teams[0]).toMatchObject({ name: 'Renamed', lanes: [{ id: 'lane', name: 'L2' }] });
    expect(ben.get().title).toBe('Renamed plan');
    expect(cloud.db.tables).toEqual(rows);
    expect(ben.saves).toEqual([]);
  });

  it('should_keep_the_local_state_when_the_server_cannot_be_read', async () => {
    const anna = await join('anna');
    cloud.db.offline = true;

    await anna.resync();

    expect(anna.get().tasks.map(t => t.id)).toEqual(['one', 'two']);
    expect(anna.get().teams).toHaveLength(2);
  });
});
