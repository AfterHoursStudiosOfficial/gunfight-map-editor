export const types = Object.freeze({
  wall: { name: 'Wall', glyph: '▰', color: '#bac7c5', fill: '#596969', rectangle: true, width: 6, height: 1 },
  platform: { name: 'Platform', glyph: '▧', color: '#83beb4', fill: '#315958', rectangle: true, width: 5, height: 4 },
  prop: { name: 'Prop', glyph: '□', color: '#e4be83', fill: '#755735', rectangle: true, width: 2, height: 2 },
  spawn: { name: 'Spawn', glyph: '◉', color: '#92bbf3', fill: '#2a5072', rectangle: false },
  objective: { name: 'Objective', glyph: '◇', color: '#d0ee8e', fill: '#42663e', rectangle: false },
});

export const slug = (name) => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70).replace(/-$/, '');
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const round = (value) => Math.round(value * 100) / 100;
export const serialize = (map) => JSON.stringify(map, null, 2) + '\n';

export function blankMap() {
  return { schemaVersion: 1, name: 'Untitled map', description: '', width: 48, height: 32, objects: [] };
}

export function exampleMap() {
  const row = (id, type, name, x, y, width, height) =>
    ({ id, type, name, x, y, ...(width ? { width, height } : {}) });
  return {
    schemaVersion: 1, name: 'Example floor plan', description: 'A practice layout with two rooms and a shared central area.',
    width: 48, height: 32,
    objects: [
      row('pad-left', 'platform', 'West room', 5, 7, 13, 18),
      row('pad-right', 'platform', 'East room', 30, 7, 13, 18),
      row('pad-center', 'platform', 'Courtyard', 18, 11, 12, 10),
      row('left-n', 'wall', 'West north wall', 5, 7, 13, 1),
      row('left-w', 'wall', 'West outside wall', 5, 7, 1, 18),
      row('left-s', 'wall', 'West south wall', 5, 24, 13, 1),
      row('right-n', 'wall', 'East north wall', 30, 7, 13, 1),
      row('right-e', 'wall', 'East outside wall', 42, 7, 1, 18),
      row('right-s', 'wall', 'East south wall', 30, 24, 13, 1),
      row('divider-n', 'wall', 'North courtyard divider', 19, 11, 10, 1),
      row('divider-s', 'wall', 'South courtyard divider', 19, 20, 10, 1),
      row('crate-left', 'prop', 'West crate', 14, 10, 2, 2),
      row('crate-right', 'prop', 'East crate', 32, 20, 2, 2),
      row('spawn-left', 'spawn', 'West spawn', 9, 16),
      row('spawn-right', 'spawn', 'East spawn', 39, 16),
      row('marker', 'objective', 'Center objective', 24, 16),
    ],
  };
}

export function validateMap(input) {
  const fail = (message) => { throw new Error(message); };
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  if (!object(input) || input.schemaVersion !== 1) fail('This file needs schemaVersion 1.');
  const { name, description = '', width, height, objects } = input;
  if (typeof name !== 'string' || !name.trim() || name.length > 80) fail('Enter a map name up to 80 characters.');
  if (typeof description !== 'string' || description.length > 400) fail('Keep the map description under 400 characters.');
  if (![width, height].every((size) => Number.isInteger(size) && size >= 8 && size <= 256)) fail('Map dimensions must be whole numbers from 8 to 256.');
  if (!Array.isArray(objects) || objects.length > 500) fail('A map needs an objects array with at most 500 objects.');
  const ids = new Set();
  for (const item of objects) {
    if (!object(item) || !Object.hasOwn(types, item.type)) fail('An object has an unknown type.');
    if (typeof item.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(item.id) || ids.has(item.id)) fail('Every object needs a unique ID.');
    ids.add(item.id);
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80) fail('Every object needs a name up to 80 characters.');
    if (!finite(item.x, 0, width) || !finite(item.y, 0, height)) fail(item.name + ' extends beyond the map.');
    if (types[item.type].rectangle &&
        (!finite(item.width, .25, width) || !finite(item.height, .25, height) || item.x + item.width > width + 1e-8 || item.y + item.height > height + 1e-8)) {
      fail(item.name + ' extends beyond the map or has an invalid size.');
    }
  }
  return { ...input, name, description, width, height, objects: structuredClone(objects) };
}
