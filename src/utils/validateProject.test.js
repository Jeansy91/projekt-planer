import { describe, it, expect } from 'vitest';
import { validateProject } from './validateProject';

describe('validateProject', () => {
  it('should_strip_orphaned_teamId_when_team_missing', () => {
    const raw = { teams: [], tasks: [{ id: 't1', teamId: 'missing-team', laneId: 'l1' }] };
    const project = validateProject(raw);
    expect(project.tasks[0]).toMatchObject({ id: 't1', teamId: null, laneId: null });
  });

  it('should_strip_orphaned_laneId_when_lane_missing', () => {
    const raw = {
      teams: [{ id: 'team-1', lanes: [] }],
      tasks: [{ id: 't1', teamId: 'team-1', laneId: 'missing-lane' }],
    };
    const project = validateProject(raw);
    expect(project.tasks[0]).toMatchObject({ id: 't1', teamId: 'team-1', laneId: null });
  });

  it('should_keep_valid_team_and_lane_references', () => {
    const raw = {
      teams: [{ id: 'team-1', lanes: [{ id: 'lane-1' }] }],
      tasks: [{ id: 't1', teamId: 'team-1', laneId: 'lane-1' }],
    };
    const project = validateProject(raw);
    expect(project.tasks[0]).toMatchObject({ teamId: 'team-1', laneId: 'lane-1' });
  });

  it('should_exclude_per_user_view_fields_from_output', () => {
    // Per ADR-0002: viewStartDate, weeksShown, density are not part of a Project.
    const raw = {
      id: 'p1',
      title: 'X',
      teams: [],
      tasks: [],
      viewStartDate: '2026-01-01T00:00:00.000Z',
      weeksShown: 24,
      density: 2,
    };
    const project = validateProject(raw);
    expect(project).not.toHaveProperty('viewStartDate');
    expect(project).not.toHaveProperty('weeksShown');
    expect(project).not.toHaveProperty('density');
  });

  it('should_generate_id_when_missing', () => {
    const project = validateProject({ teams: [], tasks: [] });
    expect(project.id).toMatch(/[0-9a-f-]{36}/);
  });

  it('should_use_fallback_title_when_no_title_in_data', () => {
    const project = validateProject({ teams: [], tasks: [] }, { fallbackTitle: 'Untitled' });
    expect(project.title).toBe('Untitled');
  });

  it('should_prefer_title_over_projectTitle_legacy_field', () => {
    const project = validateProject({ title: 'A', projectTitle: 'B', teams: [], tasks: [] });
    expect(project.title).toBe('A');
  });

  it('should_fall_back_to_projectTitle_when_title_absent', () => {
    const project = validateProject({ projectTitle: 'Legacy', teams: [], tasks: [] });
    expect(project.title).toBe('Legacy');
  });

  it('should_default_history_to_empty_array', () => {
    const project = validateProject({ teams: [], tasks: [] });
    expect(project.history).toEqual([]);
  });

  it('should_default_unassignedGroupCollapsed_to_false', () => {
    const project = validateProject({ teams: [], tasks: [] });
    expect(project.unassignedGroupCollapsed).toBe(false);
  });
});

describe('validateProject todos', () => {
  const load = (task) => validateProject({ tasks: [{ id: 'a', ...task }] }).tasks[0];

  it('fills missing fields of older tasks', () => {
    expect(load({})).toMatchObject({ todos: [], dueDate: null, done: false });
  });

  it('drops malformed todos and repairs status and dates', () => {
    const task = load({
      todos: [null, 'x', { title: 'no id' }, { id: '1' }, { id: '2', title: 'ok', status: 'weird', dueDate: '2026-02-30', extra: 1 }],
      dueDate: 'tomorrow',
      done: 'yes',
    });
    expect(task.todos).toEqual([{ id: '2', title: 'ok', status: 'open', dueDate: null }]);
    expect(task).toMatchObject({ dueDate: null, done: false });
  });

  it('treats a non-array todos value as empty', () => {
    expect(load({ todos: {} }).todos).toEqual([]);
  });
});

describe('validateProject milestones and dependencies', () => {
  const validate = (tasks) => validateProject({ tasks }).tasks;

  it('should_default_both_fields', () => {
    expect(validate([{ id: 'a' }])[0]).toMatchObject({ milestone: false, dependsOn: [] });
  });

  it('should_accept_only_the_boolean_true_and_give_a_milestone_one_week', () => {
    const [milestone, task] = validate([{ id: 'a', milestone: true, duration: 4 }, { id: 'b', milestone: 'yes', duration: 4 }]);

    expect(milestone).toMatchObject({ milestone: true, duration: 1 });
    expect(task).toMatchObject({ milestone: false, duration: 4 });
  });

  it('should_keep_only_unique_ids_of_other_existing_tasks', () => {
    const [, task] = validate([{ id: 'a' }, { id: 'b', dependsOn: ['a', 'a', 'b', 'gone', 7, null] }]);

    expect(task.dependsOn).toEqual(['a']);
    expect(validate([{ id: 'a', dependsOn: 'b' }])[0].dependsOn).toEqual([]);
  });
});
