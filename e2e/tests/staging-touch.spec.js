import { test, expect } from '@playwright/test';
import { setupProject } from '../helpers';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 600 } });

// -- Helpers (file-local) -----------------------------------------------------

async function createStagingTask(page) {
  await setupProject(page);
  await page.click('[data-testid="add-team-btn"]');
  await page.fill('[data-testid="add-team-input"]', 'Touch Team');
  await page.click('[data-testid="viewmode-swimlane"]');
  await page.click('[data-testid="add-team-submit"]');
  const team = page.locator('[data-team-id]').filter({ hasText: 'Touch Team' });
  const teamId = await team.getAttribute('data-team-id');
  await page.click(`[data-testid="add-lane-${teamId}"]`);
  await page.fill('[data-testid="lane-name-input"]', 'Max');
  await page.keyboard.press('Enter');
  await page.click(`[data-testid="add-task-${teamId}"]`);
  await page.fill('[data-testid="task-name-input"]', 'Staged');
  await page.keyboard.press('Enter');
  const staged = team.locator('[data-staging-row] [data-task-id]');
  await expect(staged).toBeVisible();
  return { team, staged, lane: team.locator('[data-lane-id]') };
}

const center = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// Input goes through the browser, so hit testing, scrolling and the events
// following a touch behave as on a real touch screen.
async function touchDrag(page, from, to, endType = 'touchEnd') {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [from]);
  for (let step = 1; step <= 10; step++) {
    await send('touchMove', [{ x: from.x + (to.x - from.x) * step / 10, y: from.y + (to.y - from.y) * step / 10 }]);
  }
  await send(endType, []);
  await cdp.detach();
}

// Seeded instead of typed in, so the task stands still: the details panel stays
// closed. The task starts four weeks in, because drags in these tests go
// leftwards: a rightward one can trigger the browser's swipe-back navigation.
async function seedTask(page) {
  await page.goto('/');
  await page.evaluate(() => {
    const day = 24 * 60 * 60 * 1000;
    const tasks = [{ id: 'dragged', title: 'Dragged', teamId: null, color: 'blue', duration: 2, position: 0, startDate: new Date().toISOString() }];
    localStorage.setItem('planner_project_e2e-test', JSON.stringify(
      { id: 'e2e-test', title: 'Test Project', teams: [], tasks, viewStartDate: new Date(Date.now() - 28 * day).toISOString(), weeksShown: 12 }));
  });
  await page.goto('/project/e2e-test');
  const task = page.locator('[data-task-id]');
  await expect(task).toBeVisible();
  // Bars must not still be sliding into place when a finger is put on them
  await page.addStyleTag({ content: '[data-task-id] { transition: none !important; }' });
  return task;
}

const weekLabels = (page) => page.locator('[data-testid="calendar-header"]').textContent();

const storedTask = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('planner_project_e2e-test')).tasks[0]);

// -- Tests --------------------------------------------------------------------

test('should_move_staged_task_into_lane_by_touch', async ({ page }) => {
  const { staged, lane } = await createStagingTask(page);
  const laneId = await lane.getAttribute('data-lane-id');

  const from = await center(staged);
  await touchDrag(page, from, { x: from.x, y: (await center(lane)).y });

  await expect(lane.locator('[data-task-id]')).toHaveCount(1);
  await expect(staged).toHaveCount(0);
  await expect.poll(async () => (await storedTask(page)).laneId).toBe(laneId);
  // The drag has ended: the next touch elsewhere must not move the task again
  await touchDrag(page, { x: from.x, y: from.y + 80 }, { x: from.x, y: from.y + 40 });
  await expect(lane.locator('[data-task-id]')).toHaveAttribute('aria-selected', 'false');
});

test('should_resize_staged_task_by_touch', async ({ page }) => {
  const { staged } = await createStagingTask(page);
  await expect.poll(async () => (await storedTask(page))?.duration).toBeGreaterThan(0);
  const { duration } = await storedTask(page);

  const box = await staged.boundingBox();
  const from = { x: box.x + box.width - 4, y: box.y + box.height / 2 };
  await touchDrag(page, from, { x: from.x + 150, y: from.y });

  await expect.poll(async () => (await storedTask(page)).duration).toBeGreaterThan(duration);
});

