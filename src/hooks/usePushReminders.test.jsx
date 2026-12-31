// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { usePushReminders } from './usePushReminders';
import { deletePushSubscription, fetchPushPublicKey, savePushSubscription } from '../data/pushSubscriptions';

vi.mock('../data/supabase', () => ({ supabase: {}, isSupabaseConfigured: true }));
vi.mock('../data/pushSubscriptions', () => ({
  deletePushSubscription: vi.fn(),
  fetchPushPublicKey: vi.fn(),
  savePushSubscription: vi.fn(),
}));

let subscription;
const newSubscription = (key) => ({
  endpoint: 'https://push.example/1',
  options: { applicationServerKey: key.buffer },
  unsubscribe: vi.fn(async () => { subscription = null; }),
});
const pushManager = {
  getSubscription: async () => subscription,
  subscribe: vi.fn(async ({ applicationServerKey }) => {
    subscription = newSubscription(applicationServerKey);
    return subscription;
  }),
};

const setup = (props) => renderHook(
  (p) => usePushReminders(p),
  { initialProps: { userId: 'a', authReady: true, language: 'de-DE', ...props } },
);
const status = (result, expected) => waitFor(() => expect(result.current.status).toBe(expected));

beforeEach(() => {
  localStorage.clear();
  subscription = null;
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchPushPublicKey.mockResolvedValue('AQID');
  savePushSubscription.mockResolvedValue();
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: vi.fn(async () => 'granted') });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager }) } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete navigator.serviceWorker;
});

describe('usePushReminders', () => {
  it('is unsupported without a service worker registration', async () => {
    navigator.serviceWorker.getRegistration = async () => undefined;
    const { result } = setup();
    await status(result, 'unsupported');
  });

  it('subscribes and saves when switched on, and removes both when switched off', async () => {
    const { result } = setup();
    await status(result, 'off');

    await act(async () => { result.current.enable(); });
    await status(result, 'on');
    expect(savePushSubscription).toHaveBeenCalledWith(subscription, 'de');
    expect(localStorage.getItem('planner_push_user')).toBe('a');

    deletePushSubscription.mockRejectedValue(new Error('offline'));
    const { unsubscribe } = subscription;
    await act(async () => { result.current.disable(); });
    await status(result, 'off');
    expect(deletePushSubscription).toHaveBeenCalledWith('https://push.example/1');
    expect(unsubscribe).toHaveBeenCalled();
    expect(localStorage.getItem('planner_push_user')).toBeNull();
  });

  it('unsubscribes again and reports the error when saving fails', async () => {
    savePushSubscription.mockRejectedValue(new Error('boom'));
    const { result } = setup();
    await status(result, 'off');

    await act(async () => { result.current.enable(); });

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.status).toBe('off');
    expect(subscription).toBeNull();
    expect(localStorage.getItem('planner_push_user')).toBeNull();
  });

  it.each([['nobody', null], ['another user', 'b']])('unsubscribes when %s is signed in and comes back for the same user', async (_, userId) => {
    localStorage.setItem('planner_push_user', 'a');
    const view = setup();
    await status(view.result, 'on');

    view.rerender({ userId, authReady: true, language: 'de' });
    await status(view.result, 'off');
    expect(subscription).toBeNull();

    view.rerender({ userId: 'a', authReady: true, language: 'en' });
    await status(view.result, 'on');
    expect(savePushSubscription).toHaveBeenLastCalledWith(subscription, 'en');
  });

  it('replaces a subscription made with another key', async () => {
    localStorage.setItem('planner_push_user', 'a');
    const old = newSubscription(new Uint8Array([9]));
    subscription = old;
    const { result } = setup();

    await status(result, 'on');

    expect(old.unsubscribe).toHaveBeenCalled();
    expect(subscription).not.toBe(old);
  });

  it('keeps an existing subscription when refreshing it fails', async () => {
    localStorage.setItem('planner_push_user', 'a');
    subscription = newSubscription(new Uint8Array([1, 2, 3]));
    savePushSubscription.mockRejectedValue(new Error('offline'));
    const { result } = setup();

    await status(result, 'on');

    expect(subscription).not.toBeNull();
    expect(result.current.failed).toBe(false);
  });

  it('does nothing while the sign-in is not known yet', async () => {
    localStorage.setItem('planner_push_user', 'a');
    subscription = newSubscription(new Uint8Array([1, 2, 3]));
    setup({ userId: null, authReady: false });
    await act(async () => {});

    expect(subscription.unsubscribe).not.toHaveBeenCalled();
  });
});
