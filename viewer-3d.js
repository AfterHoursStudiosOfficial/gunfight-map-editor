import { defaultReviewView, embeddedReviewData } from './review-profile.js';

const sharedMaximumBytes = 100_000_000;
const localMaximumBytes = 500_000_000;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

export async function validateGlb(blob, { local = false } = {}) {
  if (blob.size > (local ? localMaximumBytes : sharedMaximumBytes)) {
    throw new Error(local
      ? 'This GLB exceeds the 500 MB local preview limit. Export a smaller GLB.'
      : 'This GLB exceeds the 100 MB shared preview limit. Use Open GLB to view a local copy.');
  }
  if (blob.size < 20) {
    throw new Error('This file is too short to be a complete GLB 2.0 model.');
  }
  const head = new DataView(await blob.slice(0, 20).arrayBuffer());
  const length = head.getUint32(12, true);
  if (head.getUint32(0, true) !== 0x46546c67 || head.getUint32(4, true) !== 2 ||
      head.getUint32(8, true) !== blob.size || head.getUint32(16, true) !== 0x4e4f534a ||
      length > 48_000_000 || length + 20 > blob.size) {
    throw new Error('This file is not a complete GLB 2.0 model. If it uses Git LFS, publish a smaller self-contained preview.');
  }
  const gltf = JSON.parse(decoder.decode(await blob.slice(20, 20 + length).arrayBuffer()));
  const resources = [...(gltf.buffers ?? []), ...(gltf.images ?? [])];
  if (resources.some(({ uri }) => uri !== undefined && (typeof uri !== 'string' || !uri.startsWith('data:')))) {
    throw new Error('Export a self-contained GLB with its mesh and textures embedded.');
  }
  return gltf;
}

export async function prepareGlb(blob, view, gltf) {
  gltf ??= await validateGlb(blob);
  if (!view?.hiddenNodes?.length) return blob;
  if (blob.size !== view.sourceBytes || gltf.nodes?.length !== view.nodeCount) {
    throw new Error('The hidden-object settings are for a different GLB export. Update the preview descriptor.');
  }

  const hidden = new Set(view.hiddenNodes);
  const keep = (node) => !hidden.has(node);
  // Detach hidden subtrees without renumbering animation, skin, or mesh references.
  for (const scene of gltf.scenes) {
    if (scene.nodes) scene.nodes = scene.nodes.filter(keep);
  }
  for (const node of gltf.nodes) {
    if (node.children) node.children = node.children.filter(keep);
  }

  const oldJsonLength = new DataView(await blob.slice(12, 16).arrayBuffer()).getUint32(0, true);
  const binary = blob.slice(20 + oldJsonLength);
  const json = encoder.encode(JSON.stringify(gltf));
  const padding = ' '.repeat((4 - json.length % 4) % 4);
  const header = new DataView(new ArrayBuffer(20));
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, 20 + json.length + padding.length + binary.size, true);
  header.setUint32(12, json.length + padding.length, true);
  header.setUint32(16, 0x4e4f534a, true);
  return new Blob([header.buffer, json, padding, binary], { type: 'model/gltf-binary' });
}

export async function createGlbViewer(blob, label, onStatus, view, onSelection, onStats, getCollision, options) {
  const document = await validateGlb(blob, options);
  const crown = embeddedReviewData(document, 'crown');
  if (crown) view = {...defaultReviewView('crown'), ...view, profile:'crown', bounds:crown.bounds ?? view?.bounds,
    collisionBoxes:crown.collision, crown};
  const faceoff = embeddedReviewData(document, 'pball');
  if (faceoff) view = {...defaultReviewView('faceoff'), ...view, profile:'faceoff', boundaryBounds:faceoff.bounds,
    collisionBoxes:faceoff.collision};
  const preview = await prepareGlb(blob, view, document);
  const { createReviewScene } = await import('./review-scene.js');
  async function loadCollision() {
    const collision = await getCollision();
    if (!collision) throw new Error('Collision preview is unavailable for this revision.');
    return {blob: collision, extensions: (await validateGlb(collision)).extensionsUsed ?? []};
  }
  return createReviewScene(preview, document.extensionsUsed ?? [], label, view, onStatus, onSelection, onStats,
    getCollision ? loadCollision : null);
}

export function createWalkthrough(url, label) {
  const element = document.createElement('iframe');
  element.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
  element.setAttribute('allow', 'fullscreen');
  element.referrerPolicy = 'no-referrer';
  element.title = label + ' interactive walkthrough';
  element.src = url;
  return {
    element, url,
    reload: () => { element.src = url; },
    dispose: () => element.remove(),
  };
}
