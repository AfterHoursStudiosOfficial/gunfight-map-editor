import { blankMap, clamp, exampleMap, round, serialize, slug, types, validateMap } from './model.js';
import { fileUrl, isMapFilename, isRepositoryToken, mapKey, privateLibrary, repo } from './github.js';
import { sessionLibrary, signInSite } from './sign-in.js';
import { createGlbViewer, createWalkthrough } from './viewer-3d.js';
import { defaultReviewView, reviewKey, reviewLighting } from './review-profile.js';

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
const dialog = $('dialog');
const storageKey = 'gunfight-map-editor-v1';
const svgNS = 'http://www.w3.org/2000/svg';
const hostedSignIn = document.body.dataset.sessionAuth === 'true';
const session = hostedSignIn ? sessionLibrary() : null;
const modes = { select: { name: 'Select', glyph: '↖' }, pan: { name: 'Pan', glyph: '✥' }, ...types };
const instructions = { select: 'Select or drag an object', pan: 'Drag to pan' };
const previous = [];
const next = [];
let map = blankMap();
let origin = null;
let spatial = null;
let edited = false;
let activeTool = 'select';
let selectedId = null;
let view = null;
let gesture = null;
let formAction;
let connectedLibrary = null;
let access = null;
let refreshInFlight = false;
let mapChoices = [];
let mapLoad = 0;
let manualLoad = null;
const requestedMap = new URL(location.href).searchParams.get('map');
const activeSource = () => spatial?.source ?? origin;
const choiceKey = () => mapKey(activeSource()?.file ?? '');
const compactReview = matchMedia('(max-width: 760px), (max-width: 1000px) and (max-height: 500px)');
const topbar = document.querySelector('.topbar');
const fileActions = topbar.querySelector('.header-actions');
const canvasActions = document.querySelector('.canvas-actions');
const extraActions = [...canvasActions.children].filter(node => node.id !== 'toggle-tools');
const touchHolds = new Map();
let toolsOpen = !compactReview.matches;
let statsChosen = false;
$('show-stats').checked = !compactReview.matches;

function syncReviewChrome() {
  const viewer = spatial?.viewer;
  const review = Boolean(viewer?.review);
  const compact = Boolean(spatial && compactReview.matches);
  const modal = compact && toolsOpen;
  const sidebar = $('map-tools');
  document.body.dataset.toolsOpen = String(toolsOpen);
  document.body.dataset.navigation = viewer?.flying ? 'fly' : viewer?.navigationMode ?? 'orbit';
  $('toggle-tools').hidden = !spatial;
  $('toggle-tools').setAttribute('aria-expanded', String(toolsOpen));
  sidebar.hidden = Boolean(spatial && !toolsOpen);
  $('tools-backdrop').hidden = !modal;
  document.querySelector('.workspace').inert = modal;
  sidebar.toggleAttribute('aria-modal', modal);
  if (modal) {
    sidebar.setAttribute('aria-modal', 'true');
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-labelledby', 'tools-title');
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-labelledby');
  }
  // Keep the original actions and listeners, simply move them into the phone drawer.
  const fileDestination = compact ? $('mobile-file-actions') : topbar;
  if (fileActions.parentElement !== fileDestination) {
    if (compact) fileDestination.prepend(fileActions);
    else fileDestination.append(fileActions);
  }
  for (const action of extraActions) {
    const destination = compact ? $('mobile-extra-actions') : canvasActions;
    if (action.parentElement !== destination) destination.append(action);
  }
  $('mobile-navigation').hidden = !review;
  $('flight-controls').hidden = !review || !viewer.flying;
  $('fly-mode').setAttribute('aria-pressed', String(Boolean(viewer?.flying)));
  for (const button of document.querySelectorAll('button[data-navigation]')) {
    button.setAttribute('aria-pressed', String(button.dataset.navigation === document.body.dataset.navigation));
  }
  $('review-stats').hidden = !review || !$('show-stats').checked;
}

function setToolsOpen(open, restoreFocus = false) {
  stopTouchMovement();
  toolsOpen = open;
  syncReviewChrome();
  if (open && spatial && compactReview.matches) $('close-tools').focus({preventScroll:true});
  else if (restoreFocus && spatial) $('toggle-tools').focus({preventScroll:true});
}

function setNavigation(mode) {
  const viewer = spatial?.viewer;
  if (!viewer?.review) return;
  stopTouchMovement();
  viewer.toggleFlight(mode === 'fly');
  if (mode !== 'fly') viewer.setNavigationMode(mode);
  syncReviewChrome();
  setStatus(viewer.hint);
}

function updateTouchMovement() {
  const held = new Set(touchHolds.values());
  spatial?.viewer.setTouchMotion?.({
    forward: Number(held.has('forward')) - Number(held.has('back')),
    strafe: Number(held.has('right')) - Number(held.has('left')),
    vertical: Number(held.has('up')) - Number(held.has('down')),
  });
  for (const button of document.querySelectorAll('[data-motion]')) button.dataset.held = String(held.has(button.dataset.motion));
}

