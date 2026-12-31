import { test, expect } from '@playwright/test';
import { register, createCloudProject, uniqueEmail } from './helpers';

test('should_show_the_changes_and_presence_of_the_other_user_in_both_directions', async ({ browser }) => {
  test.setTimeout(120000);

  // Arrange
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const memberEmail = uniqueEmail('member');
  const title = `Live ${Date.now()}`;
  const live = { timeout: 15000 };
  const teamOf = (page, name) => page.locator('[data-team-id]').filter({ hasText: name });
  const activeUser = (page, name) => page.locator(`header [title="${name}"]`);

  await register(member, memberEmail, 'Member');
  await register(owner, uniqueEmail('owner'), 'Owner');
  await createCloudProject(owner, title);
  await owner.locator('[data-testid="share-btn"]:visible').click();
  await owner.fill('[data-testid="share-email-input"]', memberEmail);
  await owner.click('[data-testid="share-invite-btn"]');
  await expect(owner.locator('[data-testid="share-modal"]')).toContainText(memberEmail);
  await owner.click('[data-testid="share-close-btn"]');
  await member.reload();
  await member.getByRole('button', { name: new RegExp(title) }).first().click();
  await expect(member.locator('[data-testid="project-title"]')).toHaveText(title);

  await test.step('both see each other', async () => {
    await expect(activeUser(owner, 'Member')).toBeVisible(live);
    await expect(activeUser(member, 'Owner')).toBeVisible(live);
  });

  await test.step('a team, a lane and a task appear for the other user', async () => {
    await owner.click('[data-testid="add-team-btn"]');
    await owner.fill('[data-testid="add-team-input"]', 'Crew');
    await owner.click('[data-testid="viewmode-swimlane"]');
    await owner.click('[data-testid="add-team-submit"]');
    const teamId = await teamOf(owner, 'Crew').getAttribute('data-team-id');
    await expect(teamOf(member, 'Crew')).toBeVisible(live);

    await owner.click(`[data-testid="add-lane-${teamId}"]`);
    await owner.fill('[data-testid="lane-name-input"]', 'Max');
    await owner.keyboard.press('Enter');
    await expect(member.locator('[data-testid="lane-name"]', { hasText: 'Max' })).toBeVisible(live);

    await member.click(`[data-testid="add-task-${teamId}"]`);
    await member.fill('[data-testid="task-name-input"]', 'From the member');
    await member.keyboard.press('Enter');
    await expect(owner.getByText('From the member').first()).toBeVisible(live);
  });

  await test.step('a renamed team and a deleted one reach the other user', async () => {
    const team = teamOf(owner, 'Crew');
    await team.locator('[data-testid^="team-edit-"]').click();
    await owner.fill('[data-testid="team-detail-name"]', 'Renamed crew');
    await owner.click('[data-testid="team-detail-save"]');
    await expect(teamOf(member, 'Renamed crew')).toBeVisible(live);

    await teamOf(member, 'Renamed crew').locator('[data-testid^="team-delete-"]').click();
    await member.click('[data-testid="confirm-delete-btn"]');
    await expect(teamOf(owner, 'Renamed crew')).toHaveCount(0, live);
    await expect(owner.getByText('From the member')).toHaveCount(0, live);
  });

  await test.step('who leaves the project is no longer listed', async () => {
    await member.click('header button[aria-label="Zur Startseite"]');
    await expect(activeUser(owner, 'Member')).toHaveCount(0, live);
  });

  await ownerContext.close();
  await memberContext.close();
});
