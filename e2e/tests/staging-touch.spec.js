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
async function touchDrag(page, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [from]);
  for (let step = 1; step <= 10; step++) {
    await send('touchMove', [{ x: from.x + (to.x - from.x) * step / 10, y: from.y + (to.y - from.y) * step / 10 }]);
  }
  await send('touchEnd', []);
  await cdp.detach();
}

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
