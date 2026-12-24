import { test, expect } from '@playwright/test';

// Monday, 28 December 2026, as written in Berlin
const STORED = '2026-12-27T23:00:00.000Z';
const project = {
  title: 'From Berlin', teams: [],
  tasks: [{ id: 't1', title: 'Kickoff', teamId: null, startDate: STORED, duration: 1, color: 'blue', position: 0 }],
};

test.use({ timezoneId: 'America/New_York', locale: 'de-DE' });

test('should_show_the_week_of_the_writer_and_leave_the_file_alone', async ({ page }) => {
  await page.addInitScript(() => {
    window.showOpenFilePicker = async () => {
      const root = await navigator.storage.getDirectory();
      return [await root.getFileHandle('plan.json')];
    };
  });
  await page.goto('/');
  const content = JSON.stringify(project);
  await page.evaluate(async (text) => {
    const root = await navigator.storage.getDirectory();
    const writable = await (await root.getFileHandle('plan.json', { create: true })).createWritable();
    await writable.write(text);
    await writable.close();
  }, content);

  await page.click('[data-testid="landing-open-project"]');
  await page.click('[data-testid="open-project-file"]');
  await page.locator('[data-task-id]').filter({ hasText: 'Kickoff' }).click();

  await expect(page.getByText('28.12.2026')).toBeVisible();
  await expect(page.getByText('27.12.2026')).toHaveCount(0);
  // Past the debounce of both the file and the history
  await page.waitForTimeout(2000);
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    return (await (await root.getFileHandle('plan.json')).getFile()).text();
  })).toBe(content);
});
