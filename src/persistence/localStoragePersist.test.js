import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createLocalStorageAdapter } from './localStoragePersist';
import { saveHistory } from '../utils/historyDB';

vi.mock('../utils/historyDB', () => ({ saveHistory: vi.fn(async () => {}) }));

const state = { projectId: 'P1', projectTitle: 'Plan', tasks: [], teams: [], history: [] };

describe('localStoragePersist — save status', () => {
  let setSaveStatus, setItem, adapter;

  const save = () => {
    adapter.save(state);
    vi.advanceTimersByTime(500);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem });
    setSaveStatus = vi.fn();
    adapter = createLocalStorageAdapter(setSaveStatus);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should_report_error_when_setItem_throws_and_clear_it_after_next_success', () => {
    setItem.mockImplementation(() => { throw new Error('QuotaExceededError'); });
    save();
    expect(setSaveStatus).toHaveBeenLastCalledWith('error');

    setItem.mockImplementation(() => {});
    save();
    expect(setSaveStatus).toHaveBeenLastCalledWith('idle');
  });

  it('should_stay_silent_when_only_the_history_write_fails', async () => {
    saveHistory.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    save();
    await vi.advanceTimersByTimeAsync(0);
    expect(saveHistory).toHaveBeenCalled();
    expect(setSaveStatus.mock.calls).toEqual([['idle']]);
  });
});
