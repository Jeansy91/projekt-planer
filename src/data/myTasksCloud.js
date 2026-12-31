import { supabase } from './supabase';
import { fromDbTask } from './supabaseMappers';
import { toItem } from '../utils/myTasksItems';

const PAGE_SIZE = 1000;
const COLUMNS = { todos: 'todos', dueDate: 'due_date', done: 'done' };

const toColumns = (changes) =>
  Object.fromEntries(Object.entries(changes).map(([field, value]) => [COLUMNS[field], value]));

// The API returns at most PAGE_SIZE rows per request
const selectAll = async (table, columns) => {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase.from(table).select(columns).order('id').range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
};

const selectMemberships = async (userId) => {
  const { data, error } = await supabase.from('project_members').select('project_id, role').eq('user_id', userId);
  if (error) throw new Error(`project_members: ${error.message}`);
  return data;
};

// A write blocked by RLS is not an error, it just matches no row
const expectRow = async (query) => {
  const { data, error } = await query.select('id');
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error('No row was changed');
};

/** Every project and task the user can access, plus their personal tasks. */
export const fetchCloudTasks = async (userId) => {
  const [dbProjects, memberships, dbTasks, dbPersonal] = await Promise.all([
    selectAll('projects', 'id, title, owner_id'),
    selectMemberships(userId),
    selectAll('tasks', 'id, project_id, title, start_date, duration, team_id, position, todos, due_date, done, milestone'),
    selectAll('personal_tasks', 'id, title, due_date, done, todos'),
  ]);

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
  expectRow(supabase.from('tasks').update(toColumns(changes)).eq('id', id));

export const updateCloudPersonalTask = (id, changes) =>
  expectRow(supabase.from('personal_tasks').update(toColumns(changes)).eq('id', id));

export const insertCloudPersonalTask = (task) =>
  expectRow(supabase.from('personal_tasks').insert({ id: task.id, title: task.title, due_date: task.dueDate, done: task.done, todos: task.todos }));

export const deleteCloudPersonalTask = (id) =>
  expectRow(supabase.from('personal_tasks').delete().eq('id', id));
