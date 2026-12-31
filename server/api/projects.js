import { ApiError } from './errors.js';
import { checkList, checkObject, checkRows, insert, list, one, returned, update, upsert } from './sql.js';

const SETTINGS = ['title', 'view_start_date', 'weeks_shown', 'density', 'unassigned_group_collapsed'];
const TEAM = ['id', 'name', 'color', 'icon', 'view_mode', 'position'];
const LANE = ['id', 'team_id', 'name', 'position'];
const TASK = ['id', 'title', 'start_date', 'duration', 'color', 'team_id', 'lane_id', 'notes', 'position', 'todos',
  'due_date', 'done', 'milestone', 'depends_on'];
const HISTORY = ['id', 'project_id', 'action', 'entity_type', 'entity_id', 'entity_name', 'changes', 'user_id', 'user_name'];
const MY_TASK = ['todos', 'due_date', 'done'];
const VIEW = ['view_start_date', 'weeks_shown', 'collapsed_team_ids', 'unassigned_collapsed'];

// What one upload of a local project may hold
const MAX_UPLOAD_ROWS = 100_000;
// An action on many Tasks writes one entry each
const MAX_HISTORY_ROWS = 100_000;
const LARGE = 50 * 1024 * 1024;

export const projectRoutes = (route) => {
  route.read('/projects', () => async ({ query }) => list(query,
    'select id, title, updated_at, owner_id from public.projects order by updated_at desc'));

  route.write('post', '/projects', ({ body, userId }) => {
    const [sql, values] = insert('projects', { ...checkObject(body, ['title']), owner_id: userId });
    return async ({ query }) => (await returned(query, `${sql} returning *`, values)).slice(1, -1);
  });

  route.read('/projects/:id', ({ params }) => async ({ query }) => {
    const project = await one(query, 'select * from public.projects where id = $1', [params.id]);
    if (!project) throw new ApiError(404, 'not_found', 'No such project');
    return project;
  });

  route.write('patch', '/projects/:id', ({ body, params }) => {
    const statement = update('projects', checkObject(body, SETTINGS), params.id);
    return async ({ query }) => { if (statement) await query(...statement); };
  });

  // A delete the policies refuse matches no row, the client counts the answer
  route.write('delete', '/projects/:id', ({ params }) => ({ query }) =>
    returned(query, 'delete from public.projects where id = $1 returning id', [params.id]));

  const children = {
    teams: 'select * from public.teams where project_id = $1',
    lanes: 'select l.* from public.lanes l join public.teams t on t.id = l.team_id where t.project_id = $1',
    tasks: 'select * from public.tasks where project_id = $1',
    history: 'select * from public.project_history where project_id = $1 order by created_at desc limit 200',
  };
  for (const [name, sql] of Object.entries(children)) {
    route.read(`/projects/:id/${name}`, ({ params }) => ({ query }) => list(query, sql, [params.id]));
  }

  route.write('put', '/teams/:id', ({ body, params }) => {
    const statement = upsert('teams', { ...checkObject(body, [...TEAM, 'project_id']), id: params.id });
    return async ({ query }) => { await query(...statement); };
  });
  route.write('put', '/lanes/:id', ({ body, params }) => {
    const statement = upsert('lanes', { ...checkObject(body, LANE), id: params.id });
    return async ({ query }) => { await query(...statement); };
  });
  route.write('put', '/tasks/:id', ({ body, params }) => {
    const statement = upsert('tasks', { ...checkObject(body, [...TASK, 'project_id']), id: params.id });
    return async ({ query }) => { await query(...statement); };
  });
  // Deletes of rows that are gone or hidden succeed, as before
  for (const table of ['teams', 'lanes', 'tasks']) {
    route.write('delete', `/${table}/:id`, ({ params }) => async ({ query }) => {
      await query(`delete from public.${table} where id = $1`, [params.id]);
    });
  }

  // The Tasks of all projects, for the task planner
  route.read('/tasks', () => ({ query }) => list(query, `select id, project_id, title, start_date, duration, team_id,
    position, todos, due_date, done, milestone from public.tasks order by id`));
  route.write('patch', '/tasks/:id', ({ body, params }) => {
    const statement = update('tasks', checkObject(body, MY_TASK), params.id);
    if (!statement) throw new ApiError(400, 'invalid_body', 'Nothing to change');
    return ({ query }) => returned(query, `${statement[0]} returning t.id`, statement[1]);
  });

  route.write('put', '/projects/:id/history', ({ body, params }) => {
    const rows = checkRows(body, HISTORY, MAX_HISTORY_ROWS).map((row) => ({ ...row, project_id: params.id }));
    return async ({ query }) => { if (rows.length) await query(...upsert('project_history', rows)); };
  }, { maxBody: LARGE });
  route.write('post', '/history/delete', ({ body }) => {
    const ids = checkList(checkObject(body, ['ids']).ids, MAX_HISTORY_ROWS);
    return async ({ query }) => {
      await query('delete from public.project_history where id = any($1::uuid[])', [ids]);
    };
  });

  route.read('/projects/:id/settings', ({ params, userId }) => async ({ query }) => await one(query,
    'select * from public.user_project_settings where user_id = $1 and project_id = $2', [userId, params.id]) ?? 'null');
  route.write('put', '/projects/:id/settings', ({ body, params, userId }) => {
    const statement = upsert('user_project_settings',
      { ...checkObject(body, VIEW), user_id: userId, project_id: params.id }, 'user_id, project_id');
    return async ({ query }) => { await query(...statement); };
  });

  // A local project in one transaction: no half project can remain
  route.write('post', '/uploads', ({ body, userId }) => {
    const upload = checkObject(body, ['project', 'teams', 'lanes', 'tasks', 'history']);
    const project = { ...checkObject(upload.project, ['id', ...SETTINGS]), owner_id: userId };
    const teams = checkRows(upload.teams, TEAM, MAX_UPLOAD_ROWS);
    const lanes = checkRows(upload.lanes, LANE, MAX_UPLOAD_ROWS);
    const tasks = checkRows(upload.tasks, TASK, MAX_UPLOAD_ROWS);
    const history = checkRows(upload.history, [...HISTORY, 'created_at'], MAX_HISTORY_ROWS);

    return async ({ query, logError }) => {
      const [sql, values] = insert('projects', project);
      const stored = (await returned(query, `${sql} returning *`, values)).slice(1, -1);
      const { id } = JSON.parse(stored);
      const ofProject = (rows) => rows.map((row) => ({ ...row, project_id: id }));
      if (teams.length) await query(...insert('teams', ofProject(teams)));
      if (lanes.length) await query(...insert('lanes', lanes));
      if (tasks.length) await query(...insert('tasks', ofProject(tasks)));

      // The project is complete without its history, so a failure there is only reported
      let withHistory = true;
      if (history.length) {
        await query('savepoint history');
        try {
          await query(...insert('project_history', ofProject(history)));
        } catch (error) {
          logError(error);
          await query('rollback to savepoint history');
          withHistory = false;
        }
      }
      return `{"project":${stored},"history":${withHistory}}`;
    };
  }, { maxBody: LARGE });
};
