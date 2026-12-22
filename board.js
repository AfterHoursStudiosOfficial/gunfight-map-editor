import { signInSite } from './sign-in.js';

// Tiers, top to bottom. "focus" is the saved key for Primary, kept from the first board version.
const ZONES = [
  ['focus', 'Primary maps', 'Your top picks, ranked. Top-left is #1. Any number.', 'Primary'],
  ['second', 'Secondary maps', 'The next tier, ranked the same way.', '2nd'],
  ['third', 'Third maps', 'Third tier.', '3rd'],
  ['fourth', 'Fourth maps', 'Fourth tier.', '4th'],
  ['fifth', 'Fifth maps', 'Fifth tier.', '5th'],
  ['bulk', 'Bulk maps', 'Every other map.', 'Bulk'],
  ['ideas', 'Map ideas', 'Maps nobody has built yet: a name and the special thing. Drag one up into a tier if you want it made.', 'Ideas'],
  ['trash', 'Trash bin', 'Maps and ideas you want gone. Drag one here to reject it; drag it out to bring it back.', 'Trash'],
];
const Z = ZONES.map((zone) => zone[0]);
const TIERS = ['focus', 'second', 'third', 'fourth', 'fifth'];
const POINTS = { focus: 5, second: 4, third: 3, fourth: 2, fifth: 1 };
const TOP = POINTS.second; // Primary or Secondary counts as ranked high.
const WHERE = { menu: 'Main menu', hidden: 'Hidden', range: 'Range', retired: 'Retired', idea: 'Idea' };
const $ = (id) => document.getElementById(id);
const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>';
const eye = (m) => `<button class="eye" type="button" data-eye aria-label="About ${esc(m.name)}">${EYE}</button>`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let data = null; // { me, catalog, people, ideas, lists }
let items = new Map();
let mine = null; // my editable list
let view = null; // a login or 'compare'
let saveTimer = 0, saving = false, again = false, notes = [];

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('on'), 1600);
}
function status(text, bad = false) {
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
}
const nameOf = (login) => data.people[login] || login;

// Every item exactly once; maps not placed go to Bulk, ideas not placed go to Ideas.
function normalise(list) {
  const seen = new Set();
  const out = {};
  for (const z of Z) {
    out[z] = [];
    for (const id of list?.[z] ?? []) if (items.has(id) && !seen.has(id)) { seen.add(id); out[z].push(id); }
  }
  for (const [id, item] of items) if (!seen.has(id)) out[item.idea ? 'ideas' : 'bulk'].push(id);
  for (const id of [...out.bulk]) if (items.get(id).idea) { out.bulk.splice(out.bulk.indexOf(id), 1); out.ideas.push(id); }
  for (const id of [...out.ideas]) if (!items.get(id).idea) { out.ideas.splice(out.ideas.indexOf(id), 1); out.bulk.push(id); }
  return out;
}
const hasPic = (m) => !m.idea || m.image;
const picUrl = (id, n) => {
  const name = id + (n ? '-' + (n + 1) : '');
  const v = data?.thumbs?.[name];
  return `/api/board/thumb/${encodeURIComponent(name)}${v ? '?v=' + v : ''}`;
};
const zoneOf = (list, id) => Z.find((z) => list[z].includes(id));

function tile(id, index, editable) {
  const m = items.get(id);
  const pic = !hasPic(m) ? '' : `<img src="${picUrl(id, 0)}" alt="" loading="lazy" decoding="async" width="400" height="250">`;
  const k = Z.indexOf(zoneOf(currentList(), id));
  const home = m.idea ? 'ideas' : 'bulk';
  const last = TIERS.length - 1;
  const z = Z[k];
  const up = TIERS[k - 1] ?? (z === 'bulk' || z === 'ideas' ? TIERS[last] : z === 'trash' ? home : null);
  const down = k < last ? Z[k + 1] : k === last ? home : z === 'bulk' || z === 'ideas' ? 'trash' : null;
  const label = (z) => ZONES[Z.indexOf(z)][3];
  return `<div class="tile${hasPic(m) ? '' : ' idea'}" tabindex="0" data-id="${esc(id)}" aria-label="${esc(m.name)}">
    <div class="ph">${pic}<span class="rank">${index + 1}</span><span class="nm">${esc(m.name)}</span>${editable ? `<button class="grip" aria-label="Drag ${esc(m.name)}" tabindex="-1">⠿</button>` : ''}</div>
    <div class="fx${m.special ? ' sp' : ''}">${eye(m)}<span>${m.special ? '<b aria-hidden="true">★</b> ' : ''}${esc(m.fx)}</span></div>
    <div class="meta"><span class="chip">${WHERE[m.where] ?? ''}</span>${editable ? `<span class="mv">
      <button data-a="prev" aria-label="Move ${esc(m.name)} earlier">◀</button><button data-a="next" aria-label="Move ${esc(m.name)} later">▶</button>
      ${up ? `<button data-a="to" data-z="${up}" aria-label="Move to ${label(up)}">▲ ${label(up)}</button>` : ''}
      ${down ? `<button data-a="to" data-z="${down}" aria-label="Move to ${label(down)}">▼ ${label(down)}</button>` : ''}</span>` : ''}</div>
  </div>`;
}

