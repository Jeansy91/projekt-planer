import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

const addTask = async (page, name) => {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', name);
  await page.keyboard.press('Enter');
};

test('should_not_recreate_a_project_deleted_in_another_tab', async ({ page, context }) => {
  await setupProject(page);
  await addTask(page, 'Before Delete');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('planner_project_e2e-test'))).toContain('Before Delete');

  const other = await context.newPage();
  await other.goto('/');
  await other.click('[data-testid="landing-open-project"]');
  await other.locator('[data-testid="delete-project-e2e-test"]').click({ force: true });
  await other.click('[data-testid="confirm-delete-btn"]');
  await expect(other.locator('[data-testid="delete-project-e2e-test"]')).toHaveCount(0);

  await addTask(page, 'After Delete');

  await expect(page.getByTestId('save-error')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('planner_project_e2e-test'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('planner_projects_list'))).toBe('[]');
});
