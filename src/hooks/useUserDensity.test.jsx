// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { useUserDensity } from './useUserDensity';

const user = { id: 'u1' };

const fakeProject = (density) => ({
  loadUserSettings: vi.fn(async () => (density == null ? null : { density })),
  saveUserSettings: vi.fn(async () => {}),
});

const renderDensity = (sbProject, initialUser = user) => renderHook((props) => {
  const [density, setDensity] = useState(0);
  useUserDensity(density, setDensity, props.user, sbProject);
  return { density, setDensity };
}, { initialProps: { user: initialUser } });

describe('useUserDensity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('should_load_the_cloud_density_when_the_user_arrives_later', async () => {
    localStorage.setItem('user_density', '1');
    const sbProject = fakeProject(2);
    const { result, rerender } = renderDensity(sbProject, null);
    expect(result.current.density).toBe(1);

    rerender({ user });
    rerender({ user: { ...user } });
    await act(async () => {});

    expect(result.current.density).toBe(2);
    expect(sbProject.loadUserSettings).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(600); });
    expect(sbProject.saveUserSettings).not.toHaveBeenCalled();
  });

  it('should_save_a_pending_change_when_unmounted', async () => {
    const sbProject = fakeProject(0);
    const { result, unmount } = renderDensity(sbProject);
    await act(async () => {});
    act(() => { result.current.setDensity(2); });
    unmount();

    expect(sbProject.saveUserSettings).toHaveBeenCalledExactlyOnceWith({ density: 2 });
    vi.advanceTimersByTime(600);
    expect(sbProject.saveUserSettings).toHaveBeenCalledOnce();
  });
});