function stopTouchMovement() {
  touchHolds.clear();
  updateTouchMovement();
}

try {
  const draft = JSON.parse(localStorage.getItem(storageKey));
  if (draft) {
    map = validateMap(draft.map);
    origin = draft.origin;
    edited = draft.edited === true;
  }
} catch { /* A draft from another format cannot replace a valid map. */ }

function svg(tag, attrs = {}) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
  return node;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, className = 'button', type = 'button') {
  const node = element('button', label, className);
  node.type = type;
  if (action) node.addEventListener('click', action);
  return node;
}

function link(label, href, className = 'button') {
  const node = element('a', label, className);
  node.href = href;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

function setStatus(message) {
  $('canvas-status').textContent = message;
}

function remember() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ map, origin, edited }));
    $('draft-status').textContent = origin?.pull ? 'Draft also saved to a GitHub branch' : 'Draft saved in this browser';
  } catch {
    $('draft-status').textContent = 'Browser storage is unavailable. Export to keep this draft.';
  }
}

function openMap(newMap, source = null) {
  if (edited && !window.confirm('Replace the current browser draft? Export it first if you need to keep a copy.')) return false;
  const validated = validateMap(newMap);
  mapLoad += 1;
  stopTouchMovement();
  spatial?.viewer.dispose();
  spatial = null;
  map = validated;
  origin = source;
  edited = false;
  selectedId = null;
  previous.length = 0;
  next.length = 0;
  fit();
  remember();
  render();
  return true;
}

async function showModel(blob, title, source, generation, viewSettings, getCollision) {
  const key = reviewKey(source?.file ?? title);
  const viewer = await createGlbViewer(blob, title, (message) => {
    if (spatial?.viewer === viewer) setStatus(message);
  }, { ...defaultReviewView(key), ...viewSettings }, (name) => {
    if (spatial?.viewer === viewer) showReviewSelection(name);
  }, (stats) => {
    if (spatial?.viewer === viewer) renderReviewStats(stats);
  }, getCollision);
  if (generation !== mapLoad) {
    viewer.dispose();
    return false;
  }
  showSpatial(viewer, title, source, key);
  return true;
}

const reviewDefaults = {collision:false, boundary:false, wireframe:false, collisionSurfaces:false,
  players:false, clutter:false, flags:true, crowd:true, crowdAnimation:true, scoreboard:true,
  cutaway:false, subCutaway:false, effects:false, kelp:true, hullKelpOnly:false,
  caustics:'woven', 'review-lighting':'studio'};
const count = new Intl.NumberFormat();

function renderReviewStats(stats) {
  const fps = stats.fps === null ? 'Idle' : count.format(stats.fps) + ' FPS';
  $('review-stats').textContent = [
    count.format(stats.drawCalls) + ' draw calls · ' + fps,
    count.format(stats.submittedTriangles) + ' submitted triangles',
    count.format(stats.mapTriangles) + ' map triangles',
    count.format(stats.meshes) + ' meshes · ' + count.format(stats.instances) + ' instances',
    count.format(stats.geometries) + ' geometries · ' + count.format(stats.textures) + ' textures',
  ].join('\n');
}

function showSpatial(viewer, title, source, key) {
  stopTouchMovement();
  spatial?.viewer.dispose();
  const profile = viewer.review?.profile;
  if (profile === 'crown' || profile === 'faceoff') key = profile;
  spatial = { title, source, viewer, key };
  $('model-viewport').replaceChildren(viewer.element);
  $('survey-view').replaceChildren(new Option('Overview', 'overview'));
  if (viewer.review?.hasStart) $('survey-view').add(new Option('Starting view', 'start'));
  for (const [id, name] of viewer.review?.survey ?? []) $('survey-view').add(new Option(name, id));
  $('survey-view').value = viewer.review?.hasStart ? 'start' : 'overview';
  $('review-lighting').replaceChildren(...Object.entries(reviewLighting(profile ?? defaultReviewView(key).profile))
    .map(([value, [label]]) => new Option(label, value)));
  $('fly-mode').setAttribute('aria-pressed', 'false');
  $('review-stats').textContent = '';
  showReviewSelection(null);
  render();
  if (!viewer.review) return;
  let saved;
  try { saved = JSON.parse(localStorage.getItem('gunfight:review:' + key)); } catch { /* Storage is optional. */ }
  const defaults = profile === 'crown' ? {...reviewDefaults, cutaway:true, clutter:true} :
    profile === 'faceoff' ? {...reviewDefaults, clutter:true, players:true} : reviewDefaults;
  for (const [id, fallback] of Object.entries(defaults)) {
    const input = $(id);
    const value = typeof saved?.[id] === typeof fallback ? saved[id] : fallback;
    if (input.type === 'checkbox') input.checked = value;
    else input.value = [...input.options].some(option => option.value === value) ? value : fallback;
  }
  for (const id of Object.keys(reviewDefaults)) {
    const option = $(id).closest('label');
    if (!option.hidden) applyReviewSetting(id);
  }
}

