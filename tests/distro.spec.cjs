const { test, expect } = require('@playwright/test');
const { createHash } = require('node:crypto');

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
  const apps = await page.locator('button[data-app-id]').evaluateAll(buttons =>
    buttons.map(button => button.getAttribute('aria-label')),
  );
  expect(apps).toHaveLength(11);
  expect(apps).not.toContain('Todonna');
  expect(apps).not.toContain('Hyperdraft');
  for (const name of apps) {
    const app = await open(page, name);
    await expect(app.locator('#root > *').first()).toBeAttached();
  }
  const lastApp = page.getByRole('button', { name: apps.at(-1), exact: true });
  await expect(lastApp).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'All apps', exact: true }).click();
  await expect(page.locator('#unhosted-frame iframe')).toHaveCount(0);
  await expect(lastApp).toBeFocused();
  await expect(lastApp).toHaveAttribute('aria-pressed', 'false');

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

test('the full Focus app saves and completes a task in the signed-in account', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, 'alice');
  const taskName = 'Plan the next release';
  const focus = await open(page, 'Focus');
  const frame = page.locator('iframe[title="Focus"]');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await focus.locator('html').evaluate(() => window.origin)).toBe('null');
  await expect(focus.getByText('Add your first task to the current drive.')).toBeVisible();
  await focus.getByRole('textbox', { name: 'Task name', exact: true }).fill(taskName);
  await focus.getByRole('button', { name: 'Continue', exact: true }).click();
  const task = focus.getByRole('checkbox', { name: taskName });
  await expect(task).toBeVisible();

  await page.reload();
  await open(page, 'Focus');
  await expect(task).toBeVisible();
  await task.check();
  await expect(task).toBeHidden();

  await page.reload();
  await open(page, 'Focus');
  await focus.getByRole('button', { name: 'Show completed', exact: true }).click();
  await expect(task).toBeChecked();

  const bob = await browser.newPage();
  await signIn(bob, 'bob');
  const bobFocus = await open(bob, 'Focus');
  await expect(bobFocus.getByText('Add your first task to the current drive.')).toBeVisible();
  await bob.close();
});

test('Focus preserves tasks from the previous bundle', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, 'bob');
  const taskName = 'Keep a task from the previous bundle';
  const seeded = await page.evaluate(async name => {
    const core = 'https://atomicdata.dev/properties/';
    const response = await fetch(OC.generateUrl('/apps/unhosted_web_apps/storage/focus'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken },
      body: JSON.stringify({
        operation: 'create',
        props: {
          [core + 'name']: name,
          [core + 'description']: 'focus-task/v1:' + JSON.stringify({
            workspace: 'Personal', list: 'Editorial', due: '', notes: 'Saved with the old bundle.', done: false,
          }),
        },
      }),
    });
    return response.ok;
  }, taskName);
  expect(seeded).toBe(true);

  const focus = await open(page, 'Focus');
  async function openMigratedList() {
    const toggleLists = focus.getByRole('button', { name: /^(Show|Hide) lists$/ });
    await expect(toggleLists).toBeVisible();
    if (await toggleLists.getAttribute('aria-label') === 'Show lists') await toggleLists.click();
    await focus.getByRole('link', { name: 'Editorial', exact: true }).click();
  }

  await openMigratedList();
  const task = focus.getByRole('checkbox', { name: taskName });
  await expect(task).toBeVisible();
  await page.reload();
  await open(page, 'Focus');
  await openMigratedList();
  await expect(task).toHaveCount(1);
});

test('Webmarks saves through Nextcloud and shows the destination before opening a link', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, 'alice');
  const title = 'Read the release notes';
  const url = 'https://example.org/release-notes';
  const webmarks = await open(page, 'Webmarks');
  await webmarks.locator('#nav-new a').click();
  await webmarks.locator('#title').fill(title);
  await webmarks.locator('#url').fill(url);
  await webmarks.locator('#tags').fill('reading, release');
  await webmarks.locator('#bookmark-new button[type="submit"]').click();
  await expect(webmarks.locator('#bookmark-saved')).toBeVisible();
  await page.reload();
  await open(page, 'Webmarks');

  const bookmark = webmarks.getByRole('link', { name: title, exact: true });
  await expect(bookmark).toHaveAttribute('href', url);
  await bookmark.click();
  const dialog = page.getByRole('dialog', { name: 'Open bookmark' });
  await expect(dialog.getByRole('link', { name: url })).toHaveAttribute('target', '_blank');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('embedded Webmarks and a remoteStorage client use the same bookmarks', async ({ page, browser, request }) => {
  test.skip(!process.env.HOSTED_RS_TOKEN, 'Requires the hosted storage trial.');
  test.setTimeout(120_000);
  const dav = base + '/remote.php/dav/files/alice/remoteStorage/bookmarks/archive/';
  const headers = { Authorization: 'Bearer ' + process.env.HOSTED_RS_TOKEN };
  const id = url => createHash('md5').update(url).digest('hex');
  const context = 'http://remotestorage.io/spec/modules/bookmarks/archive-bookmark';
  await signIn(page, 'alice');
  const webmarks = await open(page, 'Webmarks');
  await expect(page.locator('iframe[title="Webmarks"]')).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await webmarks.locator('html').evaluate(() => window.origin)).toBe('null');
  await expect(webmarks.locator('#remotestorage-connect, .rs-widget')).toHaveCount(0);

  const url = 'https://example.org/from-nextcloud';
  const title = 'Saved from embedded Webmarks';
  await webmarks.locator('#nav-new a').click();
  await webmarks.locator('#title').fill(title);
  await webmarks.locator('#url').fill(url);
  await webmarks.locator('#tags').fill('reading, interoperability');
  await webmarks.locator('#bookmark-new button[type="submit"]').click();
  await expect(webmarks.locator('#bookmark-saved')).toBeVisible();
  const saved = await request.get(dav + id(url), { headers });
  expect(saved.ok()).toBe(true);
  expect(await saved.json()).toMatchObject({
    '@context': context, id: id(url), url, title, tags: ['reading', 'interoperability'],
  });

  const incomingUrl = 'https://example.org/from-remote-storage';
  const incomingTitle = 'Saved by an external remoteStorage client';
  const incoming = await request.put(dav + id(incomingUrl), {
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: {
      '@context': context, id: id(incomingUrl), url: incomingUrl, title: incomingTitle,
      createdAt: new Date().toISOString(), tags: ['external'],
    },
  });
  expect(incoming.ok()).toBe(true);
  await page.reload();
  await open(page, 'Webmarks');
  const bookmark = webmarks.getByRole('link', { name: incomingTitle, exact: true });
  await expect(bookmark).toHaveAttribute('href', incomingUrl);
  await expect(webmarks.getByRole('link', { name: title, exact: true })).toBeVisible();

  const bob = await browser.newPage();
  try {
    await signIn(bob, 'bob');
    const bobWebmarks = await open(bob, 'Webmarks');
    await expect(bobWebmarks.getByRole('link', { name: title, exact: true })).toHaveCount(0);
    await expect(bobWebmarks.getByRole('link', { name: incomingTitle, exact: true })).toHaveCount(0);
  } finally {
    await bob.close();
  }

  const item = webmarks.locator('.bookmark').filter({ hasText: incomingTitle });
  await item.locator('.actions a').click();
  await webmarks.locator('#bookmark-edit .button-danger').click();
  await webmarks.getByRole('button', { name: 'Delete bookmark', exact: true }).click();
  await expect(webmarks.locator('#bookmark-saved')).toBeVisible();
  expect((await request.get(dav + id(incomingUrl), { headers })).status()).toBe(404);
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
