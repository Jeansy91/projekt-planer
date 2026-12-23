import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

const storedHistory = (page) => page.evaluate(() => new Promise((resolve) => {
  const id = location.pathname.split('/').pop();
  const open = indexedDB.open('projekt-planer');
  open.onsuccess = () => {
    const req = open.result.transaction('history').objectStore('history').get(id);
    req.onsuccess = () => { open.result.close(); resolve((req.result || []).map(e => e.entityName)); };
  };
}));

const addTask = async (page, name) => {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', name);
  await page.keyboard.press('Enter');
};

test('should_keep_the_history_entry_of_a_change_made_right_before_reload', async ({ page }) => {
  await setupProject(page);
  await addTask(page, 'First');
  await expect.poll(() => storedHistory(page)).toEqual(['First']);

  await page.click('[data-testid="project-title"]');
  await page.fill('[data-testid="project-title-input"]', 'Renamed');
  await page.keyboard.press('Enter');
  await page.reload();
  await expect(page.locator('[data-task-id]')).toHaveCount(1);

  expect(await storedHistory(page)).toEqual(['Renamed', 'First']);
});