function applyReviewSetting(id) {
  const viewer = spatial?.viewer;
  if (!viewer?.review) return;
  const checked = $(id).checked;
  if (id === 'wireframe') viewer.setWireframe(checked);
  else if (id === 'boundary') viewer.setBoundary(checked);
  else if (id === 'cutaway') viewer.setCutaway(checked);
  else if (id === 'subCutaway') viewer.setSubCutaway(checked);
  else if (id === 'crowdAnimation') viewer.setCrowdAnimation(checked);
  else if (id === 'effects' || id === 'caustics') viewer.setWater($('effects').checked, $('caustics').value);
  else if (id === 'review-lighting') viewer.setLighting($(id).value);
  else if (id === 'collision' || id === 'collisionSurfaces') {
    viewer.setCollision(id, checked).catch(() => {
      if (spatial?.viewer !== viewer) return;
      $(id).checked = false;
      saveReviewSettings();
    });
  } else viewer.setLayer(id, checked);
}

function saveReviewSettings() {
  if (!spatial?.key) return;
  const values = Object.fromEntries(Object.keys(reviewDefaults).map(id => {
    const input = $(id);
    return [id, input.type === 'checkbox' ? input.checked : input.value];
  }));
  try { localStorage.setItem('gunfight:review:' + spatial.key, JSON.stringify(values)); } catch { /* Storage is optional. */ }
}

function showReviewSelection(name) {
  $('review-selected').textContent = name ?? 'Click an item to inspect it.';
  $('clear-review-selection').hidden = !name;
  $('isolate-review').disabled = !name;
  $('isolate-review').checked = false;
  $('frame-review-selection').disabled = !name;
}

function record(before) {
  previous.push(before);
  if (previous.length > 80) previous.shift();
  next.length = 0;
  edited = true;
  remember();
  render();
}

function update(change) {
  const before = structuredClone(map);
  change(map);
  try {
    map = validateMap(map);
    record(before);
  } catch (error) {
    map = before;
    render();
    setStatus(error.message);
  }
}

function goHistory(from, to) {
  if (!from.length) return;
  to.push(map);
  map = from.pop();
  edited = true;
  remember();
  render();
}

function fit() {
  const padding = Math.max(map.width, map.height) * .075;
  view = { x: -padding, y: -padding, w: map.width + 2 * padding, h: map.height + 2 * padding };
  draw();
}

function zoom(factor, center = { x: view.x + view.w / 2, y: view.y + view.h / 2 }) {
  if (view.w * factor < 3 || view.w * factor > map.width * 4) return;
  view = {
    x: center.x + (view.x - center.x) * factor,
    y: center.y + (view.y - center.y) * factor,
    w: view.w * factor, h: view.h * factor,
  };
  draw();
}

function point(event) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(canvas.getScreenCTM().inverse());
}

function draw() {
  if (!view) return;
  canvas.dataset.tool = activeTool;
  canvas.setAttribute('viewBox', [view.x, view.y, view.w, view.h].join(' '));
  const defs = svg('defs');
  const minor = svg('pattern', { id: 'minor-grid', width: 1, height: 1, patternUnits: 'userSpaceOnUse' });
  minor.append(svg('path', { d: 'M1 0H0V1', fill: 'none', stroke: '#354348', 'stroke-width': .05 }));
  const major = svg('pattern', { id: 'major-grid', width: 4, height: 4, patternUnits: 'userSpaceOnUse' });
  major.append(svg('rect', { width: 4, height: 4, fill: 'url(#minor-grid)' }),
    svg('path', { d: 'M4 0H0V4', fill: 'none', stroke: '#506064', 'stroke-width': .08 }));
  defs.append(minor, major);
  const width = map.width;
  const height = map.height;
  const frame = svg('rect', { width, height, fill: '#222f33', stroke: '#7b9297', 'stroke-width': .12 });
  const grid = svg('rect', { width, height, fill: 'url(#major-grid)', 'pointer-events': 'none' });
  canvas.replaceChildren(defs, frame, grid);
  for (const obj of map.objects) {
    const mode = types[obj.type];
    const group = svg('g', { 'data-id': obj.id });
    const title = svg('title');
    title.textContent = obj.name;
    const selected = selectedId === obj.id;
    const attrs = { fill: mode.fill, stroke: selected ? '#e4f9b9' : mode.color, 'stroke-width': selected ? .23 : .12 };
    if (mode.rectangle) group.append(svg('rect', { ...attrs, x: obj.x, y: obj.y, width: obj.width, height: obj.height, rx: .08 }));
    else if (obj.type === 'spawn') {
      group.append(svg('circle', { ...attrs, cx: obj.x, cy: obj.y, r: .65 }),
        svg('circle', { cx: obj.x, cy: obj.y, r: .18, fill: mode.color }));
    } else {
      group.append(svg('rect', { ...attrs, x: obj.x - .5, y: obj.y - .5, width: 1, height: 1, transform: 'rotate(45 ' + obj.x + ' ' + obj.y + ')' }));
    }
    group.append(title);
    if (mode.rectangle && obj.width >= 4 && obj.height >= 3) {
      const label = svg('text', { x: obj.x + obj.width / 2, y: obj.y + obj.height / 2, fill: '#b5d6ce', 'text-anchor': 'middle',
        'dominant-baseline': 'middle', 'font-size': .72, 'pointer-events': 'none' });
      label.textContent = obj.name.length > 17 ? obj.name.slice(0, 16) + '…' : obj.name;
      group.append(label);
    }
    canvas.append(group);
  }
}