const currentList = () => view === data.me ? mine : normalise(data.lists[view]);

function renderTabs() {
  const logins = [...new Set([data.me, ...Object.keys(data.people), ...Object.keys(data.lists)])];
  $('who').innerHTML = logins.map((login) => `<button role="tab" data-v="${esc(login)}" aria-selected="${view === login}">${esc(nameOf(login))}'s list</button>`).join('') +
    `<button role="tab" data-v="compare" aria-selected="${view === 'compare'}">Compare</button>`;
}

function render() {
  renderTabs();
  const compare = view === 'compare';
  $('zones').hidden = compare;
  $('compare').hidden = !compare;
  $('copy-list').hidden = compare;
  if (compare) return renderCompare();
  const editable = view === data.me;
  const list = currentList();
  $('board-title').textContent = editable ? 'Your map board' : nameOf(view) + "'s map board";
  $('board-note').textContent = editable
    ? 'Drag maps into tiers and put each tier in order. On a phone, drag by the ⠿ handle. ★ marks a special mechanic; hover or tap the eye icon for the full description. Your list saves to GitHub.'
    : `You're looking at ${nameOf(view)}'s list. Only they can change it. Switch to your own list to edit yours, or open Compare to see where you agree.`;
  $('zones').className = editable ? '' : 'readonly';
  $('zones').innerHTML = ZONES.map(([z, title, note]) => `<section class="zone ${z}" data-zone="${z}" aria-labelledby="h-${z}">
    <div class="zone-head"><h2 id="h-${z}">${title}</h2><span class="count">(${list[z].length})</span>${z === 'ideas' ? '<button class="button compact" id="add-idea">Add an idea</button>' : ''}<p>${note}</p></div>
    <div class="grid" data-zone="${z}">${list[z].map((id, i) => tile(id, i, editable)).join('') || `<div class="empty">${editable ? 'Drag maps here.' : 'Nothing here.'}</div>`}</div></section>`).join('');
}

