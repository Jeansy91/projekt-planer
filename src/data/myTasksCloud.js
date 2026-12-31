import * as api from './api';
import { fromDbTask } from './supabaseMappers';
import { toItem } from '../utils/myTasksItems';

const COLUMNS = { todos: 'todos', dueDate: 'due_date', done: 'done' };

const toColumns = (changes) =>
  Object.fromEntries(Object.entries(changes).map(([field, value]) => [COLUMNS[field], value]));

const read = async (name, request) => {
  const { data, error } = await request;
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
};

// A write blocked by RLS is not an error, it just matches no row
const expectRow = async (request) => {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error('No row was changed');
};

/** Every project and task the user can access, plus their personal tasks. */
export const fetchCloudTasks = async (userId) => {
  const [dbProjects, memberships, dbTasks, dbPersonal] = await Promise.all([
    read('projects', api.getProjects()),
    read('project_members', api.getMemberships()),
    read('tasks', api.getAllTasks()),
    read('personal_tasks', api.getPersonalTasks()),
  ]);
  // The same order on every load
  dbProjects.sort((a, b) => a.id.localeCompare(b.id));

  const roles = new Map(memberships.map(m => [m.project_id, m.role]));
  const projects = dbProjects.map(p => ({
    id: p.id,
    name: p.title,
    source: 'cloud',
    canEdit: p.owner_id === userId || ['editor', 'admin'].includes(roles.get(p.id)),
  }));
  const byId = new Map(projects.map(p => [p.id, p]));

  const items = dbTasks
    .filter(row => byId.has(row.project_id))
    .map(row => {
      const project = byId.get(row.project_id);
      return toItem(fromDbTask(row), { source: 'cloud', projectId: project.id, projectName: project.name, canEdit: project.canEdit });
    });
  const personal = dbPersonal.map(row => toItem(fromDbTask(row), { source: 'personal-cloud' }));

  return { projects, items: [...items, ...personal] };
};

export const updateCloudTask = (id, changes) =>
  expectRow(api.updateTask(id, toColumns(changes)));

export const updateCloudPersonalTask = (id, changes) =>
  expectRow(api.updatePersonalTask(id, toColumns(changes)));

export const insertCloudPersonalTask = (task) =>
  expectRow(api.createPersonalTask({ id: task.id, title: task.title, due_date: task.dueDate, done: task.done, todos: task.todos }));

export const deleteCloudPersonalTask = (id) =>
  expectRow(api.deletePersonalTask(id));
