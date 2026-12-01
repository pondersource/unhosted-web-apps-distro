import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// This changes only the disposable integration installation. The published
// catalog and release archive keep their verified, pinned Webmarks bundle.
const target = 'dist/unhosted_web_apps';
const manifest = join(target, 'appinfo/catalog.json');
const catalog = JSON.parse(await readFile(manifest, 'utf8'));
const entry = catalog.find(app => app.id === 'webmarks');
const bundle = await readFile(process.argv[2]);
entry.version = '0.2.1';
entry.integrity = 'sha384-' + createHash('sha384').update(bundle).digest('base64');
await writeFile(join(target, 'js', 'bundles', 'webmarks-0.2.1.js'), bundle);
await writeFile(manifest, JSON.stringify(catalog, null, 2) + '\n');
