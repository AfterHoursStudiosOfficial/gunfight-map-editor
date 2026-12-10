import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const library = await readFile(new URL('../github.js', import.meta.url), 'utf8');
const profile = await readFile(new URL('../review-profile.js', import.meta.url), 'utf8');
const worker = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
const names = ['index.html', 'style.css', 'app.js', 'model.js', 'github.js', 'sign-in.js', 'viewer-3d.js', 'review-scene.js', 'review-profile.js', 'placement.html', 'placement.js', 'board.html', 'board.css', 'board.js'];
const files = await Promise.all(names.map(async name => [name, await readFile(new URL('../' + name, import.meta.url), 'utf8')]));
const output = profile.replace(/^export /gm, '') + '\n' +
  library.replace(/^import .*\r?\n/, '').replace(/^export /gm, '') + '\n' +
  worker.replace(/^import .*\r?\n/, '').replace('const bundledAssets = null;',
    () => 'const bundledAssets = ' + JSON.stringify(Object.fromEntries(files)) + ';');
const destination = process.argv[2];
if (!destination) throw new Error('Pass an output path for the bundled Worker.');
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, output);
