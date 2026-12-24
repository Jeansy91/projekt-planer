// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import AppRouter from './AppRouter';

const { sbProject, auth, router } = vi.hoisted(() => ({ sbProject: { listProjects: vi.fn(), deleteProject: vi.fn() }, auth: {}, router: {} }));

vi.mock('react-i18next', () => {
  const t = (k) => k;
  const i18n = { language: 'en', changeLanguage: () => {} };
  return { useTranslation: () => ({ t, i18n }), Trans: ({ i18nKey }) => i18nKey };
});
vi.mock('./data/supabase', () => ({ supabase: null, isSupabaseConfigured: true }));
vi.mock('./hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('./hooks/useCloudAvailability', () => ({ useCloudAvailability: () => ({ isAvailable: true, isChecked: true }) }));
vi.mock('./hooks/useSupabaseProject', () => ({ useSupabaseProject: () => sbProject }));
vi.mock('./App', () => ({ default: () => null }));

const Probe = () => {
  router.navigate = useNavigate();
  return null;
};

const listed = (id, title) => ({ id, title, role: 'owner', updated_at: '2026-01-05T00:00:00.000Z' });
const signIn = (id) => Object.assign(auth, { user: id ? { id } : null, isAuthenticated: !!id });
const open = (path) => act(async () => router.navigate(path));

const renderDashboard = async () => {
  render(<MemoryRouter><Probe /><AppRouter /></MemoryRouter>);
  await act(async () => {});
};

describe('cloud project list that cannot be loaded', () => {
  beforeEach(() => {
    Object.assign(auth, { loading: false, isSupabaseConfigured: true });
    signIn('u1');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sbProject.listProjects.mockReset().mockResolvedValue([listed('p1', 'Old project')]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should_report_the_failed_first_load_instead_of_an_empty_list', async () => {
    sbProject.listProjects.mockRejectedValue(new Error('boom'));
    await renderDashboard();

    expect(screen.getByRole('alert').textContent).toContain('dashboard.cloudLoadError');
    expect(screen.queryByText('dashboard.noCloudProjects')).toBeNull();

    sbProject.listProjects.mockResolvedValue([listed('p1', 'Old project')]);
    await act(async () => fireEvent.click(screen.getByText('projectLoad.retry')));
    expect(screen.getByText('Old project')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should_keep_the_last_loaded_list_when_reloading_fails', async () => {
    await renderDashboard();
    await open('/project/x');
    sbProject.listProjects.mockRejectedValue(new Error('boom'));

    await open('/');

    expect(screen.getByText('Old project')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('dashboard.cloudLoadError');
  });

  it('should_not_keep_the_list_of_another_user', async () => {
    await renderDashboard();
    await open('/project/x');
    signIn('u2');
    sbProject.listProjects.mockRejectedValue(new Error('boom'));

    await open('/');

    expect(screen.queryByText('Old project')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('dashboard.cloudLoadError');
  });

  it('should_ignore_a_list_that_arrives_after_a_newer_one', async () => {
    const finish = [];
    sbProject.listProjects.mockImplementation(() => new Promise((resolve) => finish.push(resolve)));
    await renderDashboard();
    const outdated = finish.splice(0);
    await open('/project/x');
    signIn('u2');
    await open('/');

    await act(async () => finish.forEach(resolve => resolve([listed('p2', 'New project')])));
    await act(async () => outdated.forEach(resolve => resolve([listed('p1', 'Old project')])));

    expect(screen.getByText('New project')).toBeTruthy();
  });
});

describe('deleting a cloud project', () => {
  beforeEach(() => {
    Object.assign(auth, { loading: false, isSupabaseConfigured: true });
    signIn('u1');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    sbProject.listProjects.mockReset().mockResolvedValue([listed('p1', 'Old project')]);
    sbProject.deleteProject.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const deleteListed = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'a11y.deleteProject: Old project' }));
    await act(async () => fireEvent.click(screen.getByText('dialogs.delete.confirm')));
  };

  it('should_keep_the_project_and_report_a_failed_delete', async () => {
    sbProject.deleteProject.mockResolvedValue(false);
    await renderDashboard();

    await deleteListed();

    expect(screen.getByText('Old project')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('dashboard.cloudDeleteError');
    fireEvent.click(screen.getByRole('button', { name: 'a11y.close' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should_remove_the_deleted_project_and_the_earlier_error', async () => {
    sbProject.deleteProject.mockResolvedValueOnce(false).mockResolvedValue(true);
    await renderDashboard();
    await deleteListed();

    await deleteListed();

    expect(screen.queryByText('Old project')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should_offer_deleting_to_the_owner_only', async () => {
    sbProject.listProjects.mockResolvedValue([
      listed('p1', 'Own project'),
      { ...listed('p2', 'Shared project'), role: 'admin' },
    ]);
    await renderDashboard();

    expect(screen.getByText('Shared project')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'a11y.deleteProject: Own project' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'a11y.deleteProject: Shared project' })).toBeNull();
  });
});