function selected() {
  return map.objects.find((obj) => obj.id === selectedId);
}

function choose(id, focusObject = false) {
  selectedId = id;
  render();
  if (focusObject) [...$('objects').querySelectorAll('button')].find((node) => node.dataset.id === id)?.focus();
}

function field(label, value, type, change) {
  const wrapper = element('label', label, 'field');
  const input = element('input');
  input.type = type;
  input.value = value;
  if (type === 'number') input.step = '.01';
  else input.maxLength = 80;
  input.addEventListener('change', () => change(type === 'number' ? input.valueAsNumber : input.value.trim()));
  wrapper.append(input);
  return wrapper;
}

function render() {
  const source = activeSource();
  const review = spatial?.viewer.review;
  document.body.dataset.view = spatial ? spatial.viewer.url ? 'walkthrough' : 'review' : 'plan';
  $('map-title').textContent = spatial?.title ?? map.name;
  $('map-source').textContent = source?.ref?.startsWith('map-draft/') ? 'Working draft' : source ? 'Shared map' : 'Local preview';
  $('map-select').value = mapChoices.some((choice) => choice.key === choiceKey()) ? choiceKey() : '';
  $('model-viewport').hidden = !spatial;
  $('return-2d').hidden = !spatial;
  $('review-controls').hidden = !review;
  $('roof-option').hidden = !review?.hasRoof;
  $('cutaway-label').textContent = review?.deepSix ? 'Ship cutaway' :
    review?.profile === 'crown' ? 'Hide overhead structure and lights' : 'Hide roof';
  $('boundary-option').hidden = !review?.hasBoundary;
  $('collision-option').hidden = $('collisionSurfaces-option').hidden = !review?.hasCollision;
  $('subCutaway-option').hidden = !review?.hasSub;
  $('effects-option').hidden = $('caustics-option').hidden = !review?.deepSix;
  for (const layer of ['players','clutter','flags','crowd','scoreboard','kelp','hullKelpOnly']) {
    $(layer+'-option').hidden = !review?.layersFound.has(layer);
  }
  $('crowdAnimation-option').hidden = !review?.hasCrowdAnimation;
  $('review-map-options').hidden = !review?.hasRoof && !review?.hasSub && !review?.deepSix && !review?.layersFound.has('kelp');
  $('fullscreen-model').hidden = !spatial || !document.documentElement.requestFullscreen;
  $('edit-placement').hidden = !review || !source || mapKey(source.file) !== 'scud-hunt';
  const walkthrough = $('open-walkthrough');
  walkthrough.hidden = !spatial?.viewer.url;
  if (spatial?.viewer.url) walkthrough.href = spatial.viewer.url;
  else walkthrough.removeAttribute('href');
  syncReviewChrome();
  canvas.style.display = spatial ? 'none' : '';
  $('view-label').textContent = spatial ? '3D view' : 'Top view';
  $('canvas-zoom').hidden = Boolean(spatial);
  $('snap-control').hidden = Boolean(spatial);
  $('map-properties').hidden = Boolean(spatial);
  for (const id of ['save-map', 'export-map', 'name', 'width', 'height', 'description']) $(id).disabled = Boolean(spatial);
  if (spatial) {
    $('undo').disabled = true;
    $('redo').disabled = true;
    $('tools').hidden = true;
    $('objects').replaceChildren();
    $('object-count').textContent = '';
    $('selection').replaceChildren(element('p', 'Edit the original 3D map in Codex or Godot and push a new GLB to update this preview.', 'hint'));
    setStatus(spatial.viewer.hint ?? 'Use the walkthrough’s controls to inspect the map.');
    return;
  }
  $('tools').hidden = false;
  $('name').value = map.name;
  $('width').value = map.width;
  $('height').value = map.height;
  $('description').value = map.description;
  $('object-count').textContent = map.objects.length;
  $('undo').disabled = !previous.length;
  $('redo').disabled = !next.length;
  const active = selected();
  $('objects').replaceChildren(...map.objects.map((obj) => {
    const li = element('li');
    const btn = button('', () => choose(obj.id, true), 'object-button');
    btn.dataset.id = obj.id;
    btn.setAttribute('aria-pressed', String(obj.id === selectedId));
    btn.append(element('span', types[obj.type].glyph, 'glyph'), element('span', obj.name));
    li.append(btn);
    return li;
  }));
  const panel = $('selection');
  if (!active) {
    panel.replaceChildren(element('p', 'Select an object to edit its properties.', 'hint'));
  } else {
    const edit = (key) => (value) => update(() => { active[key] = value; });
    const coords = element('div', '', 'split');
    coords.append(field('X', active.x, 'number', edit('x')), field('Y', active.y, 'number', edit('y')));
    panel.replaceChildren(element('p', types[active.type].name, 'selection-title'), field('Label', active.name, 'text', edit('name')), coords);
    if (types[active.type].rectangle) {
      const size = element('div', '', 'split');
      size.append(field('Width', active.width, 'number', edit('width')), field('Height', active.height, 'number', edit('height')));
      panel.append(size);
    }
    panel.append(button('Delete object', removeObject, 'button danger'));
  }
  for (const node of $('tools').children) node.setAttribute('aria-pressed', String(node.dataset.tool === activeTool));
  draw();
  const hint = instructions[activeTool] ?? 'Click the grid to place ' + modes[activeTool].name.toLowerCase();
  setStatus(map.width + ' × ' + map.height + ' units · ' + hint);
}

