import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = new URL('../', import.meta.url);
const output = resolve(process.argv[2] ?? new URL('../dist', import.meta.url).pathname);
const appId = 'unhosted_web_apps';
const target = join(output, appId);
await mkdir(output, { recursive: true });
await mkdir(target);
for (const path of ['appinfo', 'lib', 'templates', 'css', 'README.md', 'COPYING', 'LICENSING.md', 'licenses']) {
  await cp(new URL(path, root), join(target, path), { recursive: true });
}

const catalog = JSON.parse(await readFile(new URL('appinfo/catalog.json', root), 'utf8'));
const launcher = await readFile(new URL('js/launcher.js', root));
const frame = await readFile(new URL('js/frame.js', root), 'utf8');
const html = await readFile(new URL('js/frame.html', root), 'utf8');
const digest = createHash('sha256').update(frame).digest('base64');

await mkdir(join(target, 'js', 'bundles'), { recursive: true });
await writeFile(join(target, 'js', 'launcher.js'), launcher);
await writeFile(join(target, 'js', 'sandbox.html'),
  html.replace('FRAME_SCRIPT_HASH', digest).replace('FRAME_SCRIPT', () => frame));

await Promise.all(catalog.map(async entry => {
  if (!/^[a-z][a-z0-9-]+$/.test(entry.id) || !/^\d+\.\d+\.\d+$/.test(entry.version)) {
    throw new Error('Invalid app ID or version.');
  }
  const response = await fetch(entry.source, { redirect: 'error' });
  if (!response.ok) throw new Error('Could not download ' + entry.id);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = 'sha384-' + createHash('sha384').update(bytes).digest('base64');
  if (actual !== entry.integrity) throw new Error('Integrity mismatch for ' + entry.id);
  await writeFile(join(target, 'js', 'bundles', entry.id + '-' + entry.version + '.js'), bytes);
}));

const version = (await readFile(new URL('appinfo/info.xml', root), 'utf8')).match(/<version>([^<]+)<\/version>/)[1];
const archive = join(output, appId + '-' + version + '.tar.gz');
execFileSync('tar', ['-czf', archive, '-C', output, appId]);
console.log('Wrote ' + archive);
