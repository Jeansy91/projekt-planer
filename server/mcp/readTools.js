import { z } from 'zod';
import { readNotes } from './format.js';
import { notesOf, projectsOf, taskRow, taskRows } from './queries.js';
import { date, id, limit, offset, refuse } from './tool.js';
import { personalView, taskView, todoView } from './view.js';

const page = (items, { limit: size, offset: from }) => ({ total: items.length, offset: from, items: items.slice(from, from + size) });

const byDueDate = (a, b) => (a.effective_due_date ?? '9999').localeCompare(b.effective_due_date ?? '9999')
  || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

export const readTools = ({ read }) => {
  read('list_projects', {
    description: 'Lists the projects the user can see, with their own role (owner, admin, editor or viewer). Viewers cannot change anything.',
    input: {},
  }, async ({ query, claims }) => ({ projects: await projectsOf(query, claims.sub) }));

  read('get_project', {
    description: 'One project with its teams, their lanes and task counts. Use the team and lane ids for create_task and update_task. '
      + 'In a team with view_mode "swimlane", tasks of one lane cannot overlap in time.',
    input: { project_id: id },
  }, async ({ query, claims, args }) => {
    const [project] = await projectsOf(query, claims.sub, args.project_id);
    if (!project) refuse('Project not found.');
    const teams = await query(`select id, name, view_mode from public.teams where project_id = $1 order by position, id`, [project.id]);
    const lanes = await query(`select l.id, l.name, l.team_id from public.lanes l join public.teams t on t.id = l.team_id
      where t.project_id = $1 order by l.position, l.id`, [project.id]);
    const tasks = await taskRows(query, { projectId: project.id });
    const count = (rows) => ({ total: rows.length, done: rows.filter((row) => taskView(row).done).length });
    return {
      ...project,
      task_counts: count(tasks),
      teams: teams.map((team) => ({
        ...team,
        lanes: lanes.filter((lane) => lane.team_id === team.id).map(({ id: laneId, name }) => ({ id: laneId, name })),
        task_counts: count(tasks.filter((row) => row.team_id === team.id)),
      })),
    };
  });

  read('list_tasks', {
    description: 'Tasks of all projects of the user, or of one project, earliest effective due date first. '
      + 'Returns "total" (all matches); page with limit and offset. '
      + 'due_before and due_after include the given day and compare the effective due date '
      + '(the explicit due date, else the last day of the bar). search matches the title.',
    input: {
      project_id: id.optional(),
      team_id: id.optional(),
      done: z.boolean().optional(),
      due_before: date.optional(),
      due_after: date.optional(),
      search: z.string().max(200).optional(),
      limit,
      offset,
    },
  }, async ({ query, args }) => {
    const search = args.search?.toLowerCase();
    const tasks = (await taskRows(query, { projectId: args.project_id, teamId: args.team_id }))
      .map(taskView)
      .filter((task) => (args.done === undefined || task.done === args.done)
        && (!args.due_before || (task.effective_due_date !== null && task.effective_due_date <= args.due_before))
        && (!args.due_after || (task.effective_due_date !== null && task.effective_due_date >= args.due_after))
        && (!search || task.title.toLowerCase().includes(search)))
      .sort(byDueDate);
    return page(tasks, args);
  });

  read('get_task', {
    description: 'One task with notes as plain text, todos and the tasks it depends on (it can start when they have ended).',
    input: { task_id: id },
  }, async ({ query, args }) => {
    const row = await taskRow(query, args.task_id);
    if (!row) refuse('Task not found.');
    const ids = row.depends_on ?? [];
    // Ids of deleted Tasks may remain in the list and are left out
    const others = ids.length
      ? await query('select id, title from public.tasks where project_id = $1', [row.project_id])
      : [];
    const byId = new Map(others.map((task) => [task.id, task]));
    return {
      ...taskView(row),
      color: row.color,
      notes: readNotes(await notesOf(query, row.id)),
      todos: row.todos.map(todoView),
      depends_on: ids.map((other) => byId.get(other)).filter(Boolean),
    };
  });

  read('list_personal_tasks', {
    description: 'The user\'s personal tasks (no project, no bar, only the user sees them) with their todos, earliest due date first.',
    input: { done: z.boolean().optional(), limit, offset },
  }, async ({ query, args }) => {
    const rows = await query(`select id, title, due_date::text as due_date, done, todos from public.personal_tasks
      order by due_date nulls last, title, id`);
    const tasks = rows.map(personalView).filter((task) => args.done === undefined || task.done === args.done);
    return page(tasks, args);
  });
};
