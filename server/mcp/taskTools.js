import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { COLORS, readNotes, startKey, toNotes, toStartDate, toTodos } from './format.js';
import { taskEntry, toAppTask, writeHistory } from './history.js';
import { notesOf, projectsOf, TASK_COLUMNS, taskRow } from './queries.js';
import { afterStaging, checkLaneFree } from './schedule.js';
import { CREATE, date, id, newTodos, noProject, noTask, refuse, title, todoChanges, UPDATE } from './tool.js';
import { changeTodos, checkDone } from './todos.js';
import { taskView, todoView } from './view.js';

const notes = z.string().max(50_000);
const duration = z.int().min(1).max(520);
const color = z.enum(COLORS);

const NOTES_HINT = 'notes is plain text, one paragraph per line.';
const PLACEMENT_HINT = 'start_date is moved to the Monday of its week. A milestone lasts exactly 1 week. '
  + 'lane_id must belong to the team. In a swimlane team, tasks of one lane must not overlap, and a task without a lane '
  + 'is put into Staging behind the last staged task, whatever its start_date.';

/**
 * The Team, which must be of the project, and the Lane, which must be of the
 * Team: the policies alone would accept those of others. The lock on the Team
 * keeps two calls from taking the same place.
 */
const placeIn = async (query, projectId, teamId, laneId) => {
  if (!teamId) {
    if (laneId) refuse('lane_id needs a team_id: a lane belongs to a team.');
    return null;
  }
  const [team] = await query(
    'select id, view_mode from public.teams where id = $1 and project_id = $2 for no key update', [teamId, projectId],
  );
  if (!team) refuse('There is no such team in this project.');
  if (laneId) {
    const [lane] = await query('select id from public.lanes where id = $1 and team_id = $2', [laneId, teamId]);
    if (!lane) refuse('There is no such lane in this team.');
  }
  return team;
};

const nextPosition = async (query, projectId, teamId) => (await query(
  `select coalesce(max(position), -1) + 1 as position from public.tasks where project_id = $1 and team_id is not distinct from $2`,
  [projectId, teamId],
))[0].position;

// Column names come from here, never from the request
const COLUMNS = {
  title: 'title', startDate: 'start_date', duration: 'duration', color: 'color', teamId: 'team_id', laneId: 'lane_id',
  notes: 'notes', todos: 'todos', dueDate: 'due_date', done: 'done', milestone: 'milestone', position: 'position',
};

const values = (task) => Object.fromEntries(Object.entries(task).map(([field, value]) => [COLUMNS[field], value]));

const answer = async (query, taskId, message) => {
  const row = await taskRow(query, taskId);
  return {
    task: { ...taskView(row), color: row.color, todos: row.todos.map(todoView) },
    ...(message && { message }),
  };
};

const STAGED = 'The task is in Staging behind the other staged tasks, so its start_date was set accordingly.';

