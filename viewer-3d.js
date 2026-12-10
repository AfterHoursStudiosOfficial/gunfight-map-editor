const modelViewerUrl = 'https://cdn.jsdelivr.net/npm/@google/model-viewer@4.1.0/dist/model-viewer.min.js';
const maximumBytes = 100_000_000;
const decoder = new TextDecoder();
const directions = new Set(['w', 'a', 's', 'd', 'q', 'e']);

function offset(theta, phi) {
  return [Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta)];
}

function freeFly(element, onStatus) {
  let flight = null;
  const held = new Set();
  let dragging = false;

  function update(time) {
    if (!flight) return;
    const step = Math.min((time - flight.time) / 1000, .05) * flight.speed;
    flight.time = time;
    const forward = Number(held.has('w')) - Number(held.has('s'));
    const side = Number(held.has('d')) - Number(held.has('a'));
    const lift = Number(held.has('e')) - Number(held.has('q'));
    const theta = flight.theta;
    const phi = flight.phi;
    if (held.size || flight.moved) {
      const direction = offset(theta, phi);
      flight.position[0] += step * (side * Math.cos(theta) - forward * direction[0]);
      flight.position[1] += step * (lift - forward * direction[1]);
      flight.position[2] += step * (-side * Math.sin(theta) - forward * direction[2]);
      element.cameraTarget = flight.position.map((value, index) => (value - flight.radius * direction[index]) + 'm').join(' ');
      element.cameraOrbit = theta + 'rad ' + phi + 'rad ' + flight.radius + 'm';
      element.jumpCameraToGoal();
      flight.moved = false;
    }
    flight.frame = requestAnimationFrame(update);
  }

  function toggle(enable) {
    if (enable && !flight && element.loaded) {
      const { theta, phi, radius } = element.getCameraOrbit();
      const { x, y, z } = element.getCameraTarget();
      const direction = offset(theta, phi);
      flight = { theta, phi, position: [x, y, z].map((value, i) => value + radius * direction[i]),
        speed: Math.max(1, radius * .26), radius: Math.max(.03, radius * .0005), time: performance.now(), moved: true };
      element.removeAttribute('camera-controls');
      element.setAttribute('min-camera-orbit', 'auto auto 0.01m');
      element.tabIndex = 0;
      element.focus();
      flight.frame = requestAnimationFrame(update);
      onStatus('Drag to look · W A S D to move · Q / E down and up');
    } else if (!enable && flight) {
      cancelAnimationFrame(flight.frame);
      held.clear();
      dragging = false;
      flight = null;
      element.setAttribute('camera-controls', '');
      element.removeAttribute('min-camera-orbit');
      element.removeAttribute('camera-orbit');
      element.removeAttribute('camera-target');
      onStatus('Drag to orbit · scroll to zoom · right-drag to pan');
    }
    return Boolean(flight);
  }

  element.addEventListener('pointerdown', (event) => {
    if (!flight || event.button !== 0) return;
    dragging = true;
    element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointerup', () => { dragging = false; });
  element.addEventListener('lostpointercapture', () => { dragging = false; });
  element.addEventListener('pointermove', (event) => {
    if (!flight || !dragging) return;
    flight.theta -= event.movementX * .004;
    flight.phi = Math.max(.01, Math.min(Math.PI - .01, flight.phi - event.movementY * .004));
    flight.moved = true;
  });
  element.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if (!flight || !directions.has(key)) return;
    event.preventDefault();
    held.add(key);
  });
  element.addEventListener('keyup', (event) => held.delete(event.key.toLowerCase()));
  element.addEventListener('blur', () => held.clear());
  return toggle;
}

export async function validateGlb(blob) {
  if (blob.size < 20 || blob.size > maximumBytes) {
    throw new Error('Choose a GLB preview under 100 MB.');
  }
  const head = new DataView(await blob.slice(0, 20).arrayBuffer());
  const length = head.getUint32(12, true);
  if (head.getUint32(0, true) !== 0x46546c67 || head.getUint32(4, true) !== 2 ||
      head.getUint32(8, true) !== blob.size || head.getUint32(16, true) !== 0x4e4f534a ||
      length > 16_000_000 || length + 20 > blob.size) {
    throw new Error('This file is not a complete GLB 2.0 model. If it uses Git LFS, publish a smaller self-contained preview.');
  }
  const gltf = JSON.parse(decoder.decode(await blob.slice(20, 20 + length).arrayBuffer()));
  const resources = [...(gltf.buffers ?? []), ...(gltf.images ?? [])];
  if (resources.some(({ uri }) => uri !== undefined && (typeof uri !== 'string' || !uri.startsWith('data:')))) {
    throw new Error('Export a self-contained GLB with its mesh and textures embedded.');
  }
  return gltf;
}

export async function createGlbViewer(blob, label, onStatus) {
  await validateGlb(blob);
  await import(modelViewerUrl);
  await customElements.whenDefined('model-viewer');
  const element = document.createElement('model-viewer');
  const url = URL.createObjectURL(new Blob([blob], { type: 'model/gltf-binary' }));
  element.setAttribute('alt', label);
  element.setAttribute('camera-controls', '');
  element.setAttribute('touch-action', 'pan-y');
  element.setAttribute('interaction-prompt', 'none');
  element.setAttribute('loading', 'eager');
  element.addEventListener('load', () => onStatus('Drag to orbit · scroll to zoom · right-drag to pan'));
  element.addEventListener('error', () => onStatus('The 3D model could not render. Check WebGL support and the GLB export.'));
  element.setAttribute('src', url);
  const toggleFlight = freeFly(element, onStatus);
  return {
    element,
    toggleFlight,
    dispose() {
      toggleFlight(false);
      element.removeAttribute('src');
      element.remove();
      URL.revokeObjectURL(url);
    },
  };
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
