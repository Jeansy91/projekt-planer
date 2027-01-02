import { randomUUID } from 'node:crypto';
import { toTodos } from './format.js';
import { refuse } from './tool.js';

const MAX_TODOS = 500;

/** The list after `update_todos` and `add_todos`; the same list if neither was given. */
export const changeTodos = (todos, { add_todos: added = [], update_todos: updates = [] }) => {
  if (!added.length && !updates.length) return todos;
  const next = [...todos];
  for (const { id, title, status, due_date: dueDate } of updates) {
    const index = next.findIndex((todo) => todo.id === id);
    if (index < 0) refuse(`There is no todo with the id "${id}" on this task.`);
    next[index] = {
      ...next[index],
      ...(title !== undefined && { title }),
      ...(status !== undefined && { status }),
      ...(dueDate !== undefined && { dueDate }),
    };
  }
  next.push(...toTodos(added, randomUUID));
  if (next.length > MAX_TODOS) refuse(`A task can have at most ${MAX_TODOS} todos.`);
  return next;
};

/** A Task with Todos is done exactly when all of them are done. */
export const checkDone = (done, todos) => {
  if (done !== undefined && todos.length) {
    refuse('This task has todos: it is done exactly when all of them are done. Set the status of the todos with update_todos instead of "done".');
  }
};
