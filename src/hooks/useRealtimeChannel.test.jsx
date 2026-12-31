// @vitest-environment jsdom
// What the hook does for its consumer: the callbacks, the list of active users
// and when it connects again. `live` stands for the other end of the connection.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRealtimeChannel } from './useRealtimeChannel';

const live = vi.hoisted(() => ({ channels: [], removed: [], health: { error: null } }));

vi.mock('../data/api', () => ({ getProject: vi.fn(async () => live.health) }));
vi.mock('../data/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ error: null }), refreshSession: async () => {} },
    channel: (name) => {
      const channel = {
        name, state: 'joining', handlers: [], tracked: [], presence: {},
        on(type, filter, handler) { this.handlers.push({ type, filter, handler }); return this; },
        subscribe(onStatus) { this.onStatus = onStatus; return this; },
        presenceState() { return this.presence; },
        track: async (self) => { channel.tracked.push(self); },
      };
      live.channels.push(channel);
      return channel;
    },
    removeChannel: (channel) => { live.removed.push(channel); channel.state = 'closed'; },
  },
}));

const current = () => live.channels.at(-1);
const open = () => live.channels.filter((c) => !live.removed.includes(c));
const connect = () => act(async () => {
  current().state = 'joined';
  await current().onStatus('SUBSCRIBED');
});
const drop = () => { current().state = 'errored'; };
const change = (table, eventType, row, oldId) => act(async () => {
  const { handler } = current().handlers.find((h) => h.filter.table === table);
  handler({ eventType, new: row, old: oldId ? { id: oldId } : {} });
});
const presence = (...users) => act(async () => {
  current().presence = Object.fromEntries(users.map((u, i) => [i, [u]]));
  current().handlers.find((h) => h.type === 'presence').handler();
});
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
const fire = (target, type) => act(async () => {
  target.dispatchEvent(new Event(type));
  await vi.advanceTimersByTimeAsync(0);
});

const user = { id: 'me', email: 'me@example.test', user_metadata: {} };
const profile = { display_name: 'Me', avatar_url: null };
const self = { userId: 'me', displayName: 'Me', email: 'me@example.test', avatarUrl: null };
const anna = { userId: 'anna', displayName: 'Anna', email: 'anna@example.test', avatarUrl: null };

const callbacks = () => ({
  onTaskChange: vi.fn(), onTeamChange: vi.fn(), onLaneChange: vi.fn(), onProjectChange: vi.fn(),
  onReconnect: vi.fn(), onResumeFromIdle: vi.fn(),
});
const join = async (props = {}) => {
  const on = callbacks();
  const hook = renderHook((extra) => useRealtimeChannel({ projectId: 'p1', user, profile, ...on, ...extra }), { initialProps: props });
  await act(() => vi.advanceTimersByTimeAsync(0));
  return { ...hook, on };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  live.channels.length = 0;
  live.removed.length = 0;
  live.health = { error: null };
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useRealtimeChannel', () => {
  it.each([
    ['no project', { projectId: null }],
    ['no user', { user: null }],
  ])('stays away with %s', async (_name, props) => {
    const { result } = await join(props);

    expect(live.channels).toHaveLength(0);
    expect(result.current.activeUsers).toEqual([]);
  });

  it('passes changes on in the shape of the app', async () => {
    const { on } = await join();
    await connect();

    await change('tasks', 'UPDATE', { id: 't', title: 'T', start_date: '2026-01-05', team_id: 'a', lane_id: null, duration: 2 });
    await change('teams', 'INSERT', { id: 'a', name: 'A', view_mode: 'gantt', position: 1 });
    await change('lanes', 'DELETE', null, 'l');
    await change('projects', 'UPDATE', { id: 'p1', title: 'New' });

    expect(on.onTaskChange).toHaveBeenCalledWith({
      eventType: 'UPDATE', task: expect.objectContaining({ id: 't', title: 'T', teamId: 'a' }), oldId: undefined,
    });
    expect(on.onTeamChange).toHaveBeenCalledWith({
      eventType: 'INSERT', team: expect.objectContaining({ id: 'a', viewMode: 'gantt' }), oldId: undefined,
    });
    expect(on.onLaneChange).toHaveBeenCalledWith({ eventType: 'DELETE', lane: null, oldId: 'l' });
    expect(on.onProjectChange).toHaveBeenCalledWith({ project: { id: 'p1', title: 'New' } });
  });

  it('lists the own user at once and everyone once', async () => {
    const { result } = await join();
    await connect();
    expect(result.current.activeUsers).toEqual([self]);

    await presence(anna, anna, self);
    expect(result.current.activeUsers).toEqual([anna, self]);

    await presence(anna);
    expect(result.current.activeUsers).toEqual([anna, self]);

    await presence();
    expect(result.current.activeUsers).toEqual([self]);
  });

  it('connects again after an error and then resyncs', async () => {
    const { on } = await join();
    await connect();
    expect(on.onReconnect).not.toHaveBeenCalled();

    await act(async () => { drop(); await current().onStatus('CHANNEL_ERROR'); });
    await wait(1500);
    await connect();

    expect(open()).toHaveLength(1);
    expect(live.channels).toHaveLength(2);
    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['focus', () => window, 'focus'],
    ['visibility', () => document, 'visibilitychange'],
    ['online', () => window, 'online'],
  ])('resyncs on %s while connected', async (trigger, target, type) => {
    const { on } = await join();
    await connect();

    await fire(target(), type);

    expect(on.onResumeFromIdle).toHaveBeenCalledWith({ trigger });
    expect(live.channels).toHaveLength(1);
  });

  it('does not resync when the tab is hidden', async () => {
    const { on } = await join();
    await connect();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });

    await fire(document, 'visibilitychange');

    expect(on.onResumeFromIdle).not.toHaveBeenCalled();
  });

  it.each([
    ['focus', () => window, 'focus'],
    ['visibility', () => document, 'visibilitychange'],
    ['online', () => window, 'online'],
    ['a key press', () => window, 'keydown'],
    ['the mouse', () => window, 'mousemove'],
  ])('connects again and resyncs on %s after the connection was lost', async (_name, target, type) => {
    const { on } = await join();
    await connect();
    drop();

    await fire(target(), type);
    await connect();

    expect(live.channels).toHaveLength(2);
    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('notices a lost connection by itself', async () => {
    const { on } = await join();
    await connect();
    drop();

    await wait(31_000);
    await connect();

    expect(live.channels).toHaveLength(2);
    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('leaves with the project', async () => {
    const { result, rerender } = await join();
    await connect();

    await act(async () => rerender({ projectId: null }));

    expect(open()).toHaveLength(0);
    expect(result.current.activeUsers).toEqual([]);
  });

  it('calls the callbacks of the latest render', async () => {
    const { rerender } = await join();
    await connect();
    const later = vi.fn();
    await act(async () => rerender({ onTeamChange: later }));

    await change('teams', 'DELETE', null, 'a');

    expect(later).toHaveBeenCalled();
    expect(live.channels).toHaveLength(1);
  });
});
