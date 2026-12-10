import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const ui = id => document.getElementById(id);
const status = message => { ui('status').textContent = message; };
const fields = new Map();
const transforms = [
  ['position', 'Position (m)', 0.1],
  ['rotation', 'Rotation (degrees)', 1],
  ['scale', 'Scale', 0.05],
];
for (const [key, title, step] of transforms) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = title;
  group.append(legend);
  const inputs = ['X','Y','Z'].map(axis => {
    const label = document.createElement('label');
    label.textContent = axis;
    const input = document.createElement('input');
    input.type = 'number';
    input.step = String(step);
    input.disabled = true;
    input.setAttribute('aria-label', title + ' ' + axis);
    label.append(input);
    group.append(label);
    return input;
  });
  ui('fields').append(group);
  fields.set(key, inputs);
}

let renderer, camera, controls, scene, outline, model, selected, picker, gameFog;
let original, documentGLTF, storageKey, pointerStart, nextLoad = 0, dirty = false;
const parts = new Map();
const owners = new WeakMap();
const history = [];

function draw() {
  if (!renderer) return;
  if (gameFog && scene.fog) {
    // Orbit cameras can sit far outside the playable area; measure the haze from near the target.
    const orbitOffset = Math.max(0,camera.position.distanceTo(controls.target)-35);
    scene.fog.near = gameFog.near+orbitOffset;
    scene.fog.far = gameFog.far+orbitOffset;
  }
  if (selected) outline.box.setFromObject(selected.object);
  renderer.render(scene, camera);
}

function setupScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x889b9c);
  renderer = new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  ui('viewport').append(renderer.domElement);
  camera = new THREE.PerspectiveCamera(47, 1, 0.08, 3500);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', draw);
  scene.add(new THREE.HemisphereLight(0xfff3df, 0x9b9078, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-65,90,45);
  scene.add(sun);
  outline = new THREE.Box3Helper(new THREE.Box3(), 0xffdf5c);
  outline.visible = false;
  scene.add(outline);
  picker = new THREE.Raycaster();
  new ResizeObserver(() => {
    const {clientWidth:w,clientHeight:h} = ui('viewport');
    if (!w || !h) return;
    renderer.setSize(w,h,false);
    camera.aspect = w/h;
    camera.updateProjectionMatrix();
    draw();
  }).observe(ui('viewport'));
  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.button === 0) pointerStart = {x:e.clientX,y:e.clientY};
  });
  renderer.domElement.addEventListener('pointercancel', () => { pointerStart = null; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!pointerStart || !model || e.button !== 0) return;
    const move = Math.hypot(e.clientX-pointerStart.x,e.clientY-pointerStart.y);
    pointerStart = null;
    if (move > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    picker.setFromCamera(new THREE.Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height),camera);
    for (const hit of picker.intersectObject(model,true)) {
      let owner = null, visible = true;
      for (let node = hit.object; node; node = node.parent) {
        visible &&= node.visible;
        owner ??= owners.get(node);
      }
      if (visible && owner) { select(owner.id); return; }
    }
  });
}

function readGLB(buffer) {
  if (buffer.byteLength < 20 || buffer.byteLength > 100000000) throw Error('Choose a complete GLB under 100 MB.');
  const view = new DataView(buffer);
  const jsonSize = view.getUint32(12,true);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 ||
      view.getUint32(8,true)!==buffer.byteLength || view.getUint32(16,true)!==0x4e4f534a ||
      jsonSize>buffer.byteLength-20) throw Error('This file is not a valid GLB 2.0 model.');
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jsonSize)));
  if ([...(data.buffers??[]),...(data.images??[])].some(asset => asset.uri && !asset.uri.startsWith('data:'))) throw Error('Use a self-contained GLB with embedded resources.');
  if (!data.nodes?.some(node => node.extras?.gunfightEdit?.id)) throw Error('Choose the editable Scud Hunt GLB.');
  return data;
}

function pose(object) {
  return {translation:object.position.toArray(),rotation:object.quaternion.toArray(),scale:object.scale.toArray()};
}

function validPose(value) {
  return value && [['translation',3],['rotation',4],['scale',3]].every(([field,n]) =>
    Array.isArray(value[field]) && value[field].length===n && value[field].every(Number.isFinite)) &&
    value.rotation.some(v=>v!==0) && value.scale.every(v=>v!==0);
}