function removeObject() {
  const id = selectedId;
  if (!selected()) return;
  selectedId = null;
  update((current) => { current.objects = current.objects.filter((obj) => obj.id !== id); });
}

function selectTool(tool) {
  activeTool = tool;
  render();
}

function makeTool(tool, config) {
  const node = button('', () => selectTool(tool), 'tool');
  node.dataset.tool = tool;
  node.append(element('span', config.glyph, 'glyph'), element('span', config.name));
  return node;
}

function place(at) {
  if (at.x < 0 || at.y < 0 || at.x > map.width || at.y > map.height) return;
  if (map.objects.length >= 500) { setStatus('This map already has 500 objects.'); return; }
  const config = types[activeTool];
  const quantize = $('snap').checked ? Math.round : round;
  const id = crypto.randomUUID();
  const count = map.objects.filter((item) => item.type === activeTool).length;
  const obj = { type: activeTool, id, name: config.name + ' ' + (count + 1), x: quantize(at.x), y: quantize(at.y) };
  if (config.rectangle) {
    obj.width = config.width;
    obj.height = config.height;
    obj.x = clamp(obj.x, 0, map.width - obj.width);
    obj.y = clamp(obj.y, 0, map.height - obj.height);
  }
  selectedId = id;
  update((current) => current.objects.push(obj));
}

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || gesture) return;
  const at = point(event);
  if (activeTool === 'pan') {
    const matrix = canvas.getScreenCTM();
    gesture = { type: 'pan', id: event.pointerId, x: event.clientX, y: event.clientY, view: { ...view }, scale: matrix.a };
  } else if (activeTool === 'select') {
    const id = event.target.closest('[data-id]')?.dataset.id;
    choose(id || null);
    const obj = selected();
    if (!obj) return;
    gesture = { type: 'move', id: event.pointerId, x: at.x, y: at.y, objectX: obj.x, objectY: obj.y, before: structuredClone(map), object: obj };
  } else {
    place(at);
    return;
  }
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (gesture?.id !== event.pointerId) return;
  if (gesture.type === 'pan') {
    view.x = gesture.view.x - (event.clientX - gesture.x) / gesture.scale;
    view.y = gesture.view.y - (event.clientY - gesture.y) / gesture.scale;
  } else {
    const at = point(event);
    const obj = gesture.object;
    const quantize = $('snap').checked ? Math.round : round;
    const rectangle = types[obj.type].rectangle;
    obj.x = clamp(quantize(gesture.objectX + at.x - gesture.x), 0, map.width - (rectangle ? obj.width : 0));
    obj.y = clamp(quantize(gesture.objectY + at.y - gesture.y), 0, map.height - (rectangle ? obj.height : 0));
  }
  draw();
});

function finishGesture(event, canceled) {
  if (gesture?.id !== event.pointerId) return;
  const completed = gesture;
  gesture = null;
  if (completed.type !== 'move') return;
  if (canceled) {
    map = completed.before;
    render();
  } else if (completed.object.x !== completed.objectX || completed.object.y !== completed.objectY) {
    record(completed.before);
  }
}
canvas.addEventListener('pointerup', (event) => finishGesture(event, false));
canvas.addEventListener('pointercancel', (event) => finishGesture(event, true));
canvas.addEventListener('lostpointercapture', (event) => finishGesture(event, true));
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  zoom(event.deltaY > 0 ? 1.15 : 1 / 1.15, point(event));
}, { passive: false });

function showDialog(title, content, actions, submit) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...content);
  $('dialog-actions').replaceChildren(...actions);
  formAction = submit;
  if (!dialog.open) dialog.showModal();
}

function dialogError(error) {
  const existing = $('dialog-body').querySelector('[role=alert]');
  if (existing) existing.remove();
  const line = element('p', error.message || String(error), 'danger');
  line.setAttribute('role', 'alert');
  $('dialog-body').append(line);
}

function exportMap() {
  const url = URL.createObjectURL(new Blob([serialize(map)], { type: 'application/json' }));
  const anchor = element('a');
  anchor.href = url;
  anchor.download = (slug(map.name) || 'gunfight-map') + '.map.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importMap() {
  const label = element('label', 'Map JSON', 'field');
  const textarea = element('textarea');
  textarea.rows = 8;
  textarea.placeholder = 'Paste a GunFight map file or choose a file.';
  label.append(textarea);
  showDialog('Import map', [label], [
    button('Choose file', () => $('file-input').click()), button('Import', null, 'button primary', 'submit'),
  ], () => {
    openMap(JSON.parse(textarea.value));
    dialog.close();
  });
}

