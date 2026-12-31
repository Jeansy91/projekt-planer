// @vitest-environment jsdom
// What the hook does for its consumer: the callbacks, the list of active users
// and when it connects again. `live` stands for the other end of the connection.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRealtimeChannel } from './useRealtimeChannel';

const live = vi.hoisted(() => ({ sockets: [], token: 'token-1', authListeners: [], refreshed: 0 }));

vi.mock('../data/supabase', () => ({
  supabaseUrl: 'https://app.example/',
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: live.token ? { access_token: live.token } : null }, error: null }),
      refreshSession: async () => { live.refreshed += 1; return { data: {} }; },
      onAuthStateChange: (listener) => {
        live.authListeners.push(listener);
        return { data: { subscription: { unsubscribe: () => live.authListeners.splice(live.authListeners.indexOf(listener), 1) } } };
      },
    },
  },
}));

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    this.silent = false;
    live.sockets.push(this);
  }

  send(text) {
    const message = JSON.parse(text);
    this.sent.push(message);
    if (message.type === 'ping' && !this.silent) queueMicrotask(() => this.receive({ type: 'pong' }));
  }

  receive(message) { this.onmessage?.({ data: JSON.stringify(message) }); }

  close() { this.closed = true; this.readyState = 3; }
}

const current = () => live.sockets.at(-1);
const open = () => live.sockets.filter((s) => !s.closed);
const connect = () => act(async () => {
  current().readyState = 1;
  current().onopen();
  current().receive({ type: 'ready' });
});
// The other end goes away, as seen by the browser
const drop = (code = 1006) => act(async () => {
  const socket = current();
  socket.readyState = 3;
  socket.closed = true;
  socket.onclose?.({ code });
});
const change = (table, event, row, id) => act(async () => {
  current().receive({ type: 'change', table, event, ...(row ? { row } : { id }) });
});
const presence = (...users) => act(async () => current().receive({ type: 'presence', users }));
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
  vi.stubGlobal('WebSocket', FakeSocket);
  // The longest delay the jitter allows
  vi.spyOn(Math, 'random').mockReturnValue(1);
  Object.assign(live, { token: 'token-1', refreshed: 0 });
  live.sockets.length = 0;
  live.authListeners.length = 0;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useRealtimeChannel', () => {
  it.each([
    ['no project', { projectId: null }],
    ['no user', { user: null }],
  ])('stays away with %s', async (_name, props) => {
    const { result } = await join(props);

    expect(live.sockets).toHaveLength(0);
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

    await drop();
    await wait(1500);
    await connect();

    expect(open()).toHaveLength(1);
    expect(live.sockets).toHaveLength(2);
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
    expect(live.sockets).toHaveLength(1);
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
    await drop();

    await fire(target(), type);
    await connect();

    expect(live.sockets).toHaveLength(2);
    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('notices a lost connection by itself', async () => {
    const { on } = await join();
    await connect();
    // Nothing arrives any more, and nothing says so
    current().silent = true;

    await wait(37_000);
    await connect();

    expect(live.sockets).toHaveLength(2);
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
    expect(live.sockets).toHaveLength(1);
  });

  it('proves itself with the token in its first message, not in the address', async () => {
    await join();
    await connect();

    expect(current().url).toBe('wss://app.example/api/v1/live');
    expect(current().sent).toEqual([{ type: 'auth', token: 'token-1', projectId: 'p1' }]);
  });

  it('hands over a renewed token', async () => {
    await join();
    await connect();

    await act(async () => live.authListeners[0]('TOKEN_REFRESHED', { access_token: 'token-2' }));
    live.token = 'token-3';
    await wait(25_000);

    expect(current().sent.filter((m) => m.type === 'token').map((m) => m.token)).toEqual(['token-2', 'token-3']);
    expect(live.sockets).toHaveLength(1);
  });

  it('renews the session after a refusal of the token', async () => {
    const { on } = await join();
    await connect();

    await drop(4001);
    await wait(1500);

    expect(live.refreshed).toBe(1);
    await connect();
    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('resyncs when the server asks to', async () => {
    const { on } = await join();
    await connect();

    await act(async () => current().receive({ type: 'resync' }));

    expect(on.onReconnect).toHaveBeenCalledTimes(1);
  });

  it('waits longer after every failed attempt, and a random time', async () => {
    await join();
    const delays = [];
    for (let i = 0; i < 7; i += 1) {
      await drop();
      const count = live.sockets.length;
      let waited = 0;
      while (live.sockets.length === count) { await wait(500); waited += 500; }
      delays.push(waited);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    Math.random.mockReturnValue(0);
    await drop();
    await wait(15_000);
    expect(live.sockets).toHaveLength(9);
  });

  it('spreads out after the server stopped', async () => {
    await join();
    await connect();
    Math.random.mockReturnValue(0.5);

    await drop(1001);
    await wait(2900);
    expect(live.sockets).toHaveLength(1);
    await wait(200);
    expect(live.sockets).toHaveLength(2);
  });

  it('gives up an attempt that gets no answer', async () => {
    await join();
    await wait(17_000);

    expect(live.sockets).toHaveLength(2);
    expect(open()).toHaveLength(1);
  });

  it('probes a connection that looks open when the network is back', async () => {
    await join();
    await connect();
    current().silent = true;

    await fire(window, 'online');
    await wait(6500);

    expect(live.sockets).toHaveLength(2);
  });

  it.each([4003, 4004])('does not come back by itself after %i, only when the user returns', async (code) => {
    const { result } = await join();
    await connect();

    await drop(code);
    await wait(120_000);
    await fire(window, 'mousemove');
    expect(live.sockets).toHaveLength(1);
    expect(result.current.activeUsers).toEqual([]);

    await fire(window, 'focus');
    expect(live.sockets).toHaveLength(2);
  });

  it('asks the server to read a changed profile, and never says who it is', async () => {
    const { rerender } = await join();
    await connect();

    await act(async () => rerender({ profile: { display_name: 'New', avatar_url: null } }));

    expect(current().sent.at(-1)).toEqual({ type: 'profile' });
    expect(live.sockets).toHaveLength(1);
  });

  it('keeps one connection when the user object is renewed', async () => {
    const { rerender } = await join();
    await connect();

    await act(async () => rerender({ user: { ...user } }));

    expect(live.sockets).toHaveLength(1);
  });

  // The former channel got a new name on every reconnect of a tab, so that two
  // users could end up in different channels and lose sight of each other
  it('joins the same room after a reconnect', async () => {
    await join();
    await connect();
    await drop();
    await wait(1500);
    await connect();

    expect(live.sockets.map((s) => [s.url, s.sent[0].projectId])).toEqual(Array(2).fill([current().url, 'p1']));
  });
});