function applyPose(part, value) {
  part.object.position.fromArray(value.translation);
  part.object.quaternion.fromArray(value.rotation).normalize();
  part.object.scale.fromArray(value.scale);
  part.object.updateMatrix();
  part.object.updateMatrixWorld(true);
}

function changes() {
  const current = [];
  for (const part of parts.values()) {
    const value = pose(part.object);
    if (JSON.stringify(value)!==JSON.stringify(part.base)) current.push([part.id,value]);
  }
  return current;
}

function disposeModel(root) {
  const geometry = new Set(), materials = new Set(), textures = new Set();
  root.traverse(node => {
    if (node.geometry) geometry.add(node.geometry);
    if (node.material) for (const material of [].concat(node.material)) {
      materials.add(material);
      for (const property of Object.values(material)) if (property?.isTexture) textures.add(property);
    }
  });
  for (const item of [...geometry,...materials,...textures]) item.dispose();
}

async function openModel(blob, label) {
  const sequence = ++nextLoad;
  status('Loading '+label+'…');
  const buffer = await blob.arrayBuffer();
  const gltf = readGLB(buffer);
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  const key = 'gunfight:placement:'+Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
  const parsed = await new GLTFLoader().parseAsync(buffer,'');
  if (sequence !== nextLoad) { disposeModel(parsed.scene); return; }
  const indexed = new Map();
  parsed.scene.updateMatrixWorld(true);
  const layout = gltf.nodes.find(n=>n.extras?.gunfight)?.extras.gunfight;
  const claimed = new Set();
  parsed.scene.traverse(object => {
    const entry = object.userData.gunfightEdit;
    const index = parsed.parser.associations.get(object)?.nodes;
    if (!entry?.id || index===undefined) return;
    if (indexed.has(entry.id)) throw Error('The model has duplicate placement IDs.');
    const boxes = entry.collisionIndices ?? [];
    if (!Array.isArray(boxes) || boxes.some(i=>!Number.isInteger(i) || !layout?.collision?.[i])) {
      throw Error('The model has an invalid collision mapping.');
    }
    for (const i of boxes) {
      if (claimed.has(i)) throw Error('Two placements claim the same collision record.');
      claimed.add(i);
    }
    const part = {id:entry.id,index,object,base:pose(object),boxes,
      baseWorld:object.matrixWorld.clone(),label:gltf.nodes[index].name || entry.id};
    indexed.set(entry.id,part);
  });
  if (!indexed.size) { disposeModel(parsed.scene); throw Error('The scene contains no editable objects.'); }
  if (model) { scene.remove(model); disposeModel(model); }
  selected = null;
  model = parsed.scene;
  const fog = layout?.fog;
  gameFog = fog && Number.isInteger(fog.color) && Number.isFinite(fog.near) && Number.isFinite(fog.far) &&
    fog.near>=0 && fog.far>fog.near ? fog : null;
  scene.fog = gameFog ? new THREE.Fog(gameFog.color,gameFog.near,gameFog.far) : null;
  scene.background.set(gameFog?.color ?? 0x889b9c);
  original = blob;
  documentGLTF = gltf;
  storageKey = key;
  parts.clear();
  for (const [id,part] of indexed) { parts.set(id,part); owners.set(part.object,part); }
  history.length = 0;
  dirty = false;
  let restored = false;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved) && saved.every(row=>Array.isArray(row)&&parts.has(row[0])&&validPose(row[1]))) {
      for (const [id,value] of saved) applyPose(parts.get(id),value);
      parsed.scene.updateMatrixWorld(true);
      try {
        for (const part of indexed.values()) checkedDelta(part);
        restored = true;
      } catch {
        for (const part of indexed.values()) applyPose(part,part.base);
      }
    }
  } catch { /* A portable GLB can still be edited when local storage is unavailable. */ }
  scene.add(model);
  model.updateMatrixWorld(true);
  ui('items').replaceChildren(new Option('Choose an object',''));
  for (const part of [...parts.values()].sort((a,b)=>a.label.localeCompare(b.label))) ui('items').add(new Option(part.label,part.id));
  for (const key of ['items','save','export','overview']) ui(key).disabled = false;
  select('');
  overview();
  status((restored?'Browser draft restored. ':'')+parts.size+' editable objects.');
}

