import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

// -- Helpers (file-local) -----------------------------------------------------

const readStoredHistory = (page, projectId) => page.evaluate((id) => new Promise((resolve, reject) => {
  const open = indexedDB.open('projekt-planer');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const req = db.transaction('history').objectStore('history').get(id);
    req.onsuccess = () => { db.close(); resolve(req.result ?? null); };
    req.onerror = () => reject(req.error);
  };
}), projectId);

async function createProjectWithHistory(page) {
  await setupProject(page);
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', 'Tracked Task');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await readStoredHistory(page, 'e2e-test'))?.length ?? 0).toBeGreaterThan(0);
}

async function deleteFromOpenDialog(page) {
  await page.click('[data-testid="landing-open-project"]');
  await page.locator('[data-testid="delete-project-e2e-test"]').click({ force: true });
  await page.click('[data-testid="confirm-delete-btn"]');
  await expect(page.locator('[data-testid="delete-project-e2e-test"]')).toHaveCount(0);
}

// -- Tests --------------------------------------------------------------------

test('should_remove_stored_history_when_project_deleted', async ({ page }) => {
  await createProjectWithHistory(page);
  await page.goto('/');

  await deleteFromOpenDialog(page);

  await expect.poll(() => readStoredHistory(page, 'e2e-test')).toBeNull();
});

test('should_not_restore_history_when_deleted_right_after_editing', async ({ page }) => {
  await createProjectWithHistory(page);
  // Leave without a page load, so that a pending auto-save of the editor would still be alive
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', 'Last Second Task');
  await page.keyboard.press('Enter');
  await page.evaluate(() => {
    window.history.pushState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

  await deleteFromOpenDialog(page);
  // Longer than the auto-save debounce
  await page.waitForTimeout(1000);

  expect(await readStoredHistory(page, 'e2e-test')).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('planner_project_e2e-test'))).toBeNull();
});
