import { fileUrl, isMapFilename, isRepositoryToken, mapKey, privateLibrary, repo } from './github.js';
import { sessionLibrary, signInSite } from './sign-in.js';
import { createGlbViewer, createWalkthrough } from './viewer-3d.js';
import { defaultReviewView, reviewKey, reviewLighting } from './review-profile.js';

const $ = (id) => document.getElementById(id);
const dialog = $('dialog');
const hostedSignIn = document.body.dataset.sessionAuth === 'true';
const session = hostedSignIn ? sessionLibrary() : null;
let spatial = null;
let formAction;
let connectedLibrary = null;
let access = null;
let refreshInFlight = null;
let mapChoices = [];
let mapLoad = 0;
let manualLoad = null;
const requestedKey = mapKey(new URL(location.href).searchParams.get('map') ?? '');
const requestedMap = isMapFilename(requestedKey + '.glb') ? requestedKey + '.glb' : null;
const lastMapStorage = 'gunfight:last-3d-map';
const activeSource = () => spatial?.source;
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
  const compact = compactReview.matches;
  const modal = compact && toolsOpen;
  const sidebar = $('map-tools');
  document.body.dataset.toolsOpen = String(toolsOpen);
  document.body.dataset.navigation = viewer?.flying ? 'fly' : viewer?.navigationMode ?? 'orbit';
  $('toggle-tools').hidden = false;
  $('toggle-tools').setAttribute('aria-expanded', String(toolsOpen));
  sidebar.hidden = !toolsOpen;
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
  if (open && compactReview.matches) $('close-tools').focus({preventScroll:true});
  else if (restoreFocus) $('toggle-tools').focus({preventScroll:true});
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

async function showModel(blob, title, source, generation, viewSettings, getCollision) {
  const key = reviewKey(source?.file ?? title);
  const viewer = await createGlbViewer(blob, title, (message) => {
    if (spatial?.viewer === viewer) setStatus(message);
  }, { ...defaultReviewView(key), ...viewSettings }, (name) => {
    if (spatial?.viewer === viewer) showReviewSelection(name);
  }, (stats) => {
    if (spatial?.viewer === viewer) renderReviewStats(stats);
  }, getCollision, { local: !source });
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
  if (!source) {
    $('latest-map').hidden = true;
    $('latest-map').removeAttribute('href');
  }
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

function render() {
  const source = activeSource();
  const review = spatial?.viewer.review;
  document.body.dataset.view = spatial?.viewer.url ? 'walkthrough' : 'review';
  $('map-title').textContent = spatial?.title ?? '3D maps';
  $('map-source').textContent = source?.ref?.startsWith('map-draft/') ? 'Working draft' : source ? 'Shared map' : spatial ? 'Local preview' : 'Map library';
  $('map-select').value = mapChoices.some((choice) => choice.key === choiceKey()) ? choiceKey() : '';
  $('model-viewport').hidden = !spatial;
  $('viewer-empty').hidden = Boolean(spatial);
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
  setStatus(spatial?.viewer.hint ?? (spatial ? 'Use the walkthrough’s controls to inspect the map.' : ''));
}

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

async function refreshRepo() {
  if (!connectedLibrary || refreshInFlight?.signal === access.signal) return;
  const currentLibrary = connectedLibrary;
  const signal = access.signal;
  const refresh = {library: currentLibrary, signal};
  refreshInFlight = refresh;
  try {
    const items = await currentLibrary.list(signal);
    if (signal.aborted || connectedLibrary !== currentLibrary) return;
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
    await loadSharedMap(current, true);
  } catch (error) {
    if (!signal.aborted) {
      if (session && error.status === 401) resetConnection();
      $('repo-state').textContent = error.message;
    }
  } finally {
    if (refreshInFlight === refresh) refreshInFlight = null;
  }
}

async function loadSharedMap(choice, quiet = false) {
  if (quiet && manualLoad !== null) return;
  const currentLoad = ++mapLoad;
  if (!quiet) manualLoad = currentLoad;
  try {
    if (!connectedLibrary) return;
    const signal = access.signal;
    if (!quiet) setStatus('Loading ' + choice.key.replaceAll('-', ' ') + '…');
    const result = await connectedLibrary.load(choice, signal);
    const superseded = () => signal.aborted || currentLoad !== mapLoad ||
      (quiet && choiceKey() !== choice.key);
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
      throw new Error('This map does not have a 3D preview. Choose another map.');
    }
    if (opened) {
      try { localStorage.setItem(lastMapStorage, choice.key); } catch { /* Storage is optional. */ }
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
  mapLoad += 1;
  manualLoad = null;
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
  const firstConnection = !access;
  const localChoiceStarted = firstConnection && mapLoad > 0;
  access?.abort();
  if (!firstConnection) {
    mapLoad += 1;
    manualLoad = null;
  }
  const connectionGeneration = mapLoad;
  access = new AbortController();
  const currentAccess = access;
  connectedLibrary = library;
  mapChoices = [];
  $('map-select').replaceChildren(new Option('Loading 3D maps…', ''));
  $('map-select').disabled = true;
  $('connect-github').textContent = 'Refresh';
  $('disconnect-github').hidden = false;
  await refreshRepo();
  if (access !== currentAccess || currentAccess.signal.aborted || connectedLibrary !== library) return;
  if (localChoiceStarted || mapLoad !== connectionGeneration) return;
  if (spatial || manualLoad !== null) return;
  let remembered;
  try { remembered = localStorage.getItem(lastMapStorage); } catch { /* Storage is optional. */ }
  const selected = mapChoices.find(item => item.key === requestedKey) ??
    mapChoices.find(item => item.key === remembered);
  if (selected) await loadSharedMap(selected);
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
    element('p', 'Collaborators can use their own GitHub account to open the shared 3D map library.'),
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

for (const id of ['import-model', 'empty-open-model']) $(id).addEventListener('click', () => $('model-input').click());
$('choose-map').addEventListener('click', () => setToolsOpen(true));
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
  if (!toolsOpen || dialog.open) return;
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
$('connect-github').addEventListener('click', connectGithub);
$('disconnect-github').addEventListener('click', disconnectGithub);
$('map-select').addEventListener('change', (event) => {
  const choice = mapChoices.find((item) => item.key === event.target.value);
  if (choice) {
    if (compactReview.matches) setToolsOpen(false, true);
    void loadSharedMap(choice);
  }
});

$('model-input').addEventListener('change', async (event) => {
  const blob = event.target.files[0];
  event.target.value = '';
  if (!blob) return;
  const generation = ++mapLoad;
  manualLoad = generation;
  setStatus('Opening 3D model…');
  try {
    const shown = await showModel(blob, mapKey(blob.name).replaceAll('-', ' '), null, generation);
    if (shown && compactReview.matches) setToolsOpen(false, true);
  }
  catch (error) { if (generation === mapLoad) setStatus(error.message); }
  finally {
    if (manualLoad === generation) manualLoad = null;
  }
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
render();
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