async function refreshRepo() {
  if (!connectedLibrary || refreshInFlight) return;
  refreshInFlight = true;
  const currentLibrary = connectedLibrary;
  const signal = access.signal;
  try {
    const items = await currentLibrary.list(signal);
    if (signal.aborted) return;
    $('repo-state').textContent = items.length ? 'Checks GitHub every 25 seconds while open.' : 'No shared maps or drafts yet.';
    mapChoices = items;
    const select = $('map-select');
    const choices = [new Option(items.length ? 'Choose a map' : 'No maps available', '')];
    for (const item of items) {
      const label = item.key.replaceAll('-', ' ');
      choices.push(new Option(label + (item.ref === 'main' ? '' : ' (working draft)'), item.key));
    }
    select.replaceChildren(...choices);
    select.disabled = !items.length;
    select.value = items.some((choice) => choice.key === choiceKey()) ? choiceKey() : '';
    const source = activeSource();
    const current = source && items.find((item) => item.key === choiceKey());
    if (!current || ((source.ref ?? 'main') === current.ref && (source.revision ?? source.sha) === current.revision)) return;
    if (!spatial && (edited || gesture)) {
      $('repo-state').textContent = 'New GitHub revision available. Your draft is still open.';
    } else {
      await loadSharedMap(current, true);
    }
  } catch (error) {
    if (!signal.aborted) {
      if (session && error.status === 401) resetConnection();
      $('repo-state').textContent = error.message;
    }
  } finally {
    refreshInFlight = false;
  }
}

async function loadSharedMap(choice, quiet = false) {
  if (quiet && manualLoad !== null) return;
  const currentLoad = ++mapLoad;
  if (!quiet) manualLoad = currentLoad;
  try {
    if (!connectedLibrary) return;
    const signal = access.signal;
    const result = await connectedLibrary.load(choice, signal);
    const superseded = () => signal.aborted || currentLoad !== mapLoad ||
      (quiet && ((!spatial && (edited || gesture)) || choiceKey() !== choice.key));
    if (superseded()) {
      await result.response?.body?.cancel();
      return;
    }
    const source = { file: result.file, ref: choice.ref, revision: result.revision ?? choice.revision };
    let opened;
    if (result.format === 'walkthrough') {
      showSpatial(createWalkthrough(result.url, choice.key.replaceAll('-', ' ')), choice.key.replaceAll('-', ' '), source);
      opened = true;
    } else if (result.format === 'glb') {
      setStatus('Downloading 3D model…');
      const blob = await result.response.blob();
      if (superseded()) return;
      opened = await showModel(blob, choice.key.replaceAll('-', ' '), source, currentLoad, result.view, result.getCollision);
    } else {
      opened = openMap(result.map, source);
    }
    if (opened) {
      const latest = $('latest-map');
      latest.textContent = 'View current map on GitHub ↗';
      latest.href = fileUrl(result.file, choice.ref);
      latest.hidden = false;
      if (quiet) setStatus('Loaded the latest GitHub revision.');
    }
  } catch (error) {
    if (currentLoad === mapLoad && error.name !== 'AbortError') setStatus(error.message);
  } finally {
    if (manualLoad === currentLoad) manualLoad = null;
    if (manualLoad === null) $('map-select').value = mapChoices.some((item) => item.key === choiceKey()) ? choiceKey() : '';
  }
}

function resetConnection() {
  access?.abort();
  connectedLibrary = null;
  mapChoices = [];
  $('connect-github').textContent = session || signInSite ? 'Sign in with GitHub' : 'Connect';
  $('disconnect-github').hidden = true;
  $('repo-state').textContent = 'Open the private GitHub repo to see the latest shared maps.';
  $('map-select').replaceChildren(new Option('Connect to load maps', ''));
  $('map-select').disabled = true;
}

async function disconnectGithub() {
  try {
    if (session) await session.signOut();
    resetConnection();
  } catch (error) {
    $('repo-state').textContent = error.message;
  }
}

async function useLibrary(library) {
  access?.abort();
  access = new AbortController();
  connectedLibrary = library;
  $('connect-github').textContent = 'Refresh';
  $('disconnect-github').hidden = false;
  await refreshRepo();
  const requested = mapChoices.find((item) => item.key === mapKey(requestedMap ?? ''));
  if (requested && !edited && choiceKey() !== requested.key) await loadSharedMap(requested);
}

