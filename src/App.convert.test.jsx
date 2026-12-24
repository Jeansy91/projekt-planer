// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
    'HistoryModal', 'IncludeHistoryDialog', 'AuthModal', 'ShareProjectModal'].map(name => [name, () => null])));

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
});
