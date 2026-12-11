import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';

const publicDirectory = new URL('../public/', import.meta.url);
const target = new URL('../dist-demo/', import.meta.url);

const files = await readdir(publicDirectory);
const names = files.filter((file) => !file.endsWith('.html')).sort();
const hash = createHash('sha256');
const assets = new Map();
for (const name of names) {
  const contents = name === 'deployment.js' ? "export const mode = 'browser';\n" : await readFile(new URL(name, publicDirectory));
  assets.set(name, contents);
  hash.update(name).update(contents);
}
const bundle = 'bundle-' + hash.digest('hex').slice(0, 10) + '/';
const assetDirectory = new URL(bundle, target);

await mkdir(assetDirectory, { recursive: true });
for (const [name, contents] of assets) await writeFile(new URL(name, assetDirectory), contents);
for (const name of files.filter((file) => file.endsWith('.html'))) {
  const html = await readFile(new URL(name, publicDirectory), 'utf8');
  const routed = html.replace(/((?:href|src)="\.\/)([^"/]+)"/g, (match, prefix, file) => (
    assets.has(file) ? prefix + bundle + file + '"' : match
  ));
  await writeFile(new URL(name, target), routed);
}
await writeFile(new URL('.nojekyll', target), '');
console.log('GitHub Pages demo built in dist-demo/.');
