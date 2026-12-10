import { readFile, writeFile } from 'node:fs/promises';

const library = await readFile(new URL('../github.js', import.meta.url), 'utf8');
const worker = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
const output = library.replace(/^export /gm, '') + '\n' +
  worker.replace(/^import .*\r?\n/, '');
const destination = process.argv[2];
if (!destination) throw new Error('Pass an output path for the bundled Worker.');
await writeFile(destination, output);
