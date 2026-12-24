// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useCloudSync } from './useCloudSync';
import { useProjectStore } from './useProjectStore';

const channel = vi.hoisted(() => ({}));
vi.mock('./useRealtimeChannel', () => ({
  useRealtimeChannel: (handlers) => Object.assign(channel, handlers) && { activeUsers: [] },
}));

const task = (id) => ({
  id, title: id, startDate: '2026-01-05', duration: 1, color: 'blue', teamId: null, laneId: null, notes: '', position: 0,
});

describe('useCloudSync — change of others not rendered yet', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('should_neither_overwrite_nor_record_it_with_an_own_action', () => {
    const sbProject = { upsertTask: vi.fn(async () => {}), removeTask: vi.fn(async () => {}) };
    const { result } = renderHook(() => {
      const store = useProjectStore();
      useCloudSync({ ...store, enabled: true, projectId: 'p1', sbProject, canWrite: true });
      return store;
    });
    act(() => { vi.advanceTimersByTime(900); });

    act(() => {
      channel.onTaskChange({ eventType: 'INSERT', task: task('theirs') });
      result.current.addTask('mine', new Date('2026-01-05'));
    });

    expect(result.current.tasks.map(t => t.title)).toEqual(['theirs', 'mine']);
    expect(result.current.history.map(e => e.entityName)).toEqual(['mine']);
    act(() => { result.current.undo(); });
    expect(result.current.tasks.map(t => t.title)).toEqual(['theirs']);
  });
});
