// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App';

const week = (n) => new Date(Date.UTC(2026, 0, 5 + n * 7)).toISOString();
const store = vi.hoisted(() => ({}));

vi.mock('./hooks/useProjectStore', () => ({ useProjectStore: () => store }));
vi.mock('./hooks/useProjectView', () => ({
  useProjectViewState: () => ({ viewStartDate: new Date(Date.UTC(2026, 0, 12)).toISOString(), weeksShown: 12 }),
  useProjectViewSave: () => {},
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key, i18n: { language: 'de' } }) }));
vi.mock('./components/ProjectHeader', () => ({ default: () => null }));
vi.mock('./components/CalendarHeader', () => ({ default: () => null }));
vi.mock('./components/TaskGrid', () => ({ default: () => null }));
vi.mock('./components/TaskDetailsPanel', () => ({ default: () => null }));
vi.mock('./components/dialogs', () => Object.fromEntries(
  ['DeleteConfirmDialog', 'AddTeamModal', 'TeamDetailModal', 'TaskOverviewModal', 'InfoModal',
    'HistoryModal', 'ExportDialog', 'IncludeHistoryDialog', 'AuthModal', 'ShareProjectModal'].map(name => [name, () => null])));

const task = (id, overrides = {}) => ({ id, teamId: 'S1', laneId: null, startDate: week(1), duration: 1, ...overrides });

// The rebase effect is the only setTasks call on mount; returns its state updater.
const renderRebase = () => {
  Object.assign(store, {
    tasks: [], teams: [{ id: 'S1', viewMode: 'swimlane' }, { id: 'S2', viewMode: 'swimlane' }, { id: 'G', viewMode: 'gantt' }],
    history: [], setTasks: vi.fn(), setSaveStatus: vi.fn(), suppressDetection: vi.fn(),
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  render(
    <MemoryRouter>
      <App auth={{}} sbProject={{}} />
    </MemoryRouter>,
  );
  expect(store.setTasks).toHaveBeenCalledTimes(1);
  return store.setTasks.mock.calls[0][0];
};

describe('App staging rebase on view start change', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('should_compact_every_swimlane_staging_row_from_the_view_start', () => {
    const tasks = [
      task('b', { startDate: week(6) }),
      task('a', { startDate: week(3), duration: 2 }),
      task('lane', { laneId: 'L', startDate: week(9) }),
      task('s2', { teamId: 'S2', startDate: week(4) }),
      task('gantt', { teamId: 'G', startDate: week(5) }),
    ];

    const next = renderRebase()(tasks);

    expect(next).toEqual([
      { ...tasks[0], startDate: week(3) },
      { ...tasks[1], startDate: week(1) },
      tasks[2],
      { ...tasks[3], startDate: week(1) },
      tasks[4],
    ]);
    expect(next[2]).toBe(tasks[2]);
  });

  it('should_return_the_previous_array_when_no_start_date_changes', () => {
    const tasks = [task('a'), task('b', { startDate: week(2) })];

    expect(renderRebase()(tasks)).toBe(tasks);
  });
});