function select(id) {
  selected = parts.get(id);
  ui('items').value = selected?.id ?? '';
  const values = selected ? {
    position:selected.object.position.toArray(),rotation:selected.object.rotation.toArray().slice(0,3).map(THREE.MathUtils.radToDeg),scale:selected.object.scale.toArray()
  } : {};
  for (const [key,inputs] of fields) inputs.forEach((input,i)=>{
    input.disabled = !selected;
    input.value = selected ? Number(values[key][i].toFixed(6)).toString() : '';
  });
  ui('mapping').textContent = selected ? selected.boxes.length ?
    selected.boxes.length + ' game collision boxes follow this object. Use axis-aligned turns to preserve them.' :
    'Visual placement only. Gameplay markers and collision boxes are stored separately.' : '';
  ui('apply').disabled = ui('frame').disabled = !selected;
  ui('undo').disabled = !history.length;
  outline.visible = Boolean(selected);
  draw();
}

function frame(box, direction) {
  if (box.isEmpty()) return;
  const {center,radius} = box.getBoundingSphere(new THREE.Sphere());
  const angle = THREE.MathUtils.degToRad(camera.fov/2);
  const half = Math.min(angle,Math.atan(Math.tan(angle)*camera.aspect));
  camera.position.copy(center).addScaledVector(direction.normalize(),Math.max(radius,0.75)/Math.sin(half)*1.06);
  controls.target.copy(center);
  controls.update();
  draw();
}
function overview() {
  const game = documentGLTF?.nodes.find(n=>n.extras?.gunfight)?.extras.gunfight;
  const w = Number(game?.bounds?.x) || 44, d = Number(game?.bounds?.z) || 25;
  frame(new THREE.Box3(new THREE.Vector3(-w,0,-d),new THREE.Vector3(w,8,d)),new THREE.Vector3(0.4,0.95,0.9));
}

// Game collision uses axis-aligned boxes. The world-space delta must map each
// source axis onto a distinct world axis for the exported boxes to remain exact.
function checkedDelta(part) {
  if (!part.boxes.length) return null;
  if (Math.abs(part.baseWorld.determinant()) < 1e-12) throw Error('The source collision transform is singular.');
  const delta = part.object.matrixWorld.clone().multiply(part.baseWorld.clone().invert());
  const used = new Set();
  for (const column of [0,4,8]) {
    const axis = delta.elements.slice(column,column+3).map(Math.abs);
    const magnitude = Math.max(...axis);
    const components = axis.map((v,i)=>v > magnitude*1e-6 ? i : -1).filter(i=>i>=0);
    if (magnitude < 1e-10 || components.length!==1 || used.has(components[0])) {
      throw Error('This transform would tilt or shear a game collision box. Use world-axis-aligned scaling and quarter turns.');
    }
    used.add(components[0]);
  }
  return delta;
}

function transformCollisionBox(record, delta) {
  const bounds = new THREE.Box3(
    new THREE.Vector3().fromArray(record.min),
    new THREE.Vector3().fromArray(record.max)
  ).applyMatrix4(delta);
  record.min = bounds.min.toArray();
  record.max = bounds.max.toArray();
  for (const child of record.sub ?? []) transformCollisionBox(child, delta);
}

function updateCollision(result) {
  const layout = result.nodes.find(n=>n.extras?.gunfight)?.extras.gunfight;
  model.updateMatrixWorld(true);
  for (const part of parts.values()) {
    if (!part.boxes.length || part.baseWorld.equals(part.object.matrixWorld)) continue;
    const delta = checkedDelta(part);
    for (const i of part.boxes) {
      transformCollisionBox(layout.collision[i], delta);
    }
  }
}

function commitFields() {
  if (!selected) return;
  const values = {};
  for (const [key,inputs] of fields) {
    const vector = inputs.map(input => input.valueAsNumber);
    if (vector.some(v=>!Number.isFinite(v)) || (key==='scale' && vector.some(v=>v===0))) {
      status('Enter finite values on all axes and use a nonzero scale.'); return;
    }
    values[key] = vector;
  }
  const previous = pose(selected.object);
  const object = selected.object;
  const basePos = object.position.toArray(), baseScale = object.scale.toArray();
  const baseRot = object.rotation.toArray().slice(0,3).map(THREE.MathUtils.radToDeg);
  // Keep full original precision on every axis the user left alone.
  const editedAxis = (next,base) => next.map((v,i)=>v===Number(base[i].toFixed(6)) ? base[i] : v);
  object.position.fromArray(editedAxis(values.position,basePos));
  const angles = editedAxis(values.rotation,baseRot);
  if (angles.some((v,i)=>v!==baseRot[i])) object.rotation.set(...angles.map(THREE.MathUtils.degToRad),object.rotation.order);
  object.scale.fromArray(editedAxis(values.scale,baseScale));
  selected.object.updateMatrix();
  model.updateMatrixWorld(true);
  try {
    for (const part of parts.values()) checkedDelta(part);
  } catch(error) {
    applyPose(selected,previous);
    select(selected.id);
    status(error.message);
    return;
  }
  history.push({id:selected.id,value:previous});
  dirty = true;
  select(selected.id);
  status('Transform applied. Save your browser draft or export the GLB.');
}

