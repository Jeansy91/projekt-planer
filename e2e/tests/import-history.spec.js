import { test, expect } from '@playwright/test';

const imported = {
  projectTitle: 'Imported',
  teams: [],
  tasks: [],
  history: [{
    id: 'entry-1', timestamp: '2026-01-05T10:00:00.000Z', userId: null, action: 'created',
    entityType: 'task', entityId: 'task-1', entityName: 'From The File', changes: {},
  }],
};

const storedHistory = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('projekt-planer');
  // Reading must not create the database before the app does
  open.onupgradeneeded = () => open.transaction.abort();
  open.onerror = () => (open.error.name === 'AbortError' ? resolve([]) : reject(open.error));
  open.onsuccess = () => {
    const db = open.result;
    const req = db.transaction('history').objectStore('history').get(location.pathname.split('/').pop());
    req.onsuccess = () => { db.close(); resolve((req.result ?? []).map(e => e.id)); };
    req.onerror = () => reject(req.error);
  };
}));

test('should_keep_the_history_of_an_imported_file_after_reload', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(imported)),
  });
  await page.waitForURL(/\/project\//);
  await expect.poll(() => storedHistory(page)).toEqual(['entry-1']);

  await page.reload();
  await page.click('[data-testid="history-btn"]');

  await expect(page.getByText('From The File')).toBeVisible();
});
