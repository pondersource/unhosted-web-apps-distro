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

test('Webmarks keeps earlier launcher bookmarks and stores ordinary Nextcloud files', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const files = base + '/remote.php/dav/files/alice/';
  const dav = files + 'remoteStorage/bookmarks/archive/';
  const headers = { Authorization: 'Basic ' + Buffer.from('alice:local-nextcloud-user').toString('base64') };
  const id = url => createHash('md5').update(url).digest('hex');
  const context = 'http://remotestorage.io/spec/modules/bookmarks/archive-bookmark';
  await signIn(page, 'alice');

  const title = 'Bookmark from the earlier launcher';
  const url = 'https://example.org/older-launcher';
  const existingUrl = 'https://example.org/existing-remote-storage';
  const existingTitle = 'Existing Nextcloud bookmark file';
  const seeded = await page.evaluate(async rows => {
    const core = 'https://atomicdata.dev/properties/';
    for (const [url, title] of rows) {
      const response = await fetch(OC.generateUrl('/apps/unhosted_web_apps/storage/webmarks'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken },
        body: JSON.stringify({
          operation: 'create',
          props: {
            [core + 'name']: title,
            [core + 'description']: 'webmarks-bookmark/v1:' + JSON.stringify({
              url, description: 'Earlier launcher data', tags: ['reading'], createdAt: '2026-11-30T12:00:00Z',
            }),
          },
        }),
      });
      if (!response.ok) return false;
    }
    return true;
  }, [[url, title], [existingUrl, 'Older title for the same URL']]);
  expect(seeded).toBe(true);

  for (const path of ['remoteStorage', 'remoteStorage/bookmarks', 'remoteStorage/bookmarks/archive']) {
    const folder = await request.fetch(files + path, { method: 'MKCOL', headers });
    expect([201, 405]).toContain(folder.status());
  }
  const existing = await request.put(dav + id(existingUrl), {
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: {
      '@context': context, id: id(existingUrl), url: existingUrl, title: existingTitle,
      createdAt: new Date().toISOString(), tags: ['existing'],
    },
  });
  expect(existing.ok()).toBe(true);

  const webmarks = await open(page, 'Webmarks');
  await expect(page.locator('iframe[title="Webmarks"]')).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await webmarks.locator('html').evaluate(() => window.origin)).toBe('null');
  await expect(webmarks.locator('#remotestorage-connect, .rs-widget')).toHaveCount(0);
  await expect(webmarks.getByRole('link', { name: title, exact: true })).toHaveAttribute('href', url);
  await expect(webmarks.getByRole('link', { name: existingTitle, exact: true })).toHaveAttribute('href', existingUrl);
  await expect(webmarks.getByRole('link', { name: 'Older title for the same URL' })).toHaveCount(0);
  const saved = await request.get(dav + id(url), { headers });
  expect(saved.ok()).toBe(true);
  expect(await saved.json()).toMatchObject({
    '@context': context, id: id(url), url, title, tags: ['reading'],
  });

  const bob = await browser.newPage();
  try {
    await signIn(bob, 'bob');
    const bobWebmarks = await open(bob, 'Webmarks');
    await expect(bobWebmarks.getByRole('link', { name: title, exact: true })).toHaveCount(0);
    await expect(bobWebmarks.getByRole('link', { name: existingTitle, exact: true })).toHaveCount(0);
  } finally {
    await bob.close();
  }

  const item = webmarks.locator('.bookmark').filter({ hasText: title });
  await item.locator('.actions a').click();
  await webmarks.locator('#bookmark-edit .button-danger').click();
  await webmarks.getByRole('button', { name: 'Delete bookmark', exact: true }).click();
  await expect(webmarks.locator('#bookmark-saved')).toBeVisible();
  expect((await request.get(dav + id(url), { headers })).status()).toBe(404);
  await page.reload();
  await open(page, 'Webmarks');
  await expect(webmarks.getByRole('link', { name: title, exact: true })).toHaveCount(0);
  await expect(webmarks.getByRole('link', { name: existingTitle, exact: true })).toBeVisible();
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

const deletionCases = [
  ['Umai', [['Name', 'Test cookbook recipe']], 'Add recipe', 'Delete recipe'],
  ['Media Kraken', [['Title', 'Test watchlist movie']], 'Add to Watch later', 'Remove'],
  ['Inbox RS', [['Title', 'Test inbox note'], ['Note', 'An inbox note']], 'Add to inbox', 'Delete item'],
  ['Savr', [['Title', 'Test reader article'], ['Article text', 'Some article text']], 'Save to reading list', 'Delete article'],
  ['Marco', [['Place', 'Test map place'], ['Latitude', '52.1'], ['Longitude', '5.1']], 'Save place', 'Delete place'],
  ['Solid Memo', [['Front', 'Test study card'], ['Back', 'The answer']], 'Add card', 'Delete card'],
];

test('sandboxed delete dialogs support cancel, Escape, and persisted deletion', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, 'alice');
  for (const [name, fields, create, remove] of deletionCases) {
    await test.step(name, async () => {
      const app = await open(page, name);
      for (const [label, value] of fields) await app.getByLabel(label, { exact: true }).fill(value);
      await app.getByRole('button', { name: create, exact: true }).click();
      const item = app.getByRole('heading', { name: fields[0][1], exact: true });
      await expect(item).toBeVisible();
      const removeItem = app.getByRole('button', { name: remove, exact: true });
      const dialog = app.getByRole('dialog');
      await removeItem.click();
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
      await expect(cancel).toBeFocused();
      await cancel.click();
      await expect(dialog).toHaveCount(0);
      await expect(item).toBeVisible();
      await removeItem.click();
      await cancel.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(item).toBeVisible();
      await removeItem.click();
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(item).toHaveCount(0);
      await page.reload();
      await open(page, name);
      await expect(item).toHaveCount(0);
    });
  }
});
