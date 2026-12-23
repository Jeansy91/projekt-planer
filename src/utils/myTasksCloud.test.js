import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchCloudTasks, updateCloudTask } from './myTasksCloud';

const db = vi.hoisted(() => ({ tables: {}, updates: [], matched: [{ id: 't' }] }));

vi.mock('./supabase', () => ({
  supabase: {
    from: (table) => ({
      select: () => ({
        order: () => ({ range: async () => ({ data: db.tables[table] ?? [], error: null }) }),
        eq: async () => ({ data: db.tables[table] ?? [], error: null }),
      }),
      update: (columns) => ({
        eq: () => ({
          select: async () => {
            db.updates.push({ table, columns });
            return { data: db.matched, error: null };
          },
        }),
      }),
    }),
  },
}));

beforeEach(() => {
  db.updates = [];
  db.matched = [{ id: 't' }];
});

describe('fetchCloudTasks', () => {
  it('marks projects with the viewer role as read-only', async () => {
    db.tables = {
      projects: [{ id: 'own', title: 'Own', owner_id: 'me' }, { id: 'view', title: 'View', owner_id: 'x' }, { id: 'edit', title: 'Edit', owner_id: 'x' }],
      project_members: [{ project_id: 'view', role: 'viewer' }, { project_id: 'edit', role: 'editor' }],
      tasks: [{ id: 't', project_id: 'view', title: 'T' }],
      personal_tasks: [{ id: 'p', title: 'P', due_date: '2026-01-01' }],
    };
    const { projects, items } = await fetchCloudTasks('me');
    expect(projects.map(p => p.canEdit)).toEqual([true, false, true]);
    expect(items).toMatchObject([
      { source: 'cloud', projectName: 'View', canEdit: false },
      { source: 'personal-cloud', projectId: null, dueDate: '2026-01-01', canEdit: true },
    ]);
  });
});

describe('updateCloudTask', () => {
  it('writes only the changed columns', async () => {
    await updateCloudTask('t', { dueDate: null });
    expect(db.updates).toEqual([{ table: 'tasks', columns: { due_date: null } }]);
  });

  it('fails when no row was changed', async () => {
    db.matched = [];
    await expect(updateCloudTask('t', { done: true })).rejects.toThrow('No row was changed');
  });
});
