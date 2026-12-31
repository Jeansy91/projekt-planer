import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { schedule } from './schedule.js';

const MINUTE = 60_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('schedule', () => {
  it('should run after a minute and then every 15', async () => {
    const task = vi.fn(async () => {});
    const stop = schedule(task);
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(task).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    stop();
  });

  it('should never run twice at once', async () => {
    let finish;
    const task = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const stop = schedule(task);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(task).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(task).toHaveBeenCalledTimes(2);
    stop();
  });

  it('should keep running after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const task = vi.fn(async () => { throw new Error('database gone'); });
    const stop = schedule(task);
    await vi.advanceTimersByTimeAsync(16 * MINUTE);
    expect(task).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith('[reminders] run failed:', 'database gone');
    stop();
  });

  it('should not run again once stopped, even during a run', async () => {
    let finish;
    const task = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const stop = schedule(task);
    await vi.advanceTimersByTimeAsync(MINUTE);
    stop();
    finish();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(task).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
