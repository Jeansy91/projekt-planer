import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { toTodos } from './format.js';
import { CREATE, date, id, newTodos, noTask, refuse, title, todoChanges, UPDATE } from './tool.js';
import { changeTodos, checkDone } from './todos.js';
import { personalView } from './view.js';

const COLUMNS = 'id, title, due_date::text as due_date, done, todos';

export const personalTools = ({ write }) => {
  write('create_personal_task', {
    annotations: CREATE,
    description: 'Creates a personal task of the user: it belongs to no project, has no bar and only the user sees it.',
    input: { title, due_date: date.nullable().optional(), todos: newTodos.optional() },
  }, async ({ query, args }) => {
    const todos = toTodos(args.todos ?? [], randomUUID);
    const [row] = await query(`insert into public.personal_tasks (id, title, due_date, todos)
      values ($1, $2, $3, $4::jsonb) returning ${COLUMNS}`,
    [randomUUID(), args.title, args.due_date ?? null, JSON.stringify(todos)]);
    return { task: personalView(row) };
  });

  write('update_personal_task', {
    annotations: UPDATE,
    description: 'Changes a personal task; only the given fields change, and null clears due_date. '
      + 'A task with todos is done exactly when all todos are done, so "done" is refused for it.',
    input: {
      task_id: id,
      title: title.optional(),
      due_date: date.nullable().optional(),
      done: z.boolean().optional(),
      add_todos: newTodos.optional(),
      update_todos: todoChanges.optional(),
    },
  }, async ({ query, args }) => {
    const { task_id: taskId, ...given } = args;
    if (!Object.values(given).some((value) => value !== undefined)) refuse('Nothing to change.');
    const [row] = await query(`select ${COLUMNS} from public.personal_tasks where id = $1 for update`, [taskId]);
    if (!row) noTask();

    const todos = changeTodos(row.todos, args);
    checkDone(args.done, todos);
    const changes = {
      ...(args.title !== undefined && args.title !== row.title && { title: args.title }),
      ...(args.due_date !== undefined && args.due_date !== row.due_date && { due_date: args.due_date }),
      ...(args.done !== undefined && args.done !== row.done && { done: args.done }),
      ...(todos !== row.todos && { todos }),
    };
    // The column names are those of the object above
    const columns = Object.keys(changes);
    if (!columns.length) return { task: personalView(row), message: 'Nothing was different, so nothing was changed.' };
    const [updated] = await query(`update public.personal_tasks t
      set ${columns.map((column) => `${column} = r.${column}`).join(', ')}
      from json_populate_record(null::public.personal_tasks, $1::json) r where t.id = $2
      returning t.id, t.title, t.due_date::text as due_date, t.done, t.todos`, [JSON.stringify(changes), taskId]);
    if (!updated) noTask();
    return { task: personalView(updated) };
  });
};
