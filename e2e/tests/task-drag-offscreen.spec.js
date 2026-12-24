import { test, expect } from '@playwright/test';

// A Task two years back has an empty row above the visible ones
const setup = async (page) => {
  await page.goto('/');
  await page.evaluate(() => {
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const past = new Date(monday);
    past.setDate(past.getDate() - 104 * 7);
    const task = (title, start, position) => ({ id: title, title, teamId: null, laneId: null, startDate: start.toISOString(), duration: 2, position });
    const data = {
      id: 'e2e-test', title: 'Test Project', teams: [], viewStartDate: monday.toISOString(), weeksShown: 12,
      tasks: [task('Past', past, 0), task('First', monday, 1), task('Second', monday, 2), task('Third', monday, 3)],
    };
    localStorage.setItem('planner_project_e2e-test', JSON.stringify(data));
    localStorage.setItem('planner_projects_list', JSON.stringify([{ id: data.id, title: data.title, lastModified: new Date().toISOString() }]));
  });
  await page.goto('/project/e2e-test');
  await page.waitForSelector('[data-task-id="Third"]');
};

const storedOrder = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('planner_project_e2e-test'))
  .tasks.slice().sort((a, b) => a.position - b.position).map(t => t.title));

test('should_drop_between_the_visible_tasks_when_one_is_outside_the_weeks', async ({ page }) => {
  await setup(page);
  await expect(page.locator('[data-task-id="Past"]')).toHaveCount(0);
  const bar = (title) => page.locator(`[data-task-id="${title}"]`);
  const second = await bar('Second').boundingBox();
  const third = await bar('Third').boundingBox();

  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width / 2, second.y + second.height / 4, { steps: 10 });

  // The preview already shows the row the Task is dropped in
  await expect.poll(async () => (await bar('Third').boundingBox()).y).toBeCloseTo(second.y, 0);
  await page.mouse.up();

  await expect.poll(() => storedOrder(page)).toEqual(['Past', 'First', 'Third', 'Second']);
  expect((await bar('Third').boundingBox()).y).toBeCloseTo(second.y, 0);
});
