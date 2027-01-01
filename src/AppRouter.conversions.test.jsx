// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import AppRouter from './AppRouter';
import { saveProjectToLS } from './data/localStorage';

const { sbProject, header, router } = vi.hoisted(() => ({ sbProject: {}, header: {}, router: {} }));

vi.mock('react-i18next', () => {
  const t = (k) => k;
  const i18n = { language: 'en', changeLanguage: () => {} };
  return { useTranslation: () => ({ t, i18n }), Trans: ({ i18nKey }) => i18nKey };
});
vi.mock('./data/supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('./data/myTasksCloud', () => ({ fetchCloudTasks: async () => ({ projects: [], items: [] }) }));
vi.mock('./data/historyDB', () => ({
  loadHistory: async () => [], saveHistory: async () => {}, deleteHistory: async () => {},
  loadFileHandle: async () => null, saveFileHandle: async () => {},
}));
vi.mock('./hooks/useAuth', () => {
  const auth = { user: { id: 'u1' }, loading: false, isAuthenticated: true, isSupabaseConfigured: true };
  return { useAuth: () => auth };
});
vi.mock('./hooks/useCloudAvailability', () => ({ useCloudAvailability: () => ({ isAvailable: true, isChecked: true }) }));
vi.mock('./hooks/useSupabaseProject', () => ({ useSupabaseProject: () => sbProject }));
vi.mock('./components/ProjectHeader', () => ({ default: (props) => { Object.assign(header, props); return null; } }));
vi.mock('./components/CalendarHeader', () => ({ default: () => null }));
vi.mock('./components/TaskGrid', () => ({ default: () => null }));
vi.mock('./components/TaskDetailsPanel', () => ({ default: () => null }));
vi.mock('./components/dialogs', () => Object.fromEntries(
  ['DeleteConfirmDialog', 'AddTeamModal', 'TeamDetailModal', 'TaskOverviewModal', 'InfoModal',
    'HistoryModal', 'ExportDialog', 'IncludeHistoryDialog', 'AuthModal', 'MailLinkDialog', 'ShareProjectModal', 'NewProjectDialog'].map(name => [name, () => null])));

const Probe = () => {
  Object.assign(router, { navigate: useNavigate(), path: useLocation().pathname });
  return null;
};

const uploads = [];
const convert = () => act(() => { header.onConvertToCloud(); });
const open = (path) => act(async () => router.navigate(path));
const uploaded = { project: { id: 'cloud1' }, idMap: new Map() };

const renderProjects = async () => {
  for (const id of ['a', 'b']) {
    localStorage.setItem(`planner_project_${id}`, JSON.stringify({ id, title: `Project ${id}`, teams: [], tasks: [] }));
  }
  render(<MemoryRouter initialEntries={['/project/a']}><Probe /><AppRouter /></MemoryRouter>);
  await act(async () => {});
};

describe('conversion and switching projects', () => {
  beforeEach(() => {
    uploads.length = 0;
    Object.assign(sbProject, {
      uploadProject: vi.fn(() => new Promise((resolve) => uploads.push(resolve))),
      listProjects: vi.fn(async () => []),
      loadHistory: vi.fn(async () => []),
      insertHistory: vi.fn(async () => {}),
      loadUserProjectSettings: vi.fn(async () => null),
      saveUserProjectSettings: vi.fn(async () => {}),
      loadUserSettings: vi.fn(async () => null),
    });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should_show_the_other_project_unlocked_on_a_direct_switch', async () => {
    await renderProjects();
    convert();

    await open('/project/b');

    expect(header.projectTitle).toBe('Project b');
    expect(header.canEdit).toBe(true);
    expect(screen.queryByText('cloud.converting')).toBeNull();
  });

  it.each([['/project/b'], ['/']])('should_stay_locked_and_upload_once_after_returning_from_%s', async (path) => {
    await renderProjects();
    convert();
    await open(path);

    await open('/project/a');
    expect(header.canEdit).toBe(false);
    expect(screen.getByText('cloud.converting')).toBeTruthy();
    convert();
    expect(sbProject.uploadProject).toHaveBeenCalledTimes(1);

    await act(async () => uploads[0](uploaded));
    expect(header.canEdit).toBe(true);
    expect(router.path).toBe('/project/a');
    expect(screen.getByRole('status').textContent).toContain('cloud.convertDone');
    expect(screen.getByRole('status').textContent).toContain('Project a');
  });

  it('should_convert_another_project_while_one_runs', async () => {
    await renderProjects();
    convert();
    await open('/project/b');

    convert();

    expect(sbProject.uploadProject).toHaveBeenCalledTimes(2);
    expect(header.canEdit).toBe(false);
  });

  it('should_not_show_the_failure_of_one_project_in_another', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderProjects();
    convert();
    await act(async () => uploads[0](null));
    expect(screen.getByRole('alert').textContent).toBe('cloud.convertFailed');

    await open('/project/b');

    expect(screen.queryByRole('alert')).toBeNull();
  });

  const leavingIsWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  it('should_warn_before_leaving_the_page_until_every_upload_has_ended', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderProjects();
    expect(leavingIsWarned()).toBe(false);

    convert();
    await open('/project/b');
    convert();
    await open('/');
    expect(leavingIsWarned()).toBe(true);

    await act(async () => uploads[0](null));
    expect(leavingIsWarned()).toBe(true);
    await act(async () => uploads[1](uploaded));
    expect(leavingIsWarned()).toBe(false);
  });

  it('should_keep_the_instance_when_the_converted_project_is_opened', async () => {
    await renderProjects();
    convert();

    await act(async () => uploads[0](uploaded));

    expect(router.path).toBe('/project/cloud1');
    expect(header.projectTitle).toBe('Project a');
    expect(header.storageType).toBe('cloud');
  });
});