function renderCompare() {
  const logins = Object.keys(data.lists).filter((login) => login !== data.me).concat(data.lists[data.me] || mine ? [data.me] : []);
  const lists = Object.fromEntries(logins.map((login) => [login, login === data.me ? mine : normalise(data.lists[login])]));
  const people = Object.keys(lists);
  $('board-title').textContent = 'Compare lists';
  $('board-note').textContent = people.length < 2
    ? 'Only one list has been saved so far. Once the other person ranks their maps, this shows where you agree.'
    : 'Every map, scored by how high each of you put it (Primary 4, Secondary 3, Third 2, Fourth 1, Bulk 0). Hotter means you both rank it high.';
  const rows = [...items.keys()].map((id) => {
    const tiers = people.map((login) => zoneOf(lists[login], id));
    const pts = tiers.map((z) => POINTS[z] ?? 0);
    const sum = pts.reduce((a, b) => a + b, 0);
    return { id, tiers, pts, sum, heat: people.length ? sum / (POINTS.focus * people.length) : 0, spread: Math.max(...pts) - Math.min(...pts) };
  }).sort((a, b) => b.sum - a.sum || a.spread - b.spread || items.get(a.id).name.localeCompare(items.get(b.id).name));
  const color = (h) => h === 0 ? '#26343a' : h < .3 ? '#3d6b4a' : h < .55 ? '#c4ed83' : h < .8 ? '#ffd36b' : '#ff7a59';
  const card = (r) => {
    const m = items.get(r.id);
    return `<div class="tile${hasPic(m) ? '' : ' idea'}" tabindex="0" data-id="${esc(r.id)}" style="--heat:${color(r.heat)}">
      <div class="heatbar"></div><div class="ph">${!hasPic(m) ? '' : `<img src="${picUrl(r.id, 0)}" alt="" loading="lazy" width="400" height="250">`}<span class="nm">${esc(m.name)}</span></div>
      <div class="fx${m.special ? ' sp' : ''}">${eye(m)}<span>${m.special ? '<b>★</b> ' : ''}${esc(m.fx)}</span></div>
      <div class="votes">${r.tiers.map((z, i) => `<span class="vote t${POINTS[z] ? POINTS.focus + 1 - POINTS[z] : 0}${z === 'trash' ? ' trash' : ''}">${esc(nameOf(people[i]))}: ${z ? ZONES[Z.indexOf(z)][3] : '–'}</span>`).join('')}</div>
      ${people.length > 1 && r.spread >= 3 ? '<div class="split">Big split</div>' : ''}</div>`;
  };
  const groups = [
    ['You all rank these high', 'Everyone put it in Primary or Secondary.', rows.filter((r) => people.length > 1 && r.pts.every((p) => p >= TOP))],
    ['Split opinions', 'One of you rates it much higher than the other.', rows.filter((r) => people.length > 1 && r.spread >= 2 && !r.pts.every((p) => p >= TOP))],
    ['Everything else, hottest first', '', rows.filter((r) => !(people.length > 1 && (r.pts.every((p) => p >= TOP) || r.spread >= 2)))],
  ];
  $('compare').innerHTML = `<div class="compare-head"><span class="legend">Cold <i></i> Hot</span><span class="legend">${people.map((p) => esc(nameOf(p))).join(' vs ') || 'No lists yet'}</span></div>` +
    groups.filter((g) => g[2].length).map(([title, note, list]) => `<section class="compare-group heat"><h2>${title} <span class="count">(${list.length})</span></h2>${note ? `<p>${note}</p>` : ''}<div class="grid">${list.map(card).join('')}</div></section>`).join('');
}

function counts() {
  for (const section of document.querySelectorAll('#zones .zone')) {
    const grid = section.querySelector('.grid');
    const tiles = [...grid.querySelectorAll('.tile:not(.ghost)')];
    section.querySelector('.count').textContent = `(${tiles.length})`;
    tiles.forEach((t, i) => { t.querySelector('.rank').textContent = i + 1; });
  }
}

function describe(id) {
  const z = zoneOf(mine, id);
  return `${items.get(id).name} → ${ZONES[Z.indexOf(z)][3]}${TIERS.includes(z) ? ' #' + (mine[z].indexOf(id) + 1) : ''}`;
}

function changed(id) {
  const note = describe(id);
  toast(note);
  notes.push(note.replace('→', 'to'));
  try { localStorage.setItem('gf-board-' + data.me, JSON.stringify({ ...mine, t: Date.now() })); } catch { /* Private mode. */ }
  status('Saving to GitHub…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(push, 2500);
}

async function push() {
  if (saving) { again = true; return; }
  saving = true;
  const note = notes.length ? notes.at(-1) + (notes.length > 1 ? ` (+${notes.length - 1} more)` : '') : 'reordered maps';
  notes = [];
  try {
    const response = await fetch('/api/board/list', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ list: mine, note }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Saving failed.');
    data.lists[data.me] = { ...mine, t: result.t };
    status('Saved to GitHub at ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  } catch (error) {
    status(error.message + ' Your list is kept in this browser and will be saved with your next change.', true);
  }
  saving = false;
  if (again) { again = false; push(); }
}

function move(id, zone, index) {
  for (const z of Z) { const i = mine[z].indexOf(id); if (i >= 0) mine[z].splice(i, 1); }
  if (zone === 'ideas' && !items.get(id).idea) zone = 'bulk';
  if (zone === 'bulk' && items.get(id).idea) zone = 'ideas';
  const list = mine[zone];
  list.splice(index ?? list.length, 0, id);
}

// Clicks on tiles
document.addEventListener('click', (event) => {
  const eyeButton = event.target.closest('[data-eye]');
  if (eyeButton) { if (tipFor === eyeButton) hideTip(); else showTip(eyeButton); return; }
  if (tipFor) hideTip();
  const tab = event.target.closest('#who button');
  if (tab) { view = tab.dataset.v; render(); return; }
  if (event.target.closest('#add-idea')) return addIdea();
  if (event.target.id === 'copy-list') return copyList();
  const b = event.target.closest('.mv button');
  if (b && view === data.me) {
    const id = b.closest('.tile').dataset.id;
    const z = zoneOf(mine, id), i = mine[z].indexOf(id);
    if (b.dataset.a === 'to') move(id, b.dataset.z, ['bulk', 'ideas', 'trash'].includes(b.dataset.z) ? 0 : undefined);
    else if (b.dataset.a === 'prev') { if (!i) return; move(id, z, i - 1); }
    else { if (i >= mine[z].length - 1) return; move(id, z, i + 1); }
    render(); changed(id);
    document.querySelector(`.tile[data-id="${CSS.escape(id)}"]`)?.focus();
    return;
  }
  if (event.target.closest('.grip')) return;
  const t = event.target.closest('.tile');
  if (t && !suppress) openItem(t.dataset.id);
});
document.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.classList?.contains('tile')) { event.preventDefault(); openItem(event.target.dataset.id); }
});

