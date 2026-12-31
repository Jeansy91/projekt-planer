import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const monday = (weeksAhead) => {
  const date = new Date();
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + weeksAhead * 7);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
};

const task = (id, title, weeksAhead) => ({ id, title, startDate: monday(weeksAhead), duration: 2, color: 'blue', teamId: null, laneId: null, position: 0 });

const openProject = async (page, tasks) => {
  await page.addInitScript(() => { window.print = () => { window.printCalls = (window.printCalls ?? 0) + 1; }; });
  await page.goto('/');
  await page.evaluate((data) => {
    localStorage.setItem('planner_project_e2e-export', JSON.stringify(data));
    localStorage.setItem('planner_projects_list', JSON.stringify([{ id: data.id, title: data.title, lastModified: new Date().toISOString() }]));
  }, { id: 'e2e-export', title: 'Export Project', teams: [], tasks, viewStartDate: monday(0), weeksShown: 8 });
  await page.goto('/project/e2e-export');
  await page.waitForSelector('[data-testid="add-task-null"]');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
};

const download = async (page, option) => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(option).click()]);
  return { name: file.suggestedFilename(), content: await readFile(await file.path(), 'utf8') };
};

const tasks = [task('a', 'Visible Task', 0), task('b', 'Far Away Task', 40)];

test('should_open_the_export_dialog_and_close_it', async ({ page }) => {
  await openProject(page, tasks);

  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('export-dialog')).toBeHidden();
});

test('should_offer_only_json_for_a_project_without_tasks', async ({ page }) => {
  await openProject(page, []);

  await expect(page.getByTestId('export-pdf')).toBeDisabled();
  await expect(page.getByTestId('export-csv')).toBeDisabled();
  await expect(page.getByTestId('export-json')).toBeEnabled();
});

test('should_download_the_tasks_as_csv', async ({ page }) => {
  await openProject(page, tasks);

  const { name, content } = await download(page, 'export-csv');

  expect(name).toBe('export-project-export.csv');
  expect(content.startsWith('\uFEFFTeam;Lane;Titel;')).toBe(true);
  expect(content).toContain(';Visible Task;');
  expect(content).toContain(';Far Away Task;');
});

test('should_still_download_json', async ({ page }) => {
  await openProject(page, tasks);

  const { name, content } = await download(page, 'export-json');

  expect(name).toBe('export-project-export.json');
  expect(JSON.parse(content).tasks.map(exported => exported.title)).toEqual(['Visible Task', 'Far Away Task']);
});

test('should_print_the_whole_project_instead_of_the_app', async ({ page }) => {
  await openProject(page, tasks);

  await page.getByTestId('export-pdf').click();
  await page.waitForFunction(() => window.printCalls === 1);
  await expect(page.locator('[data-print-plan]')).toBeHidden();

  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('[data-print-plan]')).toBeVisible();
  await expect(page.locator('[data-print-plan]').getByText('Far Away Task')).toBeVisible();
  await expect(page.getByTestId('calendar-grid')).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('[data-print-plan]')).toHaveCount(0);
});
