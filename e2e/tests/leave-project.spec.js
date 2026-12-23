import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

// -- Helpers (file-local) -----------------------------------------------------

const addTask = async (page, name) => {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', name);
  await page.keyboard.press('Enter');
};

const goHome = (page) => page.getByRole('button', { name: 'Zur Startseite' }).click();

// -- Tests --------------------------------------------------------------------

test('should_keep_a_task_added_right_before_leaving', async ({ page }) => {
  await setupProject(page);
  // Let the save that follows opening the project pass first
  await page.waitForTimeout(800);

  await addTask(page, 'Added Before Leaving');
  await goHome(page);

  await page.click('[data-testid="landing-open-project"]');
  await page.getByText('Test Project').click();
  await expect(page.locator('[data-task-id]').filter({ hasText: 'Added Before Leaving' })).toBeVisible();
});

test('should_list_a_new_project_with_its_new_name_right_after_leaving', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="landing-new-project"]');
  await page.click('[data-testid="new-project-local"]');
  await addTask(page, 'First Task');
  await page.click('[data-testid="project-title"]');
  await page.fill('[data-testid="project-title-input"]', 'Renamed Before Leaving');
  await page.keyboard.press('Enter');
  await goHome(page);

  await page.click('[data-testid="landing-open-project"]');
  await expect(page.getByText('Renamed Before Leaving')).toBeVisible();
});

test('should_not_bring_back_a_project_deleted_right_after_leaving', async ({ page }) => {
  await setupProject(page);
  await addTask(page, 'Pending Task');
  await goHome(page);

  await page.click('[data-testid="landing-open-project"]');
  await page.locator('[data-testid="delete-project-e2e-test"]').click({ force: true });
  await page.click('[data-testid="confirm-delete-btn"]');
  // Longer than the save debounce
  await page.waitForTimeout(1500);

  expect(await page.evaluate(() => localStorage.getItem('planner_project_e2e-test'))).toBeNull();
});

test('should_keep_the_history_of_a_rename_made_right_before_leaving', async ({ page }) => {
  await setupProject(page);
  await page.waitForTimeout(800);

  await page.click('[data-testid="project-title"]');
  await page.fill('[data-testid="project-title-input"]', 'Renamed Before Leaving');
  await page.keyboard.press('Enter');
  // The state is saved after 500ms, the history entry would follow after 800ms
  await goHome(page);

  await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('projekt-planer');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction('history').objectStore('history').get('e2e-test');
      req.onsuccess = () => { db.close(); resolve((req.result ?? []).map(e => e.entityName)); };
      req.onerror = () => reject(req.error);
    };
  }))).toEqual(['Renamed Before Leaving']);
});
