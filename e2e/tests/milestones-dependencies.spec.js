import { test, expect } from '@playwright/test';

const monday = (weeksAhead) => {
  const date = new Date();
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + weeksAhead * 7);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
};

const task = (id, title, weeksAhead, position, fields) => ({
  id, title, startDate: monday(weeksAhead), duration: 2, color: 'blue', teamId: null, laneId: null, position, ...fields,
});

const openProject = async (page, tasks) => {
  await page.goto('/');
  await page.evaluate((data) => {
    localStorage.setItem('planner_project_e2e-milestones', JSON.stringify(data));
    localStorage.setItem('planner_projects_list', JSON.stringify([{ id: data.id, title: data.title, lastModified: new Date().toISOString() }]));
  }, { id: 'e2e-milestones', title: 'Milestones', teams: [], tasks, viewStartDate: monday(0), weeksShown: 12 });
  await page.goto('/project/e2e-milestones');
  await page.waitForSelector('[data-testid="add-task-null"]');
};

const bar = (page, id) => page.locator(`[data-task-id="${id}"]`);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('planner_project_e2e-milestones')).tasks);

test('should_show_a_milestone_as_a_diamond_that_cannot_be_resized', async ({ page }) => {
  await openProject(page, [task('a', 'Launch', 1, 0, { duration: 3 })]);
  await bar(page, 'a').click();

  await page.getByTestId('milestone-toggle').check();

  await expect(bar(page, 'a').getByTestId('milestone')).toBeVisible();
  await expect(bar(page, 'a').locator('.cursor-ew-resize')).toHaveCount(0);
  await expect.poll(async () => (await stored(page))[0]).toMatchObject({ milestone: true, duration: 1 });

  // Where the right resize handle of a bar is, the milestone only moves
  const box = await bar(page, 'a').boundingBox();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 3, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await bar(page, 'a').boundingBox()).x).toBeGreaterThan(box.x + box.width);
  expect((await bar(page, 'a').boundingBox()).width).toBeCloseTo(box.width, 0);

  await page.reload();
  await expect(bar(page, 'a').getByTestId('milestone')).toBeVisible();
});

test('should_show_an_arrow_and_a_conflict_until_it_is_solved', async ({ page }) => {
  await openProject(page, [task('a', 'Design', 0, 0), task('b', 'Build', 3, 1)]);
  await bar(page, 'b').click();

  await page.getByTestId('add-predecessor').selectOption('a');

  const line = page.getByTestId('dependency-line');
  await expect(line).toHaveAttribute('data-conflict', 'false');
  await expect(page.getByTestId('dependency-conflict')).toHaveCount(0);

  // Two weeks to the left: the successor now starts before the predecessor has ended
  const box = await bar(page, 'b').boundingBox();
  const week = (box.width + 4) / 2;
  const move = async (weeks) => {
    const { x, y, width, height } = await bar(page, 'b').boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + weeks * week, y + height / 2, { steps: 5 });
    await page.mouse.up();
  };
  await move(-2);
  await expect(line).toHaveAttribute('data-conflict', 'true');
  await expect(page.getByTestId('dependency-conflict')).toContainText('Beginnt, bevor „Design“ endet');

  await page.click('[data-testid="undo-btn"]');
  await expect(line).toHaveAttribute('data-conflict', 'false');
  await expect(page.getByTestId('dependency-conflict')).toHaveCount(0);
});

test('should_not_offer_a_predecessor_that_would_close_a_cycle', async ({ page }) => {
  await openProject(page, [
    task('a', 'First', 0, 0),
    task('b', 'Second', 2, 1, { dependsOn: ['a'] }),
    task('c', 'Third', 4, 2, { dependsOn: ['b'] }),
    task('d', 'Other', 0, 3),
  ]);
  await bar(page, 'a').click();

  await expect(page.getByTestId('add-predecessor').locator('option:not([disabled])')).toHaveText(['Other']);
  await expect(page.getByTestId('successors')).toContainText('Second');

  await page.getByTestId('successors').getByRole('button', { name: 'Second' }).click();
  await expect(page.getByTestId('task-title-input')).toHaveValue('Second');
});

test('should_undo_a_new_predecessor', async ({ page }) => {
  await openProject(page, [task('a', 'Design', 0, 0), task('b', 'Build', 3, 1)]);
  await bar(page, 'b').click();
  await page.getByTestId('add-predecessor').selectOption('a');
  await expect(page.getByTestId('dependency-line')).toHaveCount(1);

  await page.click('[data-testid="undo-btn"]');

  await expect(page.getByTestId('dependency-line')).toHaveCount(0);
  await expect(page.getByTestId('predecessors').getByRole('button')).toHaveCount(0);
});
