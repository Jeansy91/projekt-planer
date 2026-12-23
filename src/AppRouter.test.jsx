// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AppRouter from './AppRouter';

const { sbProject } = vi.hoisted(() => ({
  sbProject: {
    loadProject: vi.fn(),
    loadUserProjectSettings: vi.fn(async () => null),
    loadUserSettings: vi.fn(async () => null),
    loadHistory: vi.fn(async () => []),
    upsertTask: vi.fn(),
    upsertTeam: vi.fn(),
    updateProjectSettings: vi.fn(),
    saveUserProjectSettings: vi.fn(),
  },
}));

vi.mock('react-i18next', () => {
  const t = (k) => k;
  const i18n = { language: 'en', changeLanguage: () => {} };
  return { useTranslation: () => ({ t, i18n }), Trans: ({ i18nKey }) => i18nKey };
});
vi.mock('./utils/supabase', () => ({ supabase: null, isSupabaseConfigured: true }));
vi.mock('./hooks/useAuth', () => {
  const auth = { user: { id: 'u1' }, loading: false, isAuthenticated: true, isSupabaseConfigured: true };
  return { useAuth: () => auth };
});
vi.mock('./hooks/useCloudAvailability', () => ({ useCloudAvailability: () => ({ isAvailable: true, isChecked: true }) }));
vi.mock('./hooks/useSupabaseProject', () => ({ useSupabaseProject: () => sbProject }));

describe('failed project load', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows an alert, writes nothing and loads the project on retry', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sbProject.loadProject
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ id: 'p1', title: 'Loaded project', ownerId: 'u1', role: 'owner', teams: [], tasks: [] });

    render(<MemoryRouter initialEntries={['/project/p1']}><AppRouter /></MemoryRouter>);

    expect((await screen.findByRole('alert')).textContent).toContain('projectLoad.failedTitle');
    expect(screen.queryByTestId('calendar-grid')).toBeNull();

    fireEvent.click(screen.getByText('projectLoad.retry'));

    expect(await screen.findByText('Loaded project')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sbProject.loadProject).toHaveBeenCalledTimes(2);
    for (const write of ['upsertTask', 'upsertTeam', 'updateProjectSettings', 'saveUserProjectSettings']) {
      expect(sbProject[write]).not.toHaveBeenCalled();
    }
  });
});
