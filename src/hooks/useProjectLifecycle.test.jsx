// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useProjectStore } from './useProjectStore';
import { saveProjectToLS } from '../utils/localStorage';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }));

const renderStore = () => renderHook(() => useProjectStore({
  setViewStartDate: () => {}, setWeeksShown: () => {}, setUnassignedCollapsed: () => {},
}));

describe('project lifecycle and row density', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('should_keep_the_chosen_density_when_a_project_is_opened', () => {
    saveProjectToLS('P1', 'Plan', [], [], { density: 0 });
    const { result } = renderStore();
    act(() => result.current.setDensity(2));

    act(() => { result.current.openProject('P1'); });

    expect(result.current.density).toBe(2);
  });

  it('should_keep_the_chosen_density_when_a_project_is_created', async () => {
    const { result } = renderStore();
    act(() => result.current.setDensity(2));

    await act(() => result.current.newProject('local'));

    expect(result.current.density).toBe(2);
  });
});
