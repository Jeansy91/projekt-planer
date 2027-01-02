// Reads that several tools share.

// A date column would become a Date of the time zone of the server
export const TASK_COLUMNS = `t.id, t.project_id, t.title, t.start_date, t.duration, t.color, t.team_id, t.lane_id,
  t.position, t.todos, t.due_date::text as due_date, t.done, t.milestone, t.depends_on`;

const ROLE = `case when p.owner_id = $1 then 'owner' else coalesce(
  (select m.role from public.project_members m where m.project_id = p.id and m.user_id = $1), 'viewer') end`;

/** The projects the user can see, with the role there. */
export const projectsOf = (query, userId, projectId = null) => query(`select p.id, p.title, p.updated_at, ${ROLE} as role
  from public.projects p where $2::uuid is null or p.id = $2 order by p.updated_at desc, p.id`, [userId, projectId]);

const TASK_FROM = `select ${TASK_COLUMNS}, p.title as project_title, tm.name as team_name, l.name as lane_name
  from public.tasks t join public.projects p on p.id = t.project_id
  left join public.teams tm on tm.id = t.team_id left join public.lanes l on l.id = t.lane_id`;

export const taskRows = (query, { projectId = null, teamId = null }) => query(`${TASK_FROM}
  where ($1::uuid is null or t.project_id = $1) and ($2::uuid is null or t.team_id = $2)`, [projectId, teamId]);

export const taskRow = async (query, taskId) => (await query(`${TASK_FROM} where t.id = $1`, [taskId]))[0];

export const notesOf = async (query, taskId) => (await query('select notes from public.tasks where id = $1', [taskId]))[0]?.notes;
