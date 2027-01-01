import { expect } from '@playwright/test';

export const PASSWORD = 'e2e-Password-123';

export const uniqueEmail = (label) =>
  `e2e-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

// The tests create more accounts and sign-ins per minute than one address may.
// The stack is reached through the gateway of Docker, which counts as a proxy
export const randomClient = () => ({
  'x-forwarded-for': `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`,
});

export const openSignIn = async (page) => {
  await page.context().setExtraHTTPHeaders(randomClient());
  await page.goto('/');
  await page.click('[data-testid="landing-sign-in-btn"]');
};

export const register = async (page, email, displayName) => {
  await openSignIn(page);
  await page.click('[data-testid="auth-create-account-btn"]');
  await page.fill('[data-testid="auth-email-input"]', email);
  await page.fill('[data-testid="auth-display-name-input"]', displayName);
  await page.fill('[data-testid="auth-password-input"]', PASSWORD);
  await page.fill('[data-testid="auth-password-confirm-input"]', PASSWORD);
  await page.click('[data-testid="auth-register-btn"]');
  await expect(page.locator('[data-testid="dashboard-new-project"]')).toBeVisible();
};

export const login = async (page, email) => {
  await openSignIn(page);
  await page.fill('[data-testid="auth-email-input"]', email);
  await page.fill('[data-testid="auth-password-input"]', PASSWORD);
  await page.click('[data-testid="auth-login-btn"]');
  await expect(page.locator('[data-testid="dashboard-new-project"]')).toBeVisible();
};

export const createCloudProject = async (page, title) => {
  await page.click('[data-testid="dashboard-new-project"]');
  await page.click('[data-testid="new-project-cloud"]');
  await page.waitForURL(/\/project\//);
  // The project is read-only until it has finished loading
  await expect(page.locator('[data-testid="add-team-btn"]')).toBeVisible({ timeout: 15000 });
  await page.click('[data-testid="project-title"]');
  await page.fill('[data-testid="project-title-input"]', title);
  // The title is saved 500 ms after the last input; until then others see the default one
  const saved = page.waitForResponse((response) => response.ok()
    && response.request().method() === 'PATCH'
    && response.url().includes('/api/v1/projects/')
    && response.request().postData()?.includes(title));
  await page.keyboard.press('Enter');
  await saved;
  await expect(page.locator('[data-testid="project-title"]')).toHaveText(title);
};
