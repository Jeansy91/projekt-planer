// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n';
import RemindersProvider from './RemindersProvider';
import NotificationBell from './NotificationBell';
import { loadMyTasks } from '../data/loadMyTasks';
import { toItem } from '../utils/myTasksItems';
import { toDateKey } from '../utils/dateUtils';

vi.mock('../data/loadMyTasks', () => ({ loadMyTasks: vi.fn() }));
vi.mock('../data/supabase', () => ({ supabase: null, isSupabaseConfigured: false }));

const userA = { id: 'a' };
const signedIn = (user) => ({ user, isAuthenticated: true, loading: false });
const signedOut = { user: null, isAuthenticated: false, loading: false };

const task = (title, source = 'personal-local', dueDate = toDateKey(new Date())) =>
  toItem({ id: title, title, dueDate }, { source });
const loaded = (items, extra = {}) => ({ items, failed: false, cloudFailed: false, ...extra });

const tree = (auth, isCloudAvailable = true) => (
  <MemoryRouter>
    <RemindersProvider auth={auth} isCloudAvailable={isCloudAvailable} isCloudAvailabilityChecked>
      <NotificationBell />
    </RemindersProvider>
  </MemoryRouter>
);

const open = async () => { await act(async () => { fireEvent.click(screen.getByTestId('notification-bell')); }); };
const entries = () => screen.queryAllByTestId('notification-entry').map(e => e.textContent);

beforeEach(async () => {
  localStorage.clear();
  loadMyTasks.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('NotificationBell', () => {
  it('renders nothing without the provider', () => {
    const { container } = render(<NotificationBell />);
    expect(container.innerHTML).toBe('');
  });

  it('counts all entries, shows 20 of them and closes on Escape', async () => {
    loadMyTasks.mockResolvedValue(loaded(Array.from({ length: 101 }, (_, i) => task(`T${i}`))));
    await act(async () => { render(tree(signedOut)); });

    expect(screen.getByTestId('notification-badge').textContent).toBe('99+');
    expect(screen.getByTestId('notification-bell').getAttribute('aria-label')).toBe('Notifications, 101 upcoming dates');
    await open();
    expect(entries()).toHaveLength(20);
    // The group names all its entries, not only the shown ones
    expect(screen.getByTestId('notification-group-count').textContent).toBe('101');
    expect(screen.getByTestId('notification-show-all').getAttribute('href')).toBe('/tasks');

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('notification-panel')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('notification-bell'));
  });

  it('reloads when opened, and keeps the last cloud tasks of the user when the cloud fails', async () => {
    loadMyTasks.mockResolvedValue(loaded([task('Cloud', 'cloud')]));
    await act(async () => { render(tree(signedIn(userA))); });
    loadMyTasks.mockResolvedValue(loaded([task('Local')], { failed: true, cloudFailed: true }));

    await open();

    expect(entries().join()).toContain('Cloud');
    expect(entries().join()).toContain('Local');
    expect(screen.getByRole('status').textContent).toBe('Not all dates could be loaded.');
  });

  it('never shows tasks of a previous user, also from a late load', async () => {
    let finishA;
    loadMyTasks.mockImplementation((userId) => {
      if (userId === 'a') return new Promise((resolve) => { finishA = resolve; });
      return Promise.resolve(loaded([], { failed: true, cloudFailed: true }));
    });
    let view;
    await act(async () => { view = render(tree(signedIn(userA))); });
    await act(async () => { view.rerender(tree(signedIn({ id: 'b' }))); });
    await act(async () => { finishA(loaded([task('Secret of A', 'cloud')])); });
    await open();

    expect(entries()).toEqual([]);
  });

  it('does not load cloud tasks while a 2FA code is awaited', async () => {
    loadMyTasks.mockResolvedValue(loaded([]));
    await act(async () => { render(tree({ user: userA, isAuthenticated: false, mfaRequired: true, loading: false })); });

    expect(loadMyTasks).toHaveBeenCalledWith(null);
    expect(loadMyTasks).not.toHaveBeenCalledWith('a');
  });

  it('regroups after midnight', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59) });
    loadMyTasks.mockResolvedValue(loaded([task('New year', 'personal-local', '2027-01-01')]));
    await act(async () => { render(tree(signedOut)); });
    await open();
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Tomorrow');

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60 * 1000); });

    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Today');
  });

  it('is hidden and loads nothing when switched off', async () => {
    localStorage.setItem('planner_show_bell', 'false');
    await act(async () => { render(tree(signedOut)); });
    await act(async () => { fireEvent.focus(window); });

    expect(screen.queryByTestId('notification-bell')).toBeNull();
    expect(loadMyTasks).not.toHaveBeenCalled();
  });
});
