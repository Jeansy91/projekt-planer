import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

const addTask = async (page, title) => {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', title);
  await page.keyboard.press('Enter');
};

test('should_show_a_message_while_saving_to_localStorage_fails', async ({ page }) => {
  // Arrange: storage behaves as if it were full for project keys
  await setupProject(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    window.__storageFull = true;
    Storage.prototype.setItem = function (key, value) {
      if (window.__storageFull && key.startsWith('planner_project_')) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  });
  const message = page.getByRole('alert');
  await expect(message).toHaveCount(0);

  // Act + Assert: the failed save is reported
  await addTask(page, 'Unsaved Task');
  await expect(message).toContainText('Änderungen konnten nicht gespeichert werden');
  await expect(message).toContainText('Exportiere das Projekt');

  // Act + Assert: the next successful save removes the message
  await page.evaluate(() => { window.__storageFull = false; });
  await addTask(page, 'Saved Task');
  await expect(message).toHaveCount(0);
  const titles = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('planner_project_e2e-test')).tasks.map(task => task.title));
  expect(titles).toEqual(expect.arrayContaining(['Unsaved Task', 'Saved Task']));
});
