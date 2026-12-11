import { cp, mkdir, writeFile } from 'node:fs/promises';

const publicDirectory = new URL('../public/', import.meta.url);
const target = new URL('../dist-demo/', import.meta.url);

await mkdir(target, { recursive: true });
await cp(publicDirectory, target, { recursive: true });
await writeFile(new URL('deployment.js', target), "export const mode = 'browser';\n");
await writeFile(new URL('.nojekyll', target), '');
console.log('GitHub Pages demo built in dist-demo/.');
