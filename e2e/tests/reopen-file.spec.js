import { test, expect } from '@playwright/test';

// The file picker hands out a file of the origin private file system: a real
// FileSystemFileHandle that can be stored in IndexedDB and survives a reload.
const openFile = async (page) => {
  await page.addInitScript(() => {
    window.showOpenFilePicker = async () => {
      const root = await navigator.storage.getDirectory();
      return [await root.getFileHandle('plan.json')];
    };
  });
  await page.goto('/');
  await writeFile(page, 'When Opened');
  await page.click('[data-testid="landing-open-project"]');
  await page.click('[data-testid="open-project-file"]');
  await expect(taskBar(page, 'When Opened')).toBeVisible();
};

const writeFile = (page, taskTitle, extra = {}) => page.evaluate(async ({ title, extra }) => {
  const root = await navigator.storage.getDirectory();
  const writable = await (await root.getFileHandle('plan.json', { create: true })).createWritable();
  await writable.write(JSON.stringify({
    projectTitle: 'File Project', teams: [],
    tasks: [{ id: 't1', title, teamId: null, startDate: new Date().toISOString(), duration: 2, color: 'blue', position: 0 }],
    ...extra,
  }));
  await writable.close();
}, { title: taskTitle, extra });

const readFile = (page) => page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  return (await (await root.getFileHandle('plan.json')).getFile()).text();
});

// The app may be replacing the file while it is read, which makes the read throw.
// expect.poll gives up on that, toPass tries again.
const expectFile = (check) => expect(check).toPass({ timeout: 5000 });

const taskBar = (page, title) => page.locator('[data-task-id]').filter({ hasText: title });

const storedKeys = (page) => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('planner_project_')));

test('should_read_the_file_again_after_reload', async ({ page }) => {
  await openFile(page);
  await writeFile(page, 'Changed On Disk');

  await page.reload();

  await expect(taskBar(page, 'Changed On Disk')).toBeVisible();
  expect(await storedKeys(page)).toEqual([]);

  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', 'Saved To File');
  await page.keyboard.press('Enter');
  let saved;
  await expectFile(async () => {
    saved = await readFile(page);
    expect(saved).toContain('Saved To File');
  });
  expect(saved).toContain('Changed On Disk');
  expect(await storedKeys(page)).toEqual([]);
});

test('should_ask_to_reconnect_the_file_when_access_expired', async ({ page }) => {
  await page.addInitScript(() => {
    // Access granted by the picker is gone after a reload until the user allows it again
    const reloaded = performance.getEntriesByType('navigation')[0].type === 'reload';
    let allowed = !reloaded;
    FileSystemHandle.prototype.queryPermission = async () => (allowed ? 'granted' : 'prompt');
    FileSystemHandle.prototype.requestPermission = async () => { allowed = true; return 'granted'; };
  });
  await openFile(page);

  await page.reload();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('[data-task-id]')).toHaveCount(0);
  expect(await storedKeys(page)).toEqual([]);

  await page.click('[data-testid="reconnect-file-btn"]');

  await expect(taskBar(page, 'When Opened')).toBeVisible();
});

test('should_send_the_user_back_when_the_file_connection_is_lost', async ({ page }) => {
  await openFile(page);
  await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('projekt-planer');
    open.onsuccess = () => {
      const tx = open.result.transaction('history', 'readwrite');
      tx.objectStore('history').clear();
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }));

  await page.reload();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('[data-task-id]')).toHaveCount(0);
  expect(await storedKeys(page)).toEqual([]);
});

// Longer than the debounce of a file write
const pastFileWrite = (page) => page.waitForTimeout(1500);

test('should_not_write_the_file_when_it_is_only_opened_or_reloaded', async ({ page }) => {
  await openFile(page);
  const opened = await readFile(page);
  await pastFileWrite(page);
  expect(await readFile(page)).toBe(opened);

  await writeFile(page, 'Changed On Disk');
  const changed = await readFile(page);
  await page.reload();
  await expect(taskBar(page, 'Changed On Disk')).toBeVisible();
  await pastFileWrite(page);
  await page.reload();
  await expect(taskBar(page, 'Changed On Disk')).toBeVisible();

  expect(await readFile(page)).toBe(changed);
});

test('should_keep_history_and_view_of_the_file_when_saving_a_change', async ({ page }) => {
  await openFile(page);
  const old = { id: 'h1', timestamp: '2026-01-05T10:00:00.000Z', userId: null, action: 'created', entityType: 'task', entityId: 't1', entityName: 'With History' };
  await writeFile(page, 'With History', { history: [old], viewStartDate: '2020-01-06T00:00:00.000Z', weeksShown: 8 });
  await page.reload();
  await expect(taskBar(page, 'With History')).toBeVisible();

  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', 'Saved To File');
  await page.keyboard.press('Enter');

  let saved;
  await expectFile(async () => {
    saved = JSON.parse(await readFile(page));
    expect(saved.history.map(e => e.entityName)).toEqual(['Saved To File', 'With History']);
  });
  expect(saved).toMatchObject({ viewStartDate: '2020-01-06T00:00:00.000Z', weeksShown: 8 });
});
