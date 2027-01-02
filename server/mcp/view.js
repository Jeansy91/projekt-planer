// A Task and a Personal task as the tools return them.
import { endKey, isDone, startKey, todoProgress } from './format.js';

export const taskView = (row) => {
  const start = startKey(row.start_date);
  const end = endKey(start, row.duration);
  return {
    id: row.id,
    project_id: row.project_id,
    project_title: row.project_title,
    title: row.title,
    team: row.team_id ? { id: row.team_id, name: row.team_name } : null,
    lane: row.lane_id ? { id: row.lane_id, name: row.lane_name } : null,
    start_date: start,
    end_date: end,
    duration_weeks: row.duration,
    due_date: row.due_date,
    effective_due_date: row.due_date ?? end,
    done: isDone(row),
    milestone: row.milestone,
    todo_progress: todoProgress(row.todos),
  };
};

export const todoView = (todo) => ({
  id: todo.id, title: todo.title, status: todo.status, due_date: todo.dueDate ?? null,
});

export const personalView = (row) => ({
  id: row.id,
  title: row.title,
  due_date: row.due_date,
  done: isDone(row),
  todos: row.todos.map(todoView),
});