function connectGithub() {
  if (connectedLibrary) {
    spatial?.viewer.reload?.();
    void refreshRepo();
    return;
  }
  if (session || signInSite) {
    const url = new URL('/login', session ? location.origin : signInSite);
    const file = activeSource()?.file ?? requestedMap;
    if (isMapFilename(file ?? '')) url.searchParams.set('map', file);
    location.assign(url);
    return;
  }
  const label = element('label', 'Repository token', 'field');
  const input = element('input');
  input.type = 'password';
  input.autocomplete = 'off';
  input.required = true;
  label.append(input);
  const tokenUrl = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
    name: 'GunFight Map Editor', target_name: 'AfterHoursStudiosOfficial', contents: 'read', expires_in: '7',
  });
  showDialog('Connect your private map library', [
    element('p', 'For live updates in this tab, use a GitHub App user token or a fine-grained token scoped to GunFight-Maps with Contents read access. The token stays in this tab’s memory and is sent only to GitHub.'),
    label,
    element('p', 'The repo owner can create a fine-grained token. Collaborators can open the private repo with their own GitHub account and import a map directly.'),
  ], [
    link('Open GitHub repo ↗', repo),
    link('Create limited token ↗', tokenUrl),
    button('Connect', null, 'button primary', 'submit'),
  ], async () => {
    const token = input.value.trim();
    input.value = '';
    if (!isRepositoryToken(token)) throw new Error('Enter a fine-grained GitHub token or a GitHub App user token.');
    const candidate = privateLibrary(token);
    await candidate.verify();
    dialog.close();
    await useLibrary(candidate);
  });
}

function saveMap() {
  remember();
  const filename = origin?.file ?? (slug(map.name) || 'gunfight-map') + '.map.json';
  const copy = button('Copy JSON', async () => {
    try { await navigator.clipboard.writeText(serialize(map)); copy.textContent = 'Copied'; }
    catch { dialogError(new Error('Clipboard access is unavailable. Use Export JSON instead.')); }
  });
  const address = origin?.file ? fileUrl(filename, origin.ref, 'edit') : repo + '/new/main?filename=maps/' + encodeURIComponent(filename);
  showDialog('Save map draft', [
    element('p', 'Your draft is saved in this browser. Copy the JSON and open GitHub to save it to the map’s working branch.'),
    element('p', 'maps/' + filename, 'hint'),
  ], [copy, button('Export JSON', exportMap), link('Open GitHub ↗', address, 'button primary')]);
}

$('tools').append(...Object.entries(modes).map(([mode, config]) => makeTool(mode, config)));
$('new-map').addEventListener('click', () => openMap(blankMap()));
$('load-example').addEventListener('click', () => openMap(exampleMap()));
$('import-map').addEventListener('click', importMap);
$('import-model').addEventListener('click', () => $('model-input').click());
$('toggle-tools').addEventListener('click', () => setToolsOpen(!toolsOpen, true));
$('close-tools').addEventListener('click', () => setToolsOpen(false, true));
$('tools-backdrop').addEventListener('click', () => setToolsOpen(false, true));
$('show-stats').addEventListener('change', () => { statsChosen = true; syncReviewChrome(); });
compactReview.addEventListener('change', () => {
  const restoreFocus = $('map-tools').contains(document.activeElement);
  if (!statsChosen) $('show-stats').checked = !compactReview.matches;
  setToolsOpen(!compactReview.matches, restoreFocus);
});
document.addEventListener('keydown', (event) => {
  if (!spatial || !toolsOpen || dialog.open) return;
  if (event.key === 'Escape') { event.preventDefault(); setToolsOpen(false, true); return; }
  if (event.key !== 'Tab' || !compactReview.matches) return;
  const items = [...$('map-tools').querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')]
    .filter(node => node.getClientRects().length);
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && (document.activeElement === first || !$('map-tools').contains(document.activeElement))) {
    event.preventDefault(); last?.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !$('map-tools').contains(document.activeElement))) {
    event.preventDefault(); first?.focus();
  }
});
for (const button of document.querySelectorAll('button[data-navigation]')) {
  button.addEventListener('click', () => setNavigation(button.dataset.navigation));
}
for (const button of document.querySelectorAll('[data-motion]')) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !spatial?.viewer.flying) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touchHolds.set(event.pointerId, button.dataset.motion);
    updateTouchMovement();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, (event) => {
    touchHolds.delete(event.pointerId);
    updateTouchMovement();
  });
  button.addEventListener('keydown', (event) => {
    if (![' ', 'Enter'].includes(event.key) || !spatial?.viewer.flying) return;
    event.preventDefault();
    touchHolds.set('key:' + button.dataset.motion, button.dataset.motion);
    updateTouchMovement();
  });
  button.addEventListener('keyup', (event) => {
    if (![' ', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    touchHolds.delete('key:' + button.dataset.motion);
    updateTouchMovement();
  });
  button.addEventListener('blur', () => { touchHolds.delete('key:' + button.dataset.motion); updateTouchMovement(); });
  button.addEventListener('contextmenu', event => event.preventDefault());
}
window.addEventListener('blur', stopTouchMovement);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopTouchMovement(); });
$('review-zoom-in').addEventListener('click', () => spatial?.viewer.zoomBy?.(.8));
$('review-zoom-out').addEventListener('click', () => spatial?.viewer.zoomBy?.(1.25));
$('review-home').addEventListener('click', () => $('reset-model-view').click());
$('fly-mode').addEventListener('click', () => {
  setNavigation(spatial?.viewer.flying ? 'orbit' : 'fly');
  if (compactReview.matches) {
    setToolsOpen(false);
    spatial?.viewer.element.focus({preventScroll:true});
  }
});
$('reset-model-view').addEventListener('click', () => {
  stopTouchMovement();
  spatial?.viewer.resetCamera?.();
  syncReviewChrome();
});
$('survey-view').addEventListener('change', (event) => {
  stopTouchMovement();
  spatial?.viewer.setPreset?.(event.target.value);
  syncReviewChrome();
});
$('cutaway').addEventListener('change', (event) => {
  if (event.target.checked && spatial?.viewer.review?.profile !== 'crown') {
    $('survey-view').value = 'overview';
    spatial?.viewer.setPreset?.('overview');
    stopTouchMovement();
    syncReviewChrome();
  }
});
for (const id of Object.keys(reviewDefaults)) $(id).addEventListener('change', () => {
  applyReviewSetting(id);
  saveReviewSettings();
});
$('isolate-review').addEventListener('change', (event) => spatial?.viewer.setIsolation?.(event.target.checked));
$('clear-review-selection').addEventListener('click', () => spatial?.viewer.clearSelection?.());
$('frame-review-selection').addEventListener('click', () => {
  stopTouchMovement();
  spatial?.viewer.frameSelection?.();
  syncReviewChrome();
});
$('fullscreen-model').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen?.();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else setStatus('The map already fills the available browser screen.');
  } catch { setStatus('Full screen is unavailable in this browser.'); }
});
document.addEventListener('fullscreenchange', () => {
  $('fullscreen-model').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});
