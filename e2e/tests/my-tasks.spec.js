import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

async function createProjectTaskWithTodo(page) {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', 'Project Task');
  await page.keyboard.press('Enter');
  await page.locator('[data-task-id]').first().click();
  await page.getByTestId('todo-add-input').fill('Sub step');
  await page.getByTestId('todo-add-input').press('Enter');
  await page.waitForFunction(() => localStorage.getItem('planner_project_e2e-test').includes('Sub step'));
}

async function quickAdd(page, title) {
  await page.getByTestId('quick-add-title').fill(title);
  await page.getByTestId('quick-add-submit').click();
}

const row = (page, title) => page.getByTestId('my-task-row').filter({ hasText: title });

test('should_show_project_and_personal_tasks_and_write_edits_back_to_the_project', async ({ page }) => {
  // Arrange
  await setupProject(page);
  await createProjectTaskWithTodo(page);
  await page.click('[data-testid="my-tasks-btn"]');
  await quickAdd(page, 'Private Task');
  await expect(row(page, 'Private Task')).toBeVisible();
  await expect(row(page, 'Project Task')).toContainText('Test Project');

  // Act
  await row(page, 'Project Task').getByTestId('row-toggle').click();
  await row(page, 'Project Task').getByRole('checkbox').click();
  await expect(row(page, 'Project Task')).toContainText('1 von 1');
  await page.waitForFunction(() => localStorage.getItem('planner_project_e2e-test').includes('"status":"done"'));
  await page.goto('/project/e2e-test');

  // Assert
  await expect(page.getByTestId('task-bar-progress')).toHaveText('1/1');
  await page.click('[data-testid="history-btn"]');
  await expect(page.getByTestId('history-entry').first()).toContainText('Sub step');
});

test('should_keep_personal_task_and_grouping_when_page_reloaded', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('landing-my-tasks').click();
  await expect(page.getByTestId('my-tasks-empty')).toBeVisible();
  await quickAdd(page, 'Taxes');
  await page.getByTestId('quick-date-today').click();
  await page.getByTestId('grouping-project').click();
  await page.waitForFunction(() => /"dueDate":"\d{4}/.test(localStorage.getItem('planner_personal_tasks')));

  await page.reload();

  await expect(page.getByTestId('grouping-project')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 'Taxes').getByTestId('row-due')).toHaveText('Heute');
});

test('should_create_project_task_from_overview_with_chosen_due_date', async ({ page }) => {
  await setupProject(page);
  await page.goto('/tasks');
  await page.getByTestId('quick-add-project').selectOption('local:e2e-test');
  await page.getByTestId('quick-add-due').fill('2030-03-13');
  await quickAdd(page, 'Planned Task');
  await expect(page.getByTestId('open-in-schedule')).toBeVisible();

  const task = await page.evaluate(() => JSON.parse(localStorage.getItem('planner_project_e2e-test')).tasks[0]);

  expect(task).toMatchObject({ title: 'Planned Task', duration: 1, dueDate: '2030-03-13', teamId: null });
  expect(await page.evaluate(iso => new Date(iso).getDate(), task.startDate)).toBe(11);
});

test('should_delete_personal_task_after_confirmation', async ({ page }) => {
  await page.goto('/tasks');
  await quickAdd(page, 'Old Task');

  await page.getByTestId('delete-personal-btn').click();
  await page.getByTestId('confirm-delete-btn').click();

  await expect(page.getByTestId('my-tasks-empty')).toBeVisible();
});