test('should_select_staged_task_on_tap', async ({ page }) => {
  const { staged } = await createStagingTask(page);
  await page.touchscreen.tap(5, 5);
  await expect(staged).toHaveAttribute('aria-selected', 'false');

  const { x, y } = await center(staged);
  await page.touchscreen.tap(x, y);

  await expect(staged).toHaveAttribute('aria-selected', 'true');
});

test('should_scroll_when_swiping_outside_of_tasks', async ({ page }) => {
  await createStagingTask(page);
  const addButton = page.locator('[data-testid="add-task-null"]');
  const before = (await addButton.boundingBox()).y;

  await touchDrag(page, { x: 500, y: 500 }, { x: 500, y: 250 });

  await expect.poll(async () => (await addButton.boundingBox()).y).toBeLessThan(before);
});

test('should_keep_the_weeks_still_while_a_task_is_dragged_by_touch', async ({ page }) => {
  const task = await seedTask(page);
  const { startDate } = await storedTask(page);
  const weeks = await weekLabels(page);

  const from = await center(task);
  await touchDrag(page, from, { x: from.x - 250, y: from.y });

  await expect.poll(async () => (await storedTask(page)).startDate < startDate).toBe(true);
  expect(await weekLabels(page)).toBe(weeks);
});

test('should_swipe_weeks_on_the_empty_grid_after_a_task_was_dragged_into_a_lane', async ({ page }) => {
  const { staged, lane } = await createStagingTask(page);
  const from = await center(staged);
  await touchDrag(page, from, { x: from.x, y: (await center(lane)).y });
  await expect(lane.locator('[data-task-id]')).toHaveCount(1);
  const weeks = await weekLabels(page);

  await touchDrag(page, { x: 500, y: 500 }, { x: 200, y: 500 });

  await expect.poll(() => weekLabels(page)).not.toBe(weeks);
});

test('should_not_move_a_task_when_the_touch_is_cancelled', async ({ page }) => {
  const task = await seedTask(page);
  const { startDate } = await storedTask(page);
  const before = await task.boundingBox();

  const from = await center(task);
  await touchDrag(page, from, { x: from.x - 250, y: from.y }, 'touchCancel');

  await expect.poll(async () => (await task.boundingBox()).x).toBe(before.x);
  // Longer than the save debounce
  await page.waitForTimeout(800);
  expect((await storedTask(page)).startDate).toBe(startDate);
});

test('should_zoom_by_pinching_on_the_empty_grid', async ({ page }) => {
  await setupProject(page);
  const zoom = page.locator('[data-testid="zoom-btn"]');
  await expect(zoom).toContainText('12');

  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const fingers = (gap) => [{ x: 500 - gap, y: 450, id: 1 }, { x: 500 + gap, y: 450, id: 2 }];
  await send('touchStart', fingers(150));
  for (let gap = 140; gap >= 40; gap -= 20) await send('touchMove', fingers(gap));
  await send('touchEnd', []);

  await expect(zoom).not.toContainText('12');
});

// A swipe that starts vertically is never claimed by the app, so the browser
// must not turn its sideways part into "back"
test('should_stay_in_the_project_when_a_swipe_turns_rightwards', async ({ page }) => {
  await setupProject(page);
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

  await send('touchStart', [{ x: 100, y: 450 }]);
  for (let step = 1; step <= 6; step++) await send('touchMove', [{ x: 100, y: 450 - step * 5 }]);
  for (let step = 1; step <= 6; step++) await send('touchMove', [{ x: 100 + step * 60, y: 420 }]);
  await send('touchEnd', []);

  // Longer than a back navigation takes
  await page.waitForTimeout(800);
  expect(page.url()).toContain('/project/');
});

test('should_zoom_by_pinching_with_the_first_finger_on_a_task', async ({ page }) => {
  const task = await seedTask(page);
  const zoom = page.locator('[data-testid="zoom-btn"]');
  await expect(zoom).toContainText('12');

  const { x, y } = await center(task);
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const fingers = (gap) => [{ x, y, id: 1 }, { x: x + gap, y, id: 2 }];
  await send('touchStart', [fingers(300)[0]]);
  await send('touchStart', fingers(300));
  for (let gap = 280; gap >= 80; gap -= 40) await send('touchMove', fingers(gap));
  await send('touchEnd', []);

  await expect(zoom).not.toContainText('12');
});
