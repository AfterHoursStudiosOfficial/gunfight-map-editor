import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const addons = 'https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/';
const orbitHint = 'Click to select · drag to orbit · right-drag to pan · scroll to zoom';
const flyHint = 'Drag to look · W A S D to move · Q / E down and up';
const movementKeys = new Set(['w', 'a', 's', 'd', 'q', 'e', 'shift']);

async function loadScene(blob, extensions, renderer) {
  const loader = new GLTFLoader();
  const decoders = [];
  try {
    if (extensions.includes('KHR_draco_mesh_compression')) {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const decoder = new DRACOLoader().setDecoderPath(addons + 'libs/draco/gltf/');
      decoders.push(decoder);
      loader.setDRACOLoader(decoder);
    }
    if (extensions.includes('KHR_texture_basisu')) {
      const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
      const decoder = new KTX2Loader().setTranscoderPath(addons + 'libs/basis/').detectSupport(renderer);
      decoders.push(decoder);
      loader.setKTX2Loader(decoder);
    }
    if (extensions.includes('EXT_meshopt_compression')) {
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
    const { scene } = await loader.parseAsync(await blob.arrayBuffer(), '');
    return scene;
  } finally {
    for (const decoder of decoders) decoder.dispose();
  }
}

function sceneResources(root) {
  const geometries = new Set();
  const materials = new Set();
  const drawables = [];
  let triangles = 0;
  let meshes = 0;
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) {
      for (const material of [].concat(object.material)) materials.add(material);
      drawables.push({ object, visible: object.visible });
    }
    if (object.isMesh) {
      const count = object.isInstancedMesh ? object.count : 1;
      triangles += Math.floor((object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3) * count;
      meshes += count;
    }
  });
  return { geometries, materials, drawables, triangles, meshes };
}

function disposeResources({ geometries, materials }) {
  const textures = new Set();
  const images = new Set();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) {
    if (texture.source?.data) images.add(texture.source.data);
    texture.dispose();
  }
  for (const image of images) image.close?.();
}

// Some exports merge many props by material. Recover the connected surface under the click.
function connectedMesh(mesh, faceIndex) {
  const { geometry } = mesh;
  const { index, attributes } = geometry;
  const position = attributes.position;
  const count = index?.count ?? position.count;
  if (faceIndex === undefined || Array.isArray(mesh.material)) return null;
  const vertexAt = (i) => index ? index.getX(i) : i;
  const weld = new Map();
  const vertexIds = new Uint32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((n) => Math.round(n * 10_000)).join(',');
    if (!weld.has(key)) weld.set(key, weld.size);
    vertexIds[i] = weld.get(key);
  }
  const heads = new Int32Array(weld.size).fill(-1);
  const links = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const vertex = vertexIds[vertexAt(i)];
    links[i] = heads[vertex];
    heads[vertex] = i;
  }
  const faces = [faceIndex];
  const visited = new Uint8Array(Math.floor(count / 3));
  visited[faceIndex] = 1;
  const selectedIndices = [];
  for (const face of faces) {
    for (let offset = 0; offset < 3; offset++) {
      const vertex = vertexAt(face * 3 + offset);
      selectedIndices.push(vertex);
      const welded = vertexIds[vertex];
      for (let i = heads[welded]; i !== -1; i = links[i]) {
        const next = Math.floor(i / 3);
        if (visited[next]) continue;
        visited[next] = 1;
        faces.push(next);
      }
      heads[welded] = -1;
    }
  }
  if (selectedIndices.length === count) return null;

  const remapped = new Map();
  const indices = selectedIndices.map((vertex) => {
    if (!remapped.has(vertex)) remapped.set(vertex, remapped.size);
    return remapped.get(vertex);
  });
  const component = new THREE.BufferGeometry();
  component.setIndex(indices);
  for (const [name, attribute] of Object.entries(attributes)) {
    const input = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array;
    const stride = attribute.isInterleavedBufferAttribute ? attribute.data.stride : attribute.itemSize;
    const offset = attribute.offset ?? 0;
    const data = new input.constructor(remapped.size * attribute.itemSize);
    for (const [vertex, mapped] of remapped) {
      const start = vertex * stride + offset;
      data.set(input.subarray(start, start + attribute.itemSize), mapped * attribute.itemSize);
    }
    component.setAttribute(name, new THREE.BufferAttribute(data, attribute.itemSize, attribute.normalized));
  }
  return component;
}