// Eye icon: hover or focus shows the full description; tap toggles it on touch screens.
const tip = document.createElement('div');
tip.className = 'eye-tip';
tip.setAttribute('role', 'tooltip');
tip.hidden = true;
document.body.append(tip);
let tipFor = null;
function showTip(button) {
  const m = items.get(button.closest('.tile').dataset.id);
  tip.innerHTML = `<strong>${esc(m.name)}</strong>${m.idea ? '<span class="hint">Map idea' + (m.by ? ' · added by ' + esc(nameOf(m.by)) : '') + '</span>' : `<span class="hint">${WHERE[m.where] ?? ''}</span>`}
    <p><b>${m.special ? '★ ' : ''}${esc(m.fx)}</b></p><p>${esc(m.blurb || 'No description yet.')}</p>`;
  tip.hidden = false;
  const r = button.getBoundingClientRect(), w = Math.min(340, innerWidth - 16);
  tip.style.width = w + 'px';
  tip.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  const h = tip.offsetHeight;
  tip.style.top = (r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + 'px';
  tipFor = button;
}
function hideTip() { tip.hidden = true; tipFor = null; }
document.addEventListener('pointerover', (event) => { const b = event.target.closest?.('[data-eye]'); if (b && event.pointerType !== 'touch') showTip(b); });
document.addEventListener('pointerout', (event) => { const b = event.target.closest?.('[data-eye]'); if (b && !b.contains(event.relatedTarget) && event.pointerType !== 'touch') hideTip(); });
document.addEventListener('focusin', (event) => { if (event.target.matches?.('[data-eye]')) showTip(event.target); });
document.addEventListener('focusout', (event) => { if (event.target.matches?.('[data-eye]')) hideTip(); });
addEventListener('scroll', hideTip, { passive: true });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideTip(); });

// A click on the dimmed backdrop (outside the box) closes the pop-up, like Close does.
$('board-dialog').addEventListener('click', (event) => {
  const d = event.currentTarget;
  if (event.target !== d) return;
  const r = d.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) d.close();
});

function dialog(html) {
  const d = $('board-dialog');
  d.onkeydown = null;
  d.innerHTML = html;
  d.querySelector('[data-close]')?.addEventListener('click', () => d.close());
  try { d.showModal(); } catch { d.setAttribute('open', ''); }
  return d;
}

function openItem(id) {
  const m = items.get(id);
  const where = Object.keys(data.lists).concat(data.lists[data.me] ? [] : [data.me]).map((login) => {
    const z = zoneOf(login === data.me ? mine : normalise(data.lists[login]), id);
    return `${esc(nameOf(login))}: ${ZONES[Z.indexOf(z)][3]}`;
  }).join(' · ');
  const d = dialog(`<h2>${esc(m.name)}</h2><p class="hint">${WHERE[m.where] ?? ''}${m.id && !m.idea ? ' · id ' + esc(m.id.replace('old-', '')) : ''}${m.by ? ' · added by ' + esc(nameOf(m.by)) : ''}</p>
    ${!hasPic(m) ? '' : `<div class="gal"><img src="${picUrl(id, 0)}" alt="${esc(m.name)}" width="400" height="250">${m.pics > 1 ? `<button class="gal-btn prev" type="button" data-step="-1" aria-label="Previous picture">‹</button><button class="gal-btn next" type="button" data-step="1" aria-label="Next picture">›</button><span class="gal-n">1 / ${m.pics}</span>` : ''}</div>`}
    <p><b>${m.special ? '★ ' : ''}${esc(m.fx)}</b></p>${m.blurb ? `<p>${esc(m.blurb)}</p>` : ''}<p class="hint">${where}</p>
    <div class="drow"><button class="button" data-close>Close</button></div>`);
  if (!hasPic(m) || m.pics < 2) return;
  let shown = 0;
  const img = d.querySelector('.gal img');
  const step = (by) => {
    shown = (shown + by + m.pics) % m.pics;
    img.src = picUrl(id, shown);
    d.querySelector('.gal-n').textContent = `${shown + 1} / ${m.pics}`;
  };
  d.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => step(Number(b.dataset.step))));
  d.onkeydown = (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
  };
  for (let n = 1; n < m.pics; n++) new Image().src = picUrl(id, n);
}

