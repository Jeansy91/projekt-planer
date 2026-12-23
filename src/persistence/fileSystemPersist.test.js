import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createFileSystemAdapter } from './fileSystemPersist';

const state = { projectId: 'P1', projectTitle: 'Plan', tasks: [], teams: [] };
const writable = { write: async () => {}, close: async () => {} };

describe('fileSystemPersist — save status', () => {
  let status, createWritable, adapter;

  // Behaves like a React state setter
  const setSaveStatus = (next) => { status = typeof next === 'function' ? next(status) : next; };

  const save = async () => {
    adapter.save(state);
    await vi.advanceTimersByTimeAsync(1000);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    status = 'idle';
    createWritable = vi.fn(async () => writable);
    adapter = createFileSystemAdapter({ createWritable }, setSaveStatus);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should_keep_error_until_a_later_write_succeeds', async () => {
    createWritable.mockRejectedValueOnce(new Error('denied'));
    await save();
    expect(status).toBe('error');

    // Still reported while the next write is running
    let resolve;
    createWritable.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await save();
    expect(status).toBe('error');

    resolve(writable);
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toBe('saved');
    await vi.advanceTimersByTimeAsync(2000);
    expect(status).toBe('idle');
  });

  it('should_not_let_a_pending_saved_timer_overwrite_a_newer_error', async () => {
    await save();
    expect(status).toBe('saved');

    createWritable.mockRejectedValueOnce(new Error('denied'));
    await save();
    await vi.advanceTimersByTimeAsync(2000);
    expect(status).toBe('error');
  });

  it('should_ignore_an_older_write_that_succeeds_after_a_newer_one_failed', async () => {
    let resolve;
    createWritable.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await save();
    createWritable.mockRejectedValueOnce(new Error('denied'));
    await save();

    resolve(writable);
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toBe('error');
  });
});
