import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { isMapFilename, mapKey, privateLibrary } from '../github.js';
import { sessionLibrary } from '../sign-in.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const runtimePath = join(tmpdir(), 'gunfight-worker-test-' + randomUUID() + '.mjs');
let runtime;
function builtWorker() {
  runtime ??= (async () => {
    await promisify(execFile)(process.execPath,[fileURLToPath(new URL('./build.mjs',import.meta.url)),runtimePath]);
    return (await import(pathToFileURL(runtimePath).href)).default;
  })();
  return runtime;
}
after(async () => {
  if (runtime) await unlink(runtimePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
});
const entry = (name, sha = 'file-sha') => ({name, type:'file', sha});
const revision = value => value.repeat(40);
const branch = (key, sha) => ({ref:'refs/heads/map-draft/' + key, object:{sha}});
const json = value => Response.json(value);
const descriptor = value => ({encoding:'base64', size:JSON.stringify(value).length,
  sha:'descriptor-sha', content:Buffer.from(JSON.stringify(value)).toString('base64')});

test('list contains only backed 3D maps and caches immutable draft manifests between polls', async () => {
  const drafts = [branch('only-plan',revision('1')), branch('coast',revision('2')),
    branch('fresh',revision('3')), branch('retained',revision('4')),
    branch('missing',revision('5')), branch('invalid/nested',revision('6'))];
  const manifests = new Map([
    [revision('1'), ['only-plan.map.json']],
    [revision('2'), ['coast.preview.json','coast.glb','coast.map.json']],
    [revision('3'), ['fresh.glb']],
    [revision('4'), ['retained.map.json']],
    [revision('5'), null],
    [revision('7'), ['fresh.map.json']],
  ]);
  const calls = [];
  let active = 0, peak = 0;
  globalThis.fetch = async input => {
    const url = new URL(input);
    calls.push(url.pathname + url.search);
    if (url.pathname.endsWith('/git/matching-refs/heads/map-draft')) return json(drafts);
    assert.ok(url.pathname.endsWith('/contents/maps'));
    const ref = url.searchParams.get('ref');
    if (ref === 'main') return json(['plan.map.json','coast.glb','paired.glb',
      'paired.preview.json','retained.glb'].map(name => entry(name)));
    active++; peak = Math.max(peak,active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    assert.ok(manifests.has(ref), 'Only valid draft refs are inspected');
    const files = manifests.get(ref);
    return files ? json(files.map(name => entry(name))) : new Response(null,{status:404});
  };
  const first = await privateLibrary('first-session').list();
  assert.deepEqual(first.map(item => item.key), ['coast','fresh','paired','retained']);
  assert.equal(first[0].file,'coast.preview.json');
  assert.equal(first[0].commit,revision('2'));
  assert.equal(first[1].ref,'map-draft/fresh');
  assert.equal(first[2].file,'paired.preview.json');
  assert.equal(first[3].ref,'main','A 2D-only draft leaves the main GLB available');
  assert.equal(calls.length,7);
  assert.ok(peak <= 4, 'Cold manifest lookups are bounded');

  const before = calls.length;
  const second = await privateLibrary('second-session').list();
  assert.deepEqual(second, first);
  assert.equal(calls.length-before,2,'An unchanged poll only reads authenticated main and branch refs');
  drafts[2] = branch('fresh',revision('7'));
  const changed = await privateLibrary('second-session').list();
  assert.deepEqual(changed.map(item => item.key), ['coast','paired','retained']);
  assert.equal(calls.length-before,5,'A changed draft fetches just its new immutable manifest');
});

test('2D filenames are rejected by both loaders before any network access', async () => {
  globalThis.fetch = () => { throw new Error('Unexpected network request'); };
  assert.equal(isMapFilename('havana.map.json'),false);
  assert.equal(isMapFilename('havana.preview.json'),true);
  assert.equal(isMapFilename('havana.glb'),true);
  assert.equal(mapKey('havana.map.json'),'havana','Legacy links still normalize to the 3D slug');
  await assert.rejects(privateLibrary('test').load({file:'havana.map.json',ref:'main'}),/3D map preview/);
  await assert.rejects(sessionLibrary().load({file:'havana.map.json',ref:'main'}),/3D map preview/);
});

test('a draft loader never falls back to a 2D plan', async () => {
  const requested = [];
  globalThis.fetch = async input => {
    const url = new URL(input);
    requested.push(url.pathname);
    assert.equal(url.searchParams.get('ref'),revision('8'));
    return new Response(null,{status:404});
  };
  await assert.rejects(privateLibrary('test').load({file:'only-plan.glb',ref:'map-draft/only-plan',
    commit:revision('8')}),/does not contain the map file/);
  assert.deepEqual(requested.map(path => path.split('/').at(-1)),['only-plan.preview.json','only-plan.glb']);
});

test('3D descriptors retain their pinned model and trusted walkthrough loaders', async () => {
  const calls = [];
  globalThis.fetch = async input => {
    const url = new URL(input); calls.push(url);
    if (url.pathname.endsWith('/coast.preview.json')) return json(descriptor({model:'source/coast/model.glb',
      view:{camera:{target:[0,2,0],orbit:[12,40,70]}}}));
    if (url.pathname.endsWith('/model.glb')) return new Response('model',{headers:{'Content-Type':'model/gltf-binary'}});
    if (url.pathname.endsWith('/tour.preview.json')) return json(descriptor({viewerUrl:'https://preview.example.ts.net/tour/'}));
    throw new Error('Unexpected resource: ' + url.pathname);
  };
  const loaded = await privateLibrary('test').load({file:'coast.glb',ref:'map-draft/coast',commit:revision('9')});
  assert.equal(loaded.format,'glb');
  assert.equal(loaded.file,'coast.preview.json');
  assert.equal(loaded.revision,revision('9'));
  assert.deepEqual(loaded.view.camera.target,[0,2,0]);
  assert.ok(calls.every(url => url.searchParams.get('ref')===revision('9')));
  const tour = await privateLibrary('test').load({file:'tour.preview.json',ref:'main'});
  assert.equal(tour.format,'walkthrough');
  assert.equal(tour.url,'https://preview.example.ts.net/tour/');
});

test('session library filters stale 2D listings and rejects stale 2D responses', async () => {
  globalThis.fetch = async path => path === '/api/maps' ? json([
    {key:'legacy',file:'legacy.map.json'}, {key:'coast',file:'coast.glb'},
    {key:'tour',file:'tour.preview.json'},
  ]) : json({format:'2d',file:'coast.map.json',map:{}});
  assert.deepEqual((await sessionLibrary().list()).map(item=>item.key),['coast','tour']);
  await assert.rejects(sessionLibrary().load({file:'coast.glb',ref:'main'}),/does not contain a 3D preview/);
});

test('Worker no longer serves the removed 2D model module', async () => {
  const worker = await builtWorker();
  const response = await worker.fetch(new Request('https://maps.example.test/model.js'),{
    SITE_ORIGIN:'https://maps.example.test',GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test',
  });
  assert.equal(response.status,404);
});

test('built Worker marks viewer and board pages as session-authenticated without losing body state', async () => {
  const worker = await builtWorker();
  for (const path of ['/', '/board', '/board.html']) {
    const response = await worker.fetch(new Request('https://maps.example.test' + path),{
      SITE_ORIGIN:'https://maps.example.test',
    });
    assert.equal(response.status,200,path);
    const bodyTag = (await response.text()).match(/<body\b[^>]*>/i)?.[0];
    assert.ok(bodyTag,'The built page has a body tag');
    assert.match(bodyTag,/\bdata-session-auth="true"/,path + ' enables the signed-in library');
    assert.equal((bodyTag.match(/\bdata-session-auth=/g) ?? []).length,1,path + ' has exactly one session marker');
    if (path === '/') {
      assert.match(bodyTag,/\bdata-view="review"/,'Initial 3D view is retained');
      assert.match(bodyTag,/\bdata-tools-open="false"/,'Initial collapsed tools state is retained');
    }
  }
});