function addIdea() {
  const d = dialog(`<h2>Add a map idea</h2><p class="hint">It goes on the shared Map ideas list for everyone.</p>
    <label>Name<input id="idea-name" maxlength="60" required></label>
    <label>Special thing (a few words)<input id="idea-special" maxlength="120" required placeholder="e.g. Lighthouse beam reveals players"></label>
    <label>Notes (optional)<textarea id="idea-blurb" rows="3" maxlength="400"></textarea></label>
    <p class="status" id="idea-status"></p>
    <div class="drow"><button class="button" data-close>Cancel</button><button class="button primary" id="idea-save">Add idea</button></div>`);
  d.querySelector('#idea-save').addEventListener('click', async () => {
    const body = { name: d.querySelector('#idea-name').value, special: d.querySelector('#idea-special').value, blurb: d.querySelector('#idea-blurb').value };
    if (!body.name.trim() || !body.special.trim()) { d.querySelector('#idea-status').textContent = 'Give it a name and its special thing.'; return; }
    d.querySelector('#idea-status').textContent = 'Saving to GitHub…';
    try {
      const response = await fetch('/api/board/idea', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Saving failed.');
      data.ideas = result.ideas;
      buildItems();
      mine = normalise(mine);
      d.close();
      render();
      toast(body.name + ' added to Map ideas');
    } catch (error) {
      d.querySelector('#idea-status').textContent = error.message;
    }
  });
}

function copyList() {
  const list = currentList();
  const text = ZONES.map(([z, title]) => `${title.toUpperCase()} (${list[z].length})\n` +
    (list[z].map((id, i) => `${i + 1}. ${items.get(id).name}${items.get(id).fx ? ' (' + items.get(id).fx + ')' : ''}`).join('\n') || '- none')).join('\n\n');
  const d = dialog(`<h2>${esc(nameOf(view))}'s list</h2><pre>${esc(text)}</pre><div class="drow"><button class="button" data-close>Close</button><button class="button primary" id="copy-now">Copy</button></div>`);
  d.querySelector('#copy-now').addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select the text and copy'; }
  });
}

