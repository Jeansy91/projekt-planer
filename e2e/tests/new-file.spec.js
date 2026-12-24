import { test, expect } from '@playwright/test';

// The save picker hands out a file of the origin private file system: a real
// FileSystemFileHandle that can be stored in IndexedDB and survives a reload.
const createFile = async (page) => {
  await page.addInitScript(() => {
    window.showSaveFilePicker = async () => {
      sessionStorage.setItem('picks', Number(sessionStorage.getItem('picks')) + 1);
      const root = await navigator.storage.getDirectory();
      return root.getFileHandle('new.json', { create: true });
    };
  });
  await page.goto('/');
  await page.click('[data-testid="landing-new-project"]');
  await page.getByRole('button', { name: /^(File System|Dateisystem)/ }).click();
};

const readFile = (page) => page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  return (await (await root.getFileHandle('new.json')).getFile()).text();
});

// The app may be replacing the file while it is read, which makes the read throw.
// expect.poll gives up on that, toPass tries again.
const expectFile = (check) => expect(check).toPass({ timeout: 5000 });

const picks = (page) => page.evaluate(() => Number(sessionStorage.getItem('picks')));

const addTask = async (page, title) => {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', title);
  await page.keyboard.press('Enter');
};

const taskBar = (page, title) => page.locator('[data-task-id]').filter({ hasText: title });

test('should_reconnect_a_new_file_when_reloaded_at_once', async ({ page }) => {
  await createFile(page);
  await expect(page.getByRole('dialog')).toBeVisible();

  // No pause: the file has to be readable before the debounced save
  await page.reload();

  await expect(page.locator('[data-testid="add-task-null"]')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await picks(page)).toBe(1);
  await addTask(page, 'Saved To File');
  await expectFile(async () => expect(await readFile(page)).toContain('Saved To File'));
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('planner_project_')))).toEqual([]);
});

test('should_keep_the_history_choice_of_a_new_file_after_reload', async ({ page }) => {
  await createFile(page);
  await page.getByRole('button', { name: /Include Log|Mit Protokoll/ }).click();
  await expectFile(async () => expect(await readFile(page)).toContain('"history"'));

  await page.reload();
  await addTask(page, 'Logged');

  await expect(taskBar(page, 'Logged')).toBeVisible();
  await expectFile(async () => expect(JSON.parse(await readFile(page)).history?.map(e => e.entityName)).toEqual(['Logged']));
  expect(await picks(page)).toBe(1);
});