export async function createReviewScene(blob, extensions, label, view, onStatus, onSelection) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  let root;
  try {
    root = await loadScene(blob, extensions, renderer);
  } catch (error) {
    renderer.dispose();
    renderer.forceContextLoss();
    throw error;
  }

  const element = renderer.domElement;
  element.className = 'review-canvas';
  element.tabIndex = 0;
  element.setAttribute('aria-label', label + ' 3D view');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#26303a');
  scene.add(root);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = pmrem.fromScene(room, .035);
  scene.environment = studio.texture;
  scene.environmentIntensity = .55;
  room.dispose();
  pmrem.dispose();
  const fill = new THREE.HemisphereLight(0xfff3e4, 0x65758c, 1.25);
  const key = new THREE.DirectionalLight(0xfff0d8, 1.1);
  key.position.set(22, 50, 35);
  scene.add(fill, key);

  const resources = sceneResources(root);
  const bounds = new THREE.Box3().setFromObject(root);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 1);
  const camera = new THREE.PerspectiveCamera(50, 1, .04, Math.max(2000, radius * 12));
  const controls = new OrbitControls(camera, element);
  controls.minDistance = .08;
  controls.maxDistance = radius * 20;
  controls.maxPolarAngle = Math.PI - .01;

  const roofs = [];
  root.traverse((node) => {
    if (/(^|[\s_.-])(roof|ceiling)([\s_.-]|$)/i.test(node.userData.name ?? node.name)) {
      roofs.push({ node, visible: node.visible });
    }
  });
  const roofPlane = Number.isFinite(view?.cutawayHeight) ?
    new THREE.Plane(new THREE.Vector3(0, -1, 0), view.cutawayHeight) : null;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const renderables = resources.drawables.filter(({ object }) => object.isMesh || object.isLine || object.isPoints);
  const pickables = renderables.filter(({ object }) => object.isMesh).map(({ object }) => object);
  const outline = new THREE.Box3Helper(new THREE.Box3(), 0xcdff92);
  outline.material.depthTest = false;
  outline.renderOrder = 1000;
  outline.visible = false;
  scene.add(outline);

  let preset = view?.camera ? 'start' : 'overview';
  let selection = null;
  let isolated = false;
  let cutaway = false;
  let flying = false;
  let pendingFrame = 0;
  let flightTime = 0;
  let press = null;
  const held = new Set();
  const forward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const rotation = new THREE.Euler(0, 0, 0, 'YXZ');
  const worldUp = new THREE.Vector3(0, 1, 0);
  const flightSpeed = Math.max(1.8, Math.min(radius * .11, 12));

  function requestDraw() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(draw);
  }

  function draw(time) {
    pendingFrame = 0;
    if (flying && held.size) {
      const step = (flightTime ? Math.min((time - flightTime) / 1000, .05) : 0) * flightSpeed * (held.has('shift') ? 3 : 1);
      flightTime = time;
      camera.getWorldDirection(forward);
      side.crossVectors(forward, worldUp).normalize();
      camera.position.addScaledVector(forward, step * (Number(held.has('w')) - Number(held.has('s'))));
      camera.position.addScaledVector(side, step * (Number(held.has('d')) - Number(held.has('a'))));
      camera.position.y += step * (Number(held.has('e')) - Number(held.has('q')));
      requestDraw();
    } else flightTime = 0;
    renderer.render(scene, camera);
  }

  function setPreset(next) {
    toggleFlight(false);
    preset = next === 'start' && view?.camera ? 'start' : 'overview';
    const target = preset === 'start' ? new THREE.Vector3(...view.camera.target) : sphere.center;
    const [azimuth, polar, distance] = preset === 'start' ? view.camera.orbit : [12, 40, radius * 2.35];
    controls.target.copy(target);
    camera.position.setFromSphericalCoords(distance, THREE.MathUtils.degToRad(polar), THREE.MathUtils.degToRad(azimuth)).add(target);
    frameCamera();
    controls.update();
    requestDraw();
    return preset;
  }

  function toggleFlight(enable) {
    if (flying === enable) return flying;
    flying = enable;
    controls.enabled = !enable;
    press = null;
    held.clear();
    if (enable) {
      rotation.setFromQuaternion(camera.quaternion);
      element.focus({ preventScroll: true });
    } else {
      camera.getWorldDirection(forward);
      controls.target.copy(camera.position).addScaledVector(forward, 6);
      controls.update();
    }
    onStatus(enable ? flyHint : orbitHint);
    frameCamera();
    requestDraw();
    return flying;
  }

  function visible(object) {
    for (let node = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  }

  function refreshVisibility() {
    for (const { object, visible } of renderables) {
      object.visible = visible && (!isolated || !selection.overlay && selection.members.has(object));
    }
    for (const roof of roofs) roof.node.visible = roof.visible && !cutaway &&
      (!isolated || !roof.node.isMesh || !selection.overlay && selection.members.has(roof.node));
    if (selection?.overlay) selection.overlay.visible = isolated;
    requestDraw();
  }

  function clearSelection(notify = true) {
    if (selection?.overlay) selection.overlay.removeFromParent();
    selection?.component?.dispose();
    selection = null;
    isolated = false;
    outline.visible = false;
    refreshVisibility();
    if (notify) onSelection(null);
  }

  function select(hit) {
    clearSelection(false);
    if (!hit) { onSelection(null); return; }
    const mesh = hit.object;
    let item = mesh;
    for (let node = mesh; node && node !== root && node.parent !== root; node = node.parent) {
      if (node.userData.name) { item = node; break; }
    }
    const component = mesh.userData.batched ? connectedMesh(mesh, hit.faceIndex) : null;
    let overlay = null;
    const selectionBox = outline.box;
    if (component || hit.instanceId !== undefined) {
      overlay = new THREE.Mesh(component ?? mesh.geometry, mesh.material);
      overlay.matrixAutoUpdate = false;
      overlay.matrix.copy(mesh.matrixWorld);
      if (hit.instanceId !== undefined) {
        const instance = new THREE.Matrix4();
        mesh.getMatrixAt(hit.instanceId, instance);
        overlay.matrix.multiply(instance);
      }
      scene.add(overlay);
      overlay.updateMatrixWorld(true);
      selectionBox.setFromObject(overlay);
    } else selectionBox.setFromObject(item);
    const members = new Set();
    item.traverse((node) => members.add(node));
    selection = { overlay, component, members };
    outline.visible = !selectionBox.isEmpty();
    refreshVisibility();
    const name = item.userData.name || (component ? 'Connected surface' : mesh.userData.batched ? 'Merged mesh' : 'Mesh');
    onSelection(hit.instanceId === undefined ? name : `${name} · Instance ${hit.instanceId + 1}`);
  }

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || press) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
    if (flying) element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointermove', (event) => {
    if (press?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) press.dragged = true;
    if (!flying) return;
    rotation.y -= event.movementX * .003;
    rotation.x = THREE.MathUtils.clamp(rotation.x - event.movementY * .003, -1.55, 1.55);
    camera.quaternion.setFromEuler(rotation);
    requestDraw();
  });
  element.addEventListener('pointerup', (event) => {
    if (press?.id !== event.pointerId) return;
    const pick = !press.dragged && !flying && !isolated;
    press = null;
    if (!pick) return;
    const rect = element.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, false).find(({ object, point }) =>
      visible(object) && (!cutaway || !roofPlane || roofPlane.distanceToPoint(point) >= 0));
    select(hit);
  });
  element.addEventListener('pointercancel', () => { press = null; });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') clearSelection();
    const key = event.key.toLowerCase();
    if (!flying || !movementKeys.has(key)) return;
    event.preventDefault();
    held.add(key);
    requestDraw();
  });
  element.addEventListener('keyup', (event) => held.delete(event.key.toLowerCase()));
  element.addEventListener('blur', () => { held.clear(); press = null; });
  controls.addEventListener('change', requestDraw);

  function frameCamera() {
    const { clientWidth: width, clientHeight: height } = element;
    if (!width || !height) return;
    camera.aspect = width / height;
    if (!flying && preset === 'overview') {
      camera.setViewOffset(width, height, -Math.min(120, width * .1), 0, width, height);
    } else camera.clearViewOffset();
    renderer.setSize(width, height, false);
  }

  const observer = new ResizeObserver(() => {
    frameCamera();
    requestDraw();
  });
  observer.observe(element);
  setPreset(preset);

  return {
    element,
    hint: orbitHint,
    review: { hasStart: Boolean(view?.camera), hasRoof: Boolean(roofPlane || roofs.length), triangles: resources.triangles, meshes: resources.meshes },
    setPreset,
    resetCamera: () => setPreset(preset),
    toggleFlight,
    clearSelection,
    setCutaway(enabled) {
      cutaway = enabled;
      renderer.clippingPlanes = enabled && roofPlane ? [roofPlane] : [];
      clearSelection();
    },
    setIsolation(enabled) {
      isolated = enabled && Boolean(selection);
      refreshVisibility();
    },
    setLighting(mode) {
      const low = mode === 'low';
      scene.environmentIntensity = low ? .18 : .55;
      key.intensity = low ? .2 : 1.1;
      fill.intensity = low ? .5 : 1.25;
      requestDraw();
    },
    setWireframe(enabled) {
      for (const material of resources.materials) if ('wireframe' in material) material.wireframe = enabled;
      requestDraw();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      clearSelection(false);
      cancelAnimationFrame(pendingFrame);
      outline.geometry.dispose();
      outline.material.dispose();
      studio.dispose();
      disposeResources(resources);
      renderer.dispose();
      renderer.forceContextLoss();
      element.remove();
    },
  };
}
