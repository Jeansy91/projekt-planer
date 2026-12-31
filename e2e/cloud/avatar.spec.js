import { test, expect } from '@playwright/test';
import { register, createCloudProject, uniqueEmail } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkIQAAAABJRU5ErkJggg==',
  'base64',
);
// A decoded picture has a size; a broken or blocked one has none
const loaded = (image) => image.evaluate((img) => img.complete && img.naturalWidth > 0);

test('should_show_a_profile_picture_to_other_members_until_it_is_removed', async ({ browser }) => {
  test.setTimeout(120000);

  // Arrange
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const memberEmail = uniqueEmail('member');
  const title = `Pictures ${Date.now()}`;
  await test.step('register member', () => register(member, memberEmail, 'Member'));
  await test.step('register owner', () => register(owner, uniqueEmail('owner'), 'Owner'));
  await test.step('share a project', async () => {
    await createCloudProject(owner, title);
    await owner.locator('[data-testid="share-btn"]:visible').click();
    await owner.fill('[data-testid="share-email-input"]', memberEmail);
    await owner.click('[data-testid="share-invite-btn"]');
    await expect(owner.locator('[data-testid="share-modal"]')).toContainText(memberEmail);
  });
  const projectUrl = owner.url();
  const picture = () => member.locator('[data-testid="share-modal"] img');
  const openShareList = async () => {
    // The title is saved 500 ms after the last input, so a first load can be early
    await expect(async () => {
      await member.goto(projectUrl);
      await expect(member.locator('[data-testid="project-title"]')).toHaveText(title, { timeout: 5000 });
    }).toPass({ timeout: 20000 });
    await member.locator('[data-testid="share-btn"]:visible').click();
    await expect(member.locator('[data-testid="share-modal"]')).toContainText(memberEmail);
  };

  // The member opens the project before the owner leaves it: the title is saved
  // 500 ms after the last input, and a page load before that would drop it
  await test.step('member sees the initials', async () => {
    await openShareList();
    await expect(picture()).toHaveCount(0);
  });

  // Act
  await test.step('owner uploads a picture in the settings', async () => {
    await owner.goto('/settings');
    await owner.locator('input[type="file"]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    const own = owner.locator('section img').first();
    await expect(own).toHaveAttribute('src', /\/avatars\/v1\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/);
    await expect.poll(() => loaded(own)).toBe(true);
  });

  // Assert
  await test.step('member sees it', async () => {
    await openShareList();
    await expect(picture()).toHaveAttribute('src', /\/avatars\/v1\//);
    await expect.poll(() => loaded(picture())).toBe(true);
  });

  await test.step('owner removes it', async () => {
    await owner.getByRole('button', { name: 'Bild entfernen' }).click();
    await expect(owner.getByRole('button', { name: 'Bild entfernen' })).toBeHidden();
  });

  await test.step('member sees the initials again', async () => {
    await openShareList();
    await expect(picture()).toHaveCount(0);
  });

  await ownerContext.close();
  await memberContext.close();
});
