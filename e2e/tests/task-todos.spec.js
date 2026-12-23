import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

async function createAndSelectTask(page, title) {
  await page.click('[data-testid="add-task-null"]');
  await page.fill('[data-testid="task-name-input"]', title);
  await page.keyboard.press('Enter');
  await page.locator('[data-task-id]').first().click();
}

async function addTodo(page, title) {
  const input = page.getByTestId('todo-add-input');
  await input.fill(title);
  await input.press('Enter');
}

test('should_keep_todos_and_progress_when_page_reloaded', async ({ page }) => {
  // Arrange
  await setupProject(page);
  await createAndSelectTask(page, 'Todo Task');

  // Act
  await addTodo(page, 'First');
  await expect(page.getByTestId('todo-add-input')).toBeFocused();
  await addTodo(page, 'Second');
  await addTodo(page, 'Third');
  await page.getByRole('checkbox').first().click();

  // Assert
  await expect(page.getByTestId('task-progress')).toContainText('1 von 3');
  await expect(page.getByTestId('task-bar-progress')).toHaveText('1/3');
  await page.waitForFunction(() => localStorage.getItem('planner_project_e2e-test').includes('"status":"done"'));
  await page.reload();
  await page.locator('[data-task-id]').first().click();
  await expect(page.getByTestId('todo-item')).toHaveCount(3);
  await expect(page.getByTestId('task-progress')).toContainText('1 von 3');
});

test('should_undo_one_todo_action_at_a_time', async ({ page }) => {
  // Arrange
  await setupProject(page);
  await createAndSelectTask(page, 'Undo Task');
  await addTodo(page, 'First');
  await addTodo(page, 'Second');
  await page.getByRole('checkbox').first().click();
  await expect(page.getByTestId('task-bar-progress')).toHaveText('1/2');

  // Act and Assert
  await page.click('[data-testid="undo-btn"]');
  await expect(page.getByTestId('task-bar-progress')).toHaveText('0/2');
  await page.click('[data-testid="undo-btn"]');
  await expect(page.getByTestId('todo-item')).toHaveCount(1);
});

test('should_mark_task_without_todos_as_done', async ({ page }) => {
  await setupProject(page);
  await createAndSelectTask(page, 'Simple Task');

  await page.click('[data-testid="task-done-toggle"]');

  await expect(page.getByTestId('task-done-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-task-id] [aria-label="Erledigt"]')).toBeVisible();
});
