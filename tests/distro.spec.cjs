const { test, expect } = require('@playwright/test');

const base = 'http://127.0.0.1:8080';
const launcher = base + '/index.php/apps/unhosted_web_apps/';

async function signIn(page, user) {
  page.setDefaultTimeout(8_000);
  page.on('pageerror', error => console.error(error));
  page.on('console', message => {
    if (message.type() === 'error') console.error(message.text());
  });
  await page.goto(base + '/index.php/login');
  await page.locator('#user').fill(user);
  await page.locator('#password').fill('local-nextcloud-user');
  await page.locator('#password').press('Enter');
  await expect(page.locator('#user')).toHaveCount(0, { timeout: 30_000 });
  await page.goto(launcher);
}

async function open(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('#unhosted-status')).toHaveText(name + ' is open.', { timeout: 20_000 });
  return page.frameLocator('iframe[title="' + name + '"]');
}

test('all 11 bundled apps open, and notes stay with the signed-in user', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, 'alice');
  const apps = await page.locator('button[data-app-id]').allTextContents();
  expect(apps).toHaveLength(11);
  expect(apps.map(name => name.trim())).not.toContain('Todonna');
  expect(apps.map(name => name.trim())).not.toContain('Hyperdraft');
  for (const name of apps) {
    const app = await open(page, name.trim());
    await expect(app.locator('#root > *').first()).toBeAttached();
  }

  const litewrite = await open(page, 'Litewrite');
  const note = 'A private note from Alice';
  await litewrite.locator('#editor').fill(note);
  await expect(litewrite.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await page.reload();
  await open(page, 'Litewrite');
  await expect(litewrite.locator('#editor')).toHaveValue(note);

  const bob = await browser.newPage();
  await signIn(bob, 'bob');
  const bobLitewrite = await open(bob, 'Litewrite');
  await expect(bobLitewrite.locator('#editor')).not.toHaveValue(note);
  await bob.close();
});

test('Sharesome requires confirmation, then a public link can be opened and revoked', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await signIn(page, 'alice');
  const app = await open(page, 'Sharesome');
  await app.getByRole('button', { name: 'Choose or upload a file' }).click();
  await page.getByLabel('File to upload').setInputFiles({
    name: 'sharesome-test.txt', mimeType: 'text/plain', buffer: Buffer.from('public-link fixture'),
  });
  await page.getByRole('button', { name: 'Upload here' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create public link' }).click();
  const link = await dialog.getByRole('link').getAttribute('href');
  expect(link).toContain('/s/');
  const anonymous = await browser.newPage();
  const publicPage = await anonymous.goto(link);
  expect(publicPage.status()).toBe(200);
  await dialog.getByRole('button', { name: 'Remove public link' }).click();
  await expect(dialog.getByRole('link')).toHaveCount(0);
  const revoked = await anonymous.goto(link);
  expect(revoked.status()).toBe(404);
  await anonymous.close();
});
