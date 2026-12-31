// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import App from './App';

const store = vi.hoisted(() => ({}));
const header = vi.hoisted(() => ({}));

vi.mock('./hooks/useProjectStore', () => ({ useProjectStore: () => store }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key, i18n: { language: 'de' } }) }));
vi.mock('./components/ProjectHeader', () => ({ default: (props) => { Object.assign(header, props); return null; } }));
vi.mock('./components/CalendarHeader', () => ({ default: () => null }));
vi.mock('./components/TaskGrid', () => ({ default: () => null }));
vi.mock('./components/TaskDetailsPanel', () => ({ default: () => null }));
vi.mock('./components/dialogs', () => Object.fromEntries(
  ['DeleteConfirmDialog', 'AddTeamModal', 'TeamDetailModal', 'TaskOverviewModal', 'InfoModal',
    'HistoryModal', 'ExportDialog', 'IncludeHistoryDialog', 'AuthModal', 'ShareProjectModal'].map(name => [name, () => null])));

const renderApp = (uploadProject) => {
  Object.assign(store, {
    tasks: [], teams: [], history: [], setTasks: vi.fn(), setTeams: vi.fn(), setProjectId: vi.fn(),
    setSaveStatus: vi.fn(), suppressDetection: vi.fn(), flushPending: vi.fn(),
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  render(
    <MemoryRouter>
      <App auth={{ user: { id: 'u' } }} sbProject={{ uploadProject, loadUserSettings: async () => null }} isCloudAvailable />
    </MemoryRouter>,
  );
};

// The app under its route, so that leaving unmounts it as in AppRouter.
const router = {};
const Probe = () => {
  Object.assign(router, { navigate: useNavigate(), path: useLocation().pathname });
  return null;
};
const renderAt = (uploadProject, onConvertedAway) => {
  Object.assign(store, {
    projectId: 'local1', projectTitle: 'Plan', tasks: [], teams: [], history: [], setTasks: vi.fn(), setTeams: vi.fn(), setProjectId: vi.fn(),
    setSaveStatus: vi.fn(), suppressDetection: vi.fn(), flushPending: vi.fn(), openProject: vi.fn(() => true),
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const app = <App auth={{ user: { id: 'u' } }} sbProject={{ uploadProject, loadUserSettings: async () => null }} isCloudAvailable onConvertedAway={onConvertedAway} />;
  render(
    <MemoryRouter initialEntries={['/project/local1']}>
      <Probe />
      <Routes>
        <Route path="/" element={null} />
        <Route path="/project/:projectId" element={app} />
      </Routes>
    </MemoryRouter>,
  );
};

const convert = () => act(() => header.onConvertToCloud());

describe('App convert to cloud', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['throws', async () => { throw new Error('boom'); }],
    ['returns_null', async () => null],
  ])('should_report_the_failure_and_keep_the_project_when_the_upload_%s', async (_, uploadProject) => {
    renderApp(uploadProject);

    await convert();

    expect(screen.getByRole('alert').textContent).toBe('cloud.convertFailed');
    expect(store.setProjectId).not.toHaveBeenCalled();
  });

  it('should_upload_the_history_including_the_still_debounced_entry', async () => {
    const uploadProject = vi.fn(async () => null);
    renderApp(uploadProject);
    store.flushPending.mockReturnValue([{ id: 'pending' }]);

    await convert();

    expect(uploadProject.mock.calls[0][4]).toEqual([{ id: 'pending' }]);
  });

  it('should_lock_editing_while_the_upload_runs', async () => {
    let finish;
    renderApp(() => new Promise((resolve) => { finish = resolve; }));

    act(() => { header.onConvertToCloud(); });
    expect(header.canEdit).toBe(false);
    expect(screen.getByRole('status').textContent).toBe('cloud.converting');

    await act(async () => finish(null));
    expect(header.canEdit).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('should_upload_once_when_triggered_twice', async () => {
    let finish;
    const uploadProject = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    renderApp(uploadProject);

    act(() => { header.onConvertToCloud(); });
    act(() => { header.onConvertToCloud(); });
    await act(async () => finish(null));

    expect(uploadProject).toHaveBeenCalledTimes(1);
  });

  const uploaded = { project: { id: 'cloud1' }, idMap: new Map() };
  const startConverting = () => {
    const upload = { onConvertedAway: vi.fn() };
    renderAt(() => new Promise((resolve, reject) => Object.assign(upload, { resolve, reject })), upload.onConvertedAway);
    act(() => { header.onConvertToCloud(); });
    return upload;
  };

  it('should_open_the_cloud_project_after_the_upload', async () => {
    const upload = startConverting();

    await act(async () => upload.resolve(uploaded));

    expect(store.setProjectId).toHaveBeenCalledWith('cloud1');
    expect(router.path).toBe('/project/cloud1');
    expect(upload.onConvertedAway).not.toHaveBeenCalled();
  });

  it.each(['/', '/project/other'])('should_stay_on_%s_when_it_was_opened_during_the_upload', async (path) => {
    const upload = startConverting();
    act(() => router.navigate(path));

    await act(async () => upload.resolve(uploaded));

    expect(router.path).toBe(path);
    expect(store.setProjectId).not.toHaveBeenCalled();
    expect(store.setTasks).not.toHaveBeenCalled();
    expect(upload.onConvertedAway).toHaveBeenCalledWith(true, 'Plan');
  });

  it('should_only_report_when_the_upload_fails_after_leaving', async () => {
    const upload = startConverting();
    act(() => router.navigate('/'));

    await act(async () => upload.reject(new Error('boom')));

    expect(router.path).toBe('/');
    expect(store.setProjectId).not.toHaveBeenCalled();
    expect(upload.onConvertedAway).toHaveBeenCalledWith(false, 'Plan');
  });

  it('should_upload_the_project_with_its_view_and_history', async () => {
    const uploadProject = vi.fn(async () => null);
    renderAt(uploadProject);
    const teams = [{ id: 't1' }];
    const tasks = [{ id: 'a' }];
    Object.assign(store, { teams, tasks, history: [{ id: 'old' }], density: 1 });
    act(() => router.navigate('/project/local1', { replace: true }));
    store.flushPending.mockReturnValue([{ id: 'pending' }]);

    await convert();

    expect(uploadProject).toHaveBeenCalledWith(
      'Plan', teams, tasks,
      { viewStartDate: expect.any(String), weeksShown: expect.any(Number), density: 1, unassignedGroupCollapsed: false },
      [{ id: 'pending' }, { id: 'old' }],
    );
  });

  it('should_replace_the_ids_of_teams_lanes_and_tasks_with_the_uploaded_ones', async () => {
    const idMap = new Map([['t1', 'T1'], ['l1', 'L1'], ['a', 'A']]);
    renderAt(async () => ({ project: { id: 'cloud1' }, idMap }));
    store.setTasks.mockClear();

    await convert();

    const teams = store.setTeams.mock.calls[0][0]([
      { id: 't1', name: 'x', lanes: [{ id: 'l1', name: '1' }, { id: 'kept', name: '2' }] },
      { id: 'other' },
    ]);
    expect(teams).toEqual([
      { id: 'T1', name: 'x', lanes: [{ id: 'L1', name: '1' }, { id: 'kept', name: '2' }] },
      { id: 'other', lanes: [] },
    ]);
    const tasks = store.setTasks.mock.calls[0][0]([
      { id: 'a', title: 'A', teamId: 't1', laneId: 'l1' },
      { id: 'kept', teamId: null, laneId: null, dependsOn: ['a', 'gone'] },
    ]);
    expect(tasks).toEqual([
      { id: 'A', title: 'A', teamId: 'T1', laneId: 'L1' },
      { id: 'kept', teamId: null, laneId: null, dependsOn: ['A', 'gone'] },
    ]);
    // The new ids are no edit of the user
    expect(store.suppressDetection.mock.invocationCallOrder[0]).toBeLessThan(store.setTeams.mock.invocationCallOrder[0]);
    expect(header.storageType).toBe('cloud');
  });

  it('should_change_nothing_and_allow_a_retry_after_a_failed_upload', async () => {
    const uploadProject = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockReturnValueOnce(new Promise(() => {}));
    renderAt(uploadProject);
    store.setTasks.mockClear();

    await convert();

    for (const setter of [store.suppressDetection, store.setTeams, store.setTasks, store.setProjectId]) {
      expect(setter).not.toHaveBeenCalled();
    }
    expect(header.storageType).not.toBe('cloud');
    expect(header.canEdit).toBe(true);
    expect(router.path).toBe('/project/local1');

    act(() => { header.onConvertToCloud(); });

    expect(uploadProject).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(header.canEdit).toBe(false);
  });
});