// Pointer drag: mouse or pen anywhere on a tile, touch by the grip.
let drag = null, suppress = false, scrollSpeed = 0, scrollFrame = 0;
document.addEventListener('pointerdown', (event) => {
  if (view !== data?.me || event.button !== 0 || event.target.closest('.mv,[data-eye]')) return;
  const t = event.target.closest('#zones .tile');
  if (!t) return;
  const grip = Boolean(event.target.closest('.grip'));
  if (event.pointerType === 'touch' && !grip) return;
  drag = { t, id: t.dataset.id, x: event.clientX, y: event.clientY, on: false, pid: event.pointerId, grip };
  if (grip) event.preventDefault();
});
function startDrag(event) {
  const r = drag.t.getBoundingClientRect();
  const g = drag.t.cloneNode(true);
  g.classList.add('ghost');
  Object.assign(g.style, { width: r.width + 'px', height: r.height + 'px' });
  drag.dx = event.clientX - r.left; drag.dy = event.clientY - r.top; drag.g = g; drag.on = true;
  document.body.append(g);
  drag.t.classList.add('hold');
  document.body.classList.add('dragging');
  document.querySelectorAll('#zones .empty').forEach((e) => e.remove());
}
function place(event) {
  drag.g.style.left = event.clientX - drag.dx + 'px';
  drag.g.style.top = event.clientY - drag.dy + 'px';
  const el = document.elementFromPoint(event.clientX, event.clientY);
  const zone = el?.closest('#zones .zone');
  document.querySelectorAll('#zones .zone').forEach((z) => z.classList.toggle('over', z === zone));
  if (!zone) return;
  const grid = zone.querySelector('.grid');
  const over = el.closest('.tile');
  if (over && over !== drag.t && grid.contains(over)) {
    const r = over.getBoundingClientRect();
    grid.insertBefore(drag.t, event.clientX > r.left + r.width / 2 ? over.nextSibling : over);
  } else if (!over) {
    const tiles = [...grid.querySelectorAll('.tile')].filter((x) => x !== drag.t);
    let best = null, distance = Infinity;
    for (const x of tiles) {
      const r = x.getBoundingClientRect();
      const d = Math.hypot(event.clientX - (r.left + r.width / 2), event.clientY - (r.top + r.height / 2));
      if (d < distance) { distance = d; best = x; }
    }
    if (!best) grid.append(drag.t);
    else {
      const r = best.getBoundingClientRect();
      if (distance > r.width * 1.2 && event.clientY > r.bottom) grid.append(drag.t);
      else if (drag.t.parentNode !== grid || distance > r.width * .75) grid.insertBefore(drag.t, event.clientX > r.left + r.width / 2 ? best.nextSibling : best);
    }
  }
  counts();
}
function autoScroll() {
  if (!drag?.on || !scrollSpeed) { scrollFrame = 0; return; }
  window.scrollBy(0, scrollSpeed);
  if (drag.last) place(drag.last);
  scrollFrame = requestAnimationFrame(autoScroll);
}
window.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pid) return;
  if (!drag.on) { if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return; startDrag(event); }
  event.preventDefault();
  drag.last = event;
  place(event);
  const h = innerHeight, edge = 70;
  scrollSpeed = event.clientY < edge ? -Math.ceil((edge - event.clientY) / 4) : event.clientY > h - edge ? Math.ceil((event.clientY - (h - edge)) / 4) : 0;
  if (scrollSpeed && !scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
}, { passive: false });
document.addEventListener('touchmove', (event) => { if (drag?.grip) event.preventDefault(); }, { passive: false });
function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null; scrollSpeed = 0;
  if (!d.on) return;
  d.g.remove();
  d.t.classList.remove('hold');
  document.body.classList.remove('dragging');
  suppress = true; setTimeout(() => { suppress = false; }, 50);
  const before = JSON.stringify(mine);
  const next = {};
  for (const grid of document.querySelectorAll('#zones .grid')) next[grid.dataset.zone] = [...grid.querySelectorAll('.tile')].map((t) => t.dataset.id);
  mine = normalise(next);
  render();
  if (JSON.stringify(mine) !== before) changed(d.id);
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

function buildItems() {
  items = new Map();
  const count = (n, fallback) => Math.max(1, Math.min(16, Math.floor(Number(n)) || fallback));
  for (const m of data.catalog?.maps ?? []) items.set(m.id, { ...m, pics: count(m.pics, 1), idea: false });
  for (const idea of data.ideas ?? []) items.set(idea.id, { id: idea.id, name: idea.name, fx: idea.special, special: true, blurb: idea.blurb, by: idea.by, image: idea.image === true, pics: count(idea.pics, 1), where: 'idea', idea: true });
}

async function load() {
  let response;
  try { response = await fetch('/api/board', { cache: 'no-store' }); } catch { response = null; }
  const result = response && (response.headers.get('Content-Type') || '').includes('json') ? await response.json().catch(() => null) : null;
  if (!result) {
    $('board-note').innerHTML = `The map board needs GitHub sign-in. <a class="text-button" href="${esc(signInSite)}/login?next=board">Open it on the signed-in site</a>.`;
    return;
  }
  if (response.status === 401) {
    $('board-note').innerHTML = `${esc(result.error)} <a class="text-button" href="/login?next=board">Sign in with GitHub</a>`;
    return;
  }
  if (!response.ok) { $('board-note').textContent = result.error || 'The map board could not load.'; return; }
  data = result;
  if (!data.catalog?.maps?.length) {
    $('board-note').textContent = 'The map list (board/catalog.json) is not on the main branch of GunFight-Maps yet. Merge the map board pull request there, then reload.';
    return;
  }
  buildItems();
  let local = null;
  try { local = JSON.parse(localStorage.getItem('gf-board-' + data.me) || 'null'); } catch { /* Ignore. */ }
  const saved = data.lists[data.me];
  mine = normalise(local && (!saved || (local.t || 0) > (saved.t || 0)) ? local : saved);
  view = data.me;
  render();
  status(saved ? 'Loaded from GitHub (' + data.branch + ' branch).' : 'You have no saved list yet. Your first change saves one to GitHub.');
  if (local && saved && (local.t || 0) > (saved.t || 0)) { notes.push('restored unsaved changes'); push(); }
}
load();