describe('My tasks while a project is converted', () => {
  const task = (id) => ({ id, title: `Task ${id}`, startDate: '2026-01-05T00:00:00.000Z', duration: 1, color: 'blue', todos: [], done: false });
  const select = (title) => fireEvent.click(screen.getByText(title));
  const projectOptions = () => [...screen.getByTestId('quick-add-project').options].map(o => o.textContent);

  beforeEach(() => {
    uploads.length = 0;
    Object.assign(sbProject, {
      uploadProject: vi.fn(() => new Promise((resolve) => uploads.push(resolve))),
      listProjects: vi.fn(async () => []),
      loadHistory: vi.fn(async () => []),
      insertHistory: vi.fn(async () => {}),
      loadUserProjectSettings: vi.fn(async () => null),
      saveUserProjectSettings: vi.fn(async () => {}),
      loadUserSettings: vi.fn(async () => null),
    });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    for (const id of ['a', 'b']) saveProjectToLS(id, `Project ${id}`, [task(id)], []);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  const renderAt = async (path) => {
    render(<MemoryRouter initialEntries={[path]}><Probe /><AppRouter /></MemoryRouter>);
    await act(async () => {});
  };

  it('should_keep_only_its_tasks_read_only_until_the_upload_ends', async () => {
    await renderAt('/project/a');
    convert();
    await open('/tasks');

    select('Task a');
    expect(screen.getByText('myTasks.converting', { selector: 'aside p' })).toBeTruthy();
    expect(screen.queryByText('myTasks.readOnly')).toBeNull();
    expect(screen.getByTestId('my-task-due-input').disabled).toBe(true);
    expect(projectOptions()).toEqual(['myTasks.personal', 'Project b']);
    select('Task b');
    expect(screen.getByTestId('my-task-due-input').disabled).toBe(false);

    select('Task a');
    await act(async () => uploads[0](uploaded));
    expect(screen.queryByText('myTasks.converting')).toBeNull();
    expect(screen.getByTestId('my-task-due-input').disabled).toBe(false);
    expect(projectOptions()).toEqual(['myTasks.personal', 'Project a', 'Project b']);
  });

  it('should_upload_a_change_made_in_my_tasks_right_before', async () => {
    await renderAt('/tasks');
    select('Task a');
    fireEvent.click(screen.getByTestId('quick-date-today'));

    await open('/project/a');
    convert();

    expect(sbProject.uploadProject.mock.calls[0][2][0].dueDate).toBeTruthy();
  });
});