$('return-2d').addEventListener('click', () => {
  mapLoad += 1;
  stopTouchMovement();
  spatial?.viewer.dispose();
  spatial = null;
  render();
});
$('save-map').addEventListener('click', saveMap);
$('export-map').addEventListener('click', exportMap);
$('connect-github').addEventListener('click', connectGithub);
$('disconnect-github').addEventListener('click', disconnectGithub);
$('map-select').addEventListener('change', (event) => {
  const choice = mapChoices.find((item) => item.key === event.target.value);
  if (choice) {
    if (compactReview.matches && spatial) setToolsOpen(false, true);
    void loadSharedMap(choice);
  }
});

$('model-input').addEventListener('change', async (event) => {
  const blob = event.target.files[0];
  event.target.value = '';
  if (!blob) return;
  const generation = ++mapLoad;
  try {
    const shown = await showModel(blob, mapKey(blob.name).replaceAll('-', ' '), null, generation);
    if (shown && compactReview.matches) setToolsOpen(false, true);
  }
  catch (error) { if (generation === mapLoad) setStatus(error.message); }
});
$('undo').addEventListener('click', () => goHistory(previous, next));
$('redo').addEventListener('click', () => goHistory(next, previous));
$('fit').addEventListener('click', fit);
$('zoom-in').addEventListener('click', () => zoom(.8));
$('zoom-out').addEventListener('click', () => zoom(1.25));
$('file-input').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('Choose a JSON file smaller than 2 MB.');
    openMap(JSON.parse(await file.text()));
    dialog.close();
  } catch (error) { dialogError(error); }
});
$('dialog-close').addEventListener('click', () => dialog.close());
$('dialog-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!formAction) return;
  const submitter = event.submitter;
  if (submitter) submitter.disabled = true;
  try { await formAction(); }
  catch (error) { dialogError(error); }
  finally { if (submitter) submitter.disabled = false; }
});
for (const key of ['name', 'width', 'height', 'description']) {
  $(key).addEventListener('change', () => update((current) => {
    current[key] = $(key).type === 'number' ? $(key).valueAsNumber : $(key).value.trim();
  }));
}
document.addEventListener('keydown', (event) => {
  if (spatial || dialog.open || event.target.matches('input, textarea, select')) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) goHistory(next, previous); else goHistory(previous, next);
  }
  if (event.key === 'Delete') removeObject();
  if (event.key === 'Escape') choose(null);
});
fit();
render();
remember();
if (session || signInSite) $('connect-github').textContent = 'Sign in with GitHub';
if (session) {
  const auth = new URL(location.href).searchParams.get('auth');
  if (auth === 'access') $('repo-state').textContent = 'GitHub sign-in finished, but the app could not confirm access to GunFight-Maps.';
  if (auth === 'verify') $('repo-state').textContent = 'GitHub sign-in finished, but the repository check failed. Try again shortly.';
  if (auth === 'retry') $('repo-state').textContent = 'GitHub sign-in did not finish. Try signing in again.';
  void session.status().then(({ connected }) => {
    if (connected) return useLibrary(session);
  }).catch((error) => { $('repo-state').textContent = error.message; });
}
if (isMapFilename(requestedMap ?? '')) {
  const latest = $('latest-map');
  latest.textContent = 'Open requested map on GitHub ↗';
  latest.href = fileUrl(requestedMap);
  latest.hidden = false;
}
setInterval(() => { if (!document.hidden) void refreshRepo(); }, 25_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshRepo(); });
