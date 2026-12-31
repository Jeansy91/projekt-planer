import { test, expect } from '@playwright/test';

// A project with an overdue task and a todo due today, and a personal task due tomorrow
const seed = async (page) => {
  await page.goto('/');
  await page.evaluate(() => {
    const key = (offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return new Intl.DateTimeFormat('sv-SE').format(date);
    };
    const task = { id: 't1', title: 'Report', startDate: new Date().toISOString(), duration: 1, teamId: null, dueDate: key(-3), todos: [{ id: 'd1', title: 'Draft', status: 'open', dueDate: key(0) }] };
    localStorage.setItem('planner_project_e2e-test', JSON.stringify({ id: 'e2e-test', title: 'Test Project', teams: [], tasks: [task] }));
    localStorage.setItem('planner_projects_list', JSON.stringify([{ id: 'e2e-test', title: 'Test Project', lastModified: new Date().toISOString() }]));
    localStorage.setItem('planner_personal_tasks', JSON.stringify([{ id: 'p1', title: 'Taxes', dueDate: key(1), done: false, todos: [] }]));
  });
};

test('should_list_upcoming_dates_and_open_their_project', async ({ page }) => {
  // Arrange
  await seed(page);
  await page.goto('/tasks');
  const bell = page.getByTestId('notification-bell');
  await expect(page.getByTestId('notification-badge')).toHaveText('3');

  // Act
  await bell.click();

  // Assert
  const entries = page.getByTestId('notification-entry');
  await expect(entries).toHaveText([/Report › Draft.*Test Project/, /Taxes.*Persönlich/, /Report.*Test Project/]);
  await entries.first().click();
  await expect(page).toHaveURL(/\/project\/e2e-test$/);
  await expect(page.getByTestId('notification-panel')).toBeHidden();
  await expect(bell).toBeVisible();
});

test('should_fit_the_project_header_and_panel_on_a_narrow_screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seed(page);
  await page.goto('/project/e2e-test');

  await page.getByTestId('notification-bell').click();

  const panel = await page.getByTestId('notification-panel').boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(360);
  expect(panel.y + panel.height).toBeLessThanOrEqual(640);
  const language = await page.getByTestId('language-toggle').boundingBox();
  expect(language.x + language.width).toBeLessThanOrEqual(360);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('notification-bell')).toBeFocused();
});