export const taskTools = ({ write }) => {
  write('create_task', {
    annotations: CREATE,
    description: `Creates a task in a project. ${PLACEMENT_HINT} duration_weeks is 2 if not given (1 for a milestone). ${NOTES_HINT}`,
    input: {
      project_id: id,
      title,
      start_date: date,
      duration_weeks: duration.optional(),
      team_id: id.nullable().optional(),
      lane_id: id.nullable().optional(),
      due_date: date.nullable().optional(),
      notes: notes.optional(),
      color: color.optional(),
      milestone: z.boolean().optional(),
      todos: newTodos.optional(),
    },
  }, async ({ query, claims, args }) => {
    const { project_id: projectId, team_id: teamId = null, lane_id: laneId = null, milestone = false } = args;
    const [project] = await projectsOf(query, claims.sub, projectId);
    if (!project || project.role === 'viewer') noProject();
    if (milestone && (args.duration_weeks ?? 1) !== 1) refuse('A milestone lasts exactly 1 week.');

    const team = await placeIn(query, projectId, teamId, laneId);
    const taskId = randomUUID();
    const weeks = args.duration_weeks ?? (milestone ? 1 : 2);
    let startDate = toStartDate(args.start_date);
    const swimlane = team?.view_mode === 'swimlane';
    let message;
    if (swimlane && !laneId) {
      const behind = await afterStaging(query, { taskId, teamId });
      if (behind) {
        startDate = behind;
        message = STAGED;
      }
    }
    if (swimlane && laneId) await checkLaneFree(query, { taskId, laneId, startDate, duration: weeks });

    const [{ count }] = await query('select count(*)::int as count from public.tasks where project_id = $1', [projectId]);
    const row = {
      id: taskId,
      project_id: projectId,
      ...values({
        title: args.title,
        startDate,
        duration: weeks,
        color: args.color ?? COLORS[count % COLORS.length],
        teamId,
        laneId,
        notes: toNotes(args.notes),
        todos: toTodos(args.todos ?? [], randomUUID),
        dueDate: args.due_date ?? null,
        done: false,
        milestone,
        position: await nextPosition(query, projectId, teamId),
      }),
    };
    const columns = Object.keys(row);
    await query(`insert into public.tasks (${columns.join(', ')})
      select ${columns.join(', ')} from json_populate_record(null::public.tasks, $1::json)`, [JSON.stringify(row)]);
    await writeHistory(query, claims, projectId, taskEntry(null, toAppTask(row)));
    return answer(query, taskId, message);
  });

  write('update_task', {
    annotations: UPDATE,
    description: 'Changes a task; only the given fields change, and null clears team_id, lane_id or due_date. '
      + `${PLACEMENT_HINT} A new team without lane_id clears the lane. A task with todos is done exactly when all todos are `
      + `done, so "done" is refused for it. ${NOTES_HINT} New notes replace the old ones including their formatting.`,
    input: {
      task_id: id,
      title: title.optional(),
      start_date: date.optional(),
      duration_weeks: duration.optional(),
      team_id: id.nullable().optional(),
      lane_id: id.nullable().optional(),
      due_date: date.nullable().optional(),
      notes: notes.nullable().optional(),
      color: color.optional(),
      done: z.boolean().optional(),
      milestone: z.boolean().optional(),
      add_todos: newTodos.optional(),
      update_todos: todoChanges.optional(),
    },
  }, async ({ query, claims, args }) => {
    const { task_id: taskId, ...given } = args;
    if (!Object.values(given).some((value) => value !== undefined)) refuse('Nothing to change.');

    // The lock needs the right to update: a viewer gets no row here
    const [row] = await query(`select ${TASK_COLUMNS} from public.tasks t where t.id = $1 for update`, [taskId]);
    if (!row) noTask();
    const before = toAppTask({ ...row, notes: await notesOf(query, taskId) });

    const milestone = args.milestone ?? before.milestone;
    if (milestone && (args.duration_weeks ?? 1) !== 1) refuse('A milestone lasts exactly 1 week.');
    const todos = changeTodos(before.todos, args);
    checkDone(args.done, todos);

    const teamId = args.team_id === undefined ? before.teamId : args.team_id;
    const teamChanged = teamId !== before.teamId;
    let laneId = args.lane_id;
    if (laneId === undefined) laneId = teamChanged ? null : before.laneId;
    const placed = teamChanged || laneId !== before.laneId;

    const after = { ...before, todos, teamId, laneId, milestone };
    if (args.title !== undefined) after.title = args.title;
    if (args.color !== undefined) after.color = args.color;
    if (args.done !== undefined) after.done = args.done;
    if (args.due_date !== undefined) after.dueDate = args.due_date;
    if (args.duration_weeks !== undefined) after.duration = args.duration_weeks;
    // An existing longer Task that becomes a milestone is shortened
    if (args.milestone) after.duration = 1;
    // The same week keeps the stored value, which another time zone wrote
    if (args.start_date !== undefined && startKey(toStartDate(args.start_date)) !== startKey(before.startDate)) {
      after.startDate = toStartDate(args.start_date);
    }
    // Sending back the text that was read does not drop the formatting
    if (args.notes !== undefined && (args.notes ?? '').trim() !== readNotes(before.notes)) after.notes = toNotes(args.notes);

    const moved = placed || after.startDate !== before.startDate || after.duration !== before.duration;
    let team = null;
    // A Team that stays is only looked up if the place in it changes
    if (moved || args.lane_id !== undefined || args.team_id !== undefined) {
      team = await placeIn(query, row.project_id, teamId, laneId);
    }
    const swimlane = team?.view_mode === 'swimlane';
    let message;
    if (placed && swimlane && !laneId) {
      const behind = await afterStaging(query, { taskId, teamId });
      if (behind) {
        after.startDate = behind;
        message = STAGED;
      }
    }
    if (moved && swimlane && laneId) {
      await checkLaneFree(query, { taskId, laneId, startDate: after.startDate, duration: after.duration });
    }

    const changed = Object.keys(COLUMNS).filter((field) => field !== 'position'
      && (field === 'todos' ? after.todos !== before.todos : after[field] !== before[field]));
    const changes = Object.fromEntries(changed.map((field) => [field, after[field]]));
    if (teamChanged) changes.position = await nextPosition(query, row.project_id, teamId);
    if (!Object.keys(changes).length) return answer(query, taskId, 'Nothing was different, so nothing was changed.');

    const columns = Object.keys(values(changes));
    const updated = await query(`update public.tasks t set ${columns.map((column) => `${column} = r.${column}`).join(', ')}
      from json_populate_record(null::public.tasks, $1::json) r where t.id = $2 returning t.id`,
    [JSON.stringify(values(changes)), taskId]);
    if (!updated.length) noTask();
    await writeHistory(query, claims, row.project_id, taskEntry(before, after, { staged: swimlane && !laneId }));
    return answer(query, taskId, message);
  });
};