async function exportFile() {
  const result = structuredClone(documentGLTF);
  for (const [id,placement] of changes()) {
    const node = result.nodes[parts.get(id).index];
    delete node.matrix;
    Object.assign(node,placement);
  }
  updateCollision(result);
  const source = new DataView(await original.slice(0,20).arrayBuffer());
  const bin = original.slice(20+source.getUint32(12,true));
  const json = new TextEncoder().encode(JSON.stringify(result));
  const length = Math.ceil(json.length/4)*4;
  const head = new DataView(new ArrayBuffer(20));
  for (const [offset,value] of [[0,0x46546c67],[4,2],[8,20+length+bin.size],[12,length],[16,0x4e4f534a]]) head.setUint32(offset,value,true);
  const blob = new Blob([head.buffer,json,new Uint8Array(length-json.length).fill(32),bin],{type:'model/gltf-binary'});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href=url; anchor.download='scud-hunt.glb'; anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  status('Exported scud-hunt.glb with current object transforms.');
}

ui('items').addEventListener('change',()=>select(ui('items').value));
ui('apply').addEventListener('click',commitFields);
ui('fields').addEventListener('keydown',e=>{if(e.key==='Enter')commitFields();});
ui('undo').addEventListener('click',()=>{
  const previous = history.pop();
  if (!previous) return;
  applyPose(parts.get(previous.id),previous.value);
  dirty = true; select(previous.id); status('Previous transform restored.');
});
ui('frame').addEventListener('click',()=>frame(new THREE.Box3().setFromObject(selected.object),camera.position.clone().sub(controls.target)));
ui('overview').addEventListener('click',overview);
ui('open').addEventListener('click',()=>ui('file').click());
ui('file').addEventListener('change',async()=>{
  const file = ui('file').files[0];
  ui('file').value = '';
  if (!file || (dirty && !confirm('Open another GLB and discard unsaved placement changes?'))) return;
  try { await openModel(file,file.name); } catch(error) {status(error.message);}
});
ui('save').addEventListener('click',()=>{
  try { localStorage.setItem(storageKey,JSON.stringify(changes())); dirty=false; status('Browser draft saved. Reopen this model in this browser to restore it.'); }
  catch { status('Browser storage is unavailable. Use Export GLB to keep these edits.'); }
});
ui('export').addEventListener('click',()=>exportFile().catch(e=>status(e.message)));
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});

async function start() {
  setupScene();
  const packed = document.getElementById('packed-glb');
  if (packed?.textContent.trim()) {
    const bytes = Uint8Array.from(atob(packed.textContent.trim()),c=>c.charCodeAt(0));
    await openModel(new Blob([bytes]),'Scud Hunt'); return;
  }
  if (location.hostname!=='gunfight-map-editor.joewels99.workers.dev') { status('Open the editable Scud Hunt GLB to begin.'); return; }
  const mapList=await fetch('/api/maps',{cache:'no-store'});
  if (!mapList.ok) { status('Sign in on the main map editor, then reopen this page. You can also open a local GLB.'); return; }
  const choice=(await mapList.json()).find(item=>item.key==='scud-hunt');
  if (!choice) throw Error('Scud Hunt is unavailable in the shared library. You can open a local GLB.');
  const params=new URLSearchParams({file:'scud-hunt.glb',ref:choice.ref});
  if(choice.commit)params.set('commit',choice.commit);
  const response=await fetch('/api/map?'+params,{cache:'no-store'});
  if(!response.ok || response.headers.get('content-type')!=='model/gltf-binary')throw Error('Scud Hunt 3D could not be loaded. Open the local GLB or retry when the shared draft is available.');
  await openModel(await response.blob(),'Scud Hunt');
}
start().catch(error=>status(error.message));
