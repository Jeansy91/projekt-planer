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
