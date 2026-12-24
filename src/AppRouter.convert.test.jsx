// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import AppRouter from './AppRouter';

const { sbProject, app, router } = vi.hoisted(() => ({ sbProject: { listProjects: vi.fn() }, app: {}, router: {} }));

vi.mock('react-i18next', () => {
  const t = (k) => k;
  const i18n = { language: 'en', changeLanguage: () => {} };
  return { useTranslation: () => ({ t, i18n }), Trans: ({ i18nKey }) => i18nKey };
});
vi.mock('./data/supabase', () => ({ supabase: null, isSupabaseConfigured: true }));
vi.mock('./hooks/useAuth', () => {
  const auth = { user: { id: 'u1' }, loading: false, isAuthenticated: true, isSupabaseConfigured: true };
  return { useAuth: () => auth };
});
vi.mock('./hooks/useCloudAvailability', () => ({ useCloudAvailability: () => ({ isAvailable: true, isChecked: true }) }));
vi.mock('./hooks/useSupabaseProject', () => ({ useSupabaseProject: () => sbProject }));
vi.mock('./App', () => ({ default: (props) => { Object.assign(app, props); return null; } }));

const Probe = () => {
  Object.assign(router, { navigate: useNavigate(), path: useLocation().pathname });
  return null;
};

const listed = (id, title) => ({ id, title, role: 'owner', updated_at: '2026-01-05T00:00:00.000Z' });

const renderAt = (path) => render(<MemoryRouter initialEntries={[path]}><Probe /><AppRouter /></MemoryRouter>);

// Returns the callback the project page got before it was left
const leaveProjectFor = async (path) => {
  renderAt('/project/local1');
  const { onConvertedAway } = app;
  await act(async () => router.navigate(path));
  return onConvertedAway;
};

describe('conversion that ends after the project was left', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    sbProject.listProjects.mockReset().mockResolvedValue([listed('p1', 'Old project')]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('should_reload_the_open_dashboard_without_dropping_the_shown_entries', async () => {
    const report = await leaveProjectFor('/');
    await screen.findByText('Old project');
    let finish;
    sbProject.listProjects.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    act(() => report(true));
    expect(screen.getByText('Old project')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('cloud.convertDone');

    await act(async () => finish([listed('p1', 'Old project'), listed('p2', 'Converted project')]));
    expect(screen.getByText('Converted project')).toBeTruthy();
    expect(router.path).toBe('/');
  });

  it('should_keep_every_notice_with_its_project_until_dismissed', async () => {
    const report = await leaveProjectFor('/project/other');

    act(() => report(false, 'First plan'));
    act(() => report(true, 'Second plan'));
    expect(screen.getByRole('alert').textContent).toContain('First plan');
    expect(screen.getByRole('status').textContent).toContain('Second plan');

    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'a11y.close' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('First plan');
  });

  it('should_report_the_failure_in_another_project_until_dismissed', async () => {
    const report = await leaveProjectFor('/project/other');

    act(() => report(false));
    expect(screen.getByRole('alert').textContent).toContain('cloud.convertFailed');
    expect(router.path).toBe('/project/other');

    fireEvent.click(screen.getByRole('button', { name: 'a11y.close' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
