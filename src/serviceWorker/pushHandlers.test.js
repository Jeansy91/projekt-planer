import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('./pushHandlers.js', import.meta.url), 'utf8');
const ORIGIN = 'https://plan.example';

const loadWorker = (windows = []) => {
  const listeners = {};
  const self = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    location: { origin: ORIGIN },
    registration: { showNotification: vi.fn(async () => {}) },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => {}) },
  };
  vm.runInNewContext(code, { self, URL });
  const dispatch = async (type, event) => {
    let done;
    listeners[type]({ ...event, waitUntil: (promise) => { done = promise; } });
    await done;
  };
  return { self, dispatch };
};

const click = (url) => ({ notification: { close: vi.fn(), data: { url } } });

describe('push event', () => {
  it('shows the notification of the payload', async () => {
    const { self, dispatch } = loadWorker();

    await dispatch('push', { data: { json: () => ({ title: 'Due', body: '2 tasks', url: '/tasks' }) } });

    expect(self.registration.showNotification).toHaveBeenCalledWith('Due', expect.objectContaining({
      body: '2 tasks', icon: '/favicon.png', tag: 'projekt-planer-reminders', data: { url: '/tasks' },
    }));
  });

  it.each([
    ['no data', null],
    ['unreadable data', { json: () => { throw new SyntaxError(); } }],
    ['a payload of the wrong shape', { json: () => null }],
  ])('still shows a notification with %s', async (_, data) => {
    const { self, dispatch } = loadWorker();

    await dispatch('push', { data });

    expect(self.registration.showNotification).toHaveBeenCalledWith('Projekt-Planer', expect.objectContaining({ body: '', data: { url: '/' } }));
  });
});

describe('notification click', () => {
  it('focuses a window that already shows the page', async () => {
    const open = { url: `${ORIGIN}/tasks`, focus: vi.fn() };
    const { self, dispatch } = loadWorker([open]);
    const event = click('/tasks');

    await dispatch('notificationclick', event);

    expect(event.notification.close).toHaveBeenCalled();
    expect(open.focus).toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens a new window and leaves other pages alone', async () => {
    const project = { url: `${ORIGIN}/project/p1`, focus: vi.fn() };
    const { self, dispatch } = loadWorker([project]);

    await dispatch('notificationclick', click('/tasks'));

    expect(project.focus).not.toHaveBeenCalled();
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/tasks`);
  });

  it.each(['https://evil.example/', '//evil.example', 'javascript:alert(1)', 'http://[', undefined])('opens the start page for %s', async (url) => {
    const { self, dispatch } = loadWorker();

    await dispatch('notificationclick', click(url));

    expect(self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });
});
