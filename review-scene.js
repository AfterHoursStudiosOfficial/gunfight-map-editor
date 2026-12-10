import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { reviewLighting } from './review-profile.js';

const addons = 'https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/';
const orbitHint = 'Click to select · drag to orbit · right-drag to pan · scroll to zoom';
const panHint = 'Click to select · drag to pan · scroll to zoom';
const flyHint = 'Drag to look · W A S D to move · Space up · Ctrl down';
const movementKeys = new Set(['w', 'a', 's', 'd', 'q', 'e', ' ', 'control', 'shift']);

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
    const { scene, scenes, animations } = await loader.parseAsync(await blob.arrayBuffer(), '');
    const vacatedSeats = scenes.find(candidate => candidate !== scene && candidate.userData.viewerLayer === 'vacatedCrowdSeats');
    if (vacatedSeats) scene.add(vacatedSeats);
    return {scene, animations};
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

function applyFaceoffColorGrade(materials) {
  const strength = {value: 1};
  for (const material of materials) {
    material.onBeforeCompile = shader => {
      shader.uniforms.faceoffGrade = strength;
      shader.fragmentShader = 'uniform float faceoffGrade;\n' + shader.fragmentShader.replace(
        '#include <colorspace_fragment>',
        `#include <colorspace_fragment>
        vec3 sourceColor = gl_FragColor.rgb;
        float luminance = dot(sourceColor, vec3(0.2126, 0.7152, 0.0722));
        vec3 saturated = mix(vec3(luminance), sourceColor, 1.10);
        vec3 contrasted = clamp((saturated - 0.5) * 1.045 + 0.5, 0.0, 1.0);
        gl_FragColor.rgb = mix(sourceColor, contrasted, faceoffGrade);`
      );
    };
  }
  return strength;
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

function hideSkyDome(root) {
  const sky = /(?:^|[^a-z])sky(?:[ _.-]*(?:box|dome|sphere|gradient))?(?:$|[^a-z])/i;
  const sample = new THREE.Vector3();
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  const hidden = new Set();
  root.traverse((object) => {
    if (!object.isMesh || object.isInstancedMesh) return;
    const {geometry} = object;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    geometry.boundingBox.getSize(size);
    const extent = Math.max(size.x, size.y, size.z);
    const named = [object.userData.name, object.name, ...[].concat(object.material).map(m => m.name)]
      .some(name => sky.test(name ?? ''));
    if (extent < 100 || (!named && Math.min(size.x, size.y, size.z) / extent < .9)) return;
    geometry.boundingBox.getCenter(center);
    const radius = extent / 2;
    const position = geometry.attributes.position;
    const step = Math.max(1, Math.floor(position.count / 96));
    let count = 0;
    let onSphere = 0;
    for (let i = 0; i < position.count; i += step) {
      const distance = sample.fromBufferAttribute(position, i).distanceTo(center);
      if (Math.abs(distance - radius) <= radius * .025) onSphere++;
      count++;
    }
    if (named || onSphere / count > .9) {
      hidden.add(object);
      object.visible = false;
    }
  });
  return hidden;
}

function cameraBounds(renderables, view) {
  if (view?.bounds) return new THREE.Box3(...view.bounds.map(point => new THREE.Vector3(...point)));
  const bounds = new THREE.Box3();
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  for (const {object, visible} of renderables) {
    if (!visible) continue;
    box.setFromObject(object);
    box.getSize(size);
    if (Math.max(size.x, size.z) > 150 && size.y < .25) continue;
    bounds.union(box);
  }
  return bounds.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1,-1,-1), new THREE.Vector3(1,1,1)) : bounds;
}

const causticPresets = {woven: 1, 'broad-swell': .62, 'fine-ripples': 1.58};

function waterProjection(materials, {time = {value: 0}, power = {value: 0}, frequency = {value: 1}} = {}) {
  for (const material of materials) {
    if (!material.isMeshStandardMaterial) continue;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {reviewTime: time, reviewPower: power, reviewFrequency: frequency});
      shader.vertexShader = 'varying vec3 reviewPosition;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vec4 reviewWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          reviewWorld = instanceMatrix * reviewWorld;
        #endif
        reviewPosition = (modelMatrix * reviewWorld).xyz;
        #include <project_vertex>
      `);
      shader.fragmentShader = 'varying vec3 reviewPosition; uniform float reviewTime, reviewPower, reviewFrequency;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec2 p = (reviewPosition.xz + reviewPosition.y * vec2(.19,.27)) * reviewFrequency;
          float a = sin(p.x*2.68 + sin(p.y*1.74 + reviewTime*.64)*1.34 + reviewTime*.82);
          float b = sin(p.y*2.19 + sin(p.x*1.30 - reviewTime*.51)*1.28 - reviewTime*.65);
          float ridge = pow(clamp(1.0 - abs(a+b)*.85,0.0,1.0),7.0);
          outgoingLight += vec3(.21,.30,.24) * ridge * reviewPower * (1.0-smoothstep(25.0,29.8,reviewPosition.y));
          #include <opaque_fragment>
        `);
    };
  }
  return {time,power,frequency};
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

function addCrownScaleFigures(root, spawns) {
  const figure = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({color: 0xff2727, roughness: .78});
  function part(geometry, x, y, z=0, rotation=0) {
    const mesh = new THREE.Mesh(geometry, red);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rotation;
    mesh.userData.viewerLayer = 'players';
    figure.add(mesh);
  }
  part(new THREE.SphereGeometry(.13, 10, 8), 0, 1.67);
  part(new THREE.CapsuleGeometry(.10, .16, 3, 8), 0, 1.39);
  const torso = new THREE.SphereGeometry(1, 12, 8).scale(.24, .3, .135);
  part(torso, 0, 1.23);
  part(new THREE.CapsuleGeometry(.145, .08, 3, 8), 0, .94);
  for (const side of [-1, 1]) {
    part(new THREE.CapsuleGeometry(.08, .20, 3, 8), side*.34, 1.43, 0, Math.PI / 2);
    part(new THREE.CapsuleGeometry(.065, .21, 3, 8), side*.62, 1.43, 0, Math.PI / 2);
    part(new THREE.CapsuleGeometry(.047, .08, 3, 8), side*.82, 1.43, 0, Math.PI / 2);
    part(new THREE.CapsuleGeometry(.092, .33, 3, 8), side*.11, .66);
    part(new THREE.CapsuleGeometry(.077, .29, 3, 8), side*.12, .275);
    part(new THREE.BoxGeometry(.155, .11, .245), side*.12, .055, .055);
  }
  for (const [i, position] of [...spawns, [-7.5, 2.6, 4]].entries()) {
    const marker = figure.clone();
    const location = i === spawns.length ? 'Centre deck' : position[0] < 0 ? 'West spawn' : 'East spawn';
    marker.userData.name = location + ' · 1.8 m player scale reference';
    marker.position.fromArray(position);
    marker.rotation.y = position[0] < 0 ? Math.PI/2 : -Math.PI/2;
    root.add(marker);
  }
}

function embeddedCollision(boxes, material) {
  const model = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  for (const {min, max} of boxes) {
    const bounds = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    const mesh = new THREE.Mesh(geometry, material);
    bounds.getCenter(mesh.position);
    bounds.getSize(mesh.scale);
    model.add(mesh);
  }
  return model;
}

export async function createReviewScene(blob, extensions, label, view, onStatus, onSelection, onStats, loadCollision) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  let root, animations;
  try {
    ({scene:root, animations} = await loadScene(blob, extensions, renderer));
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
  if (view?.crown) addCrownScaleFigures(root, view.crown.spawns);
  scene.add(root);
  root.updateMatrixWorld(true);
  const crowdClip = animations.find(clip => clip.name === 'Faceoff arena crowd');
  const crowdMixer = crowdClip ? new THREE.AnimationMixer(root) : null;
  if (crowdMixer) crowdMixer.clipAction(crowdClip).play();
  let crowdAnimation = Boolean(crowdClip);
  let crowdFrameTime = null;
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

  const sky = hideSkyDome(root);
  const resources = sceneResources(root);
  const faceoffGrade = view?.profile === 'faceoff' ? applyFaceoffColorGrade(resources.materials) : null;
  const renderables = resources.drawables.filter(({ object }) => !sky.has(object) &&
    (object.isMesh || object.isLine || object.isPoints));
  const bounds = cameraBounds(renderables, view);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 1);
  const camera = new THREE.PerspectiveCamera(50, 1, .04, Math.max(2000, radius * 12));
  const controls = new OrbitControls(camera, element);
  controls.minDistance = .08;
  controls.maxDistance = radius * 20;
  controls.maxPolarAngle = Math.PI - .01;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;

  const roofs = [];
  const deepSix = view?.profile === 'deep-six';
  const crown = view?.profile === 'crown';
  const embeddedBoxes = view?.collisionBoxes ?? [];
  const hullMaterials = new Set();
  const hullMeshes = new Set();
  const visibleLayers = {players: false, clutter: false, flags: true, crowd: true,
    scoreboard: true, kelp: true, hullKelpOnly: false};
  const layers = new Map();
  const layersFound = new Set();
  const water = deepSix ? waterProjection(resources.materials) : null;
  root.traverse((node) => {
    const name = node.userData.name ?? node.name;
    const extra = node.userData.viewerLayer;
    const layer = extra || layers.get(node.parent) || (/player scale reference/i.test(name) ? 'players' :
      crown && /^Ground clutter\b/i.test(name) ? 'clutter' :
      deepSix && /(?:kelp|^inst_(?:58|59|6[0-5])$)/i.test(name) ? 'kelp' : null);
    if (layer && (Object.hasOwn(visibleLayers, layer) || layer === 'vacatedCrowdSeats')) {
      layers.set(node, layer);
      layersFound.add(layer);
      if (/\bhull kelp$/i.test(name) && !/outlying/i.test(name)) layersFound.add('hullKelpOnly');
    }
    if (deepSix && node.isMesh && /^Barbel wreck /i.test(name)) {
      hullMeshes.add(node);
      node.material = Array.isArray(node.material) ? node.material.map(m => m.clone()) : node.material.clone();
      for (const material of [].concat(node.material)) {
        hullMaterials.add(material);
        resources.materials.add(material);
      }
    }
    const bakedCeilingLight = crown && node.isMesh && [].concat(node.material).every(material =>
      material.isMeshBasicMaterial && material.transparent && material.map && [.055, .12].includes(material.opacity));
    if ((!deepSix && /(^|[\s_.-])(roof|ceiling)([\s_.-]|$)/i.test(name)) ||
        (crown && (extra === 'overheadLight' || bakedCeilingLight))) {
      roofs.push({ node, visible: node.visible });
    }
  });
  if (water) waterProjection(hullMaterials, water);
  const roofPlane = deepSix || Number.isFinite(view?.cutawayHeight) ?
    new THREE.Plane(new THREE.Vector3(0, -1, 0), deepSix ? 26.5 : view.cutawayHeight) : null;
  const subPlane = new THREE.Plane(new THREE.Vector3(0,-1,0), 3.47);
  renderer.localClippingEnabled = true;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const pickables = renderables.filter(({ object }) => object.isMesh).map(({ object }) => object);
  const mapMeshes = pickables.filter(mesh => layers.get(mesh) !== 'vacatedCrowdSeats' &&
    (!crown || layers.get(mesh) !== 'players'));
  const mapTriangles = mapMeshes.reduce((total, mesh) => total +
    (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3 * (mesh.isInstancedMesh ? mesh.count : 1), 0);
  const mapInstances = mapMeshes.reduce((total, mesh) => total + (mesh.isInstancedMesh ? mesh.count : 0), 0);
  const boundaryBounds = view?.boundaryBounds ?
    new THREE.Box3(...view.boundaryBounds.map(point => new THREE.Vector3(...point))) : view?.bounds ? bounds : null;
  const boundary = boundaryBounds ? new THREE.Box3Helper(boundaryBounds, 0xff4545) : null;
  if (boundary) {
    boundary.visible = false;
    boundary.material.depthTest = false;
    scene.add(boundary);
  }
  const lineMaterial = new THREE.LineBasicMaterial({color:0x56f5eb, transparent:true, opacity:.64});
  const collisionFill = new THREE.MeshBasicMaterial({color:0x56f5eb, transparent:true, opacity:.22, depthWrite:false, side:THREE.DoubleSide});
  const neon = new THREE.MeshBasicMaterial({color:0x43edff, transparent:true, opacity:.5, wireframe:true,
    depthWrite:false, toneMapped:false, polygonOffset:true, polygonOffsetFactor:-1});
  const neonSub = neon.clone();
  const wireMeshes = new Map();
  const colliderItems = [];
  let colliderRoot, colliderResources, pendingCollision;
  let ended = false;
  let showCollision = false;
  let showCollisionFill = false;
  let showSub = false;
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
  let lastStats = 0;
  let sampleStart = 0;
  let frames = 0;
  let effects = false;
  let press = null;
  let navigationMode = 'orbit';
  let touchInput = window.matchMedia('(pointer: coarse)').matches;
  const compactMedia = window.matchMedia('(max-width: 760px), (max-width: 1000px) and (max-height: 500px)');
  let multiTouch = false;
  const activePointers = new Set();
  const touchMotion = {forward: 0, strafe: 0, vertical: 0};
  const inputEvents = new AbortController();
  const inputOptions = {signal: inputEvents.signal};
  const held = new Set();
  const forward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const rotation = new THREE.Euler(0, 0, 0, 'YXZ');
  const worldUp = new THREE.Vector3(0, 1, 0);
  const flightSpeed = Math.max(1.8, Math.min(radius * .11, 12));

  function navigationHint() {
    if (!touchInput && !compactMedia.matches) return flying ? flyHint : navigationMode === 'pan' ? panHint : orbitHint;
    if (flying) return 'Drag to look · hold arrows to move';
    return `One finger to ${navigationMode} · two fingers to pan or pinch to zoom · tap to select`;
  }

  function hasTouchMotion() {
    return touchMotion.forward !== 0 || touchMotion.strafe !== 0 || touchMotion.vertical !== 0;
  }

  function stopMotion() {
    held.clear();
    touchMotion.forward = touchMotion.strafe = touchMotion.vertical = 0;
    flightTime = 0;
    press = null;
    // No active press survives a mode/focus change. Clear stale pointer IDs too,
    // since an OS app switch can prevent the matching pointerup from arriving.
    activePointers.clear();
    multiTouch = false;
  }

  function setNavigationMode(mode) {
    if (mode !== 'orbit' && mode !== 'pan') throw new TypeError('Unknown navigation mode');
    if (ended) return navigationMode;
    stopMotion();
    navigationMode = mode;
    controls.touches.ONE = mode === 'pan' ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    controls.mouseButtons.LEFT = mode === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    onStatus(navigationHint());
    return navigationMode;
  }

  function setTouchMotion(motion = {}) {
    for (const axis of ['forward', 'strafe', 'vertical']) {
      const value = Number(motion[axis] ?? 0);
      touchMotion[axis] = flying && !ended && !document.hidden && Number.isFinite(value) ?
        THREE.MathUtils.clamp(value, -1, 1) : 0;
    }
    if (hasTouchMotion()) requestDraw();
    else if (!held.size) flightTime = 0;
  }

  function zoomBy(factor) {
    if (ended || !Number.isFinite(factor) || factor <= 0) return;
    if (flying) {
      camera.getWorldDirection(forward);
      camera.position.addScaledVector(forward, -Math.log(factor) * flightSpeed);
    } else {
      const offset = camera.position.clone().sub(controls.target);
      const distance = offset.length();
      if (!distance) return;
      const next = THREE.MathUtils.clamp(distance * factor, controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).addScaledVector(offset, next / distance);
      controls.update();
    }
    requestDraw();
  }

  function requestDraw() {
    if (!ended && !pendingFrame) pendingFrame = requestAnimationFrame(draw);
  }

  function draw(time) {
    pendingFrame = 0;
    if (ended) return;
    if (flying && (held.size || hasTouchMotion())) {
      const step = (flightTime ? Math.min((time - flightTime) / 1000, .05) : 0) * flightSpeed * (held.has('shift') ? 3 : 1);
      flightTime = time;
      camera.getWorldDirection(forward);
      side.crossVectors(forward, worldUp).normalize();
      camera.position.addScaledVector(forward, step * (Number(held.has('w')) - Number(held.has('s')) + touchMotion.forward));
      camera.position.addScaledVector(side, step * (Number(held.has('d')) - Number(held.has('a')) + touchMotion.strafe));
      const up = held.has(' ') || held.has('e');
      const down = held.has('control') || held.has('q');
      camera.position.y += step * (Number(up) - Number(down) + touchMotion.vertical);
      requestDraw();
    } else flightTime = 0;
    if (water && effects) {
      water.time.value = time / 1000;
      requestDraw();
    }
    const animatingCrowd = crowdAnimation && visibleLayers.crowd;
    if (animatingCrowd) {
      crowdMixer.update(crowdFrameTime === null ? 0 : Math.min((time - crowdFrameTime) / 1000, .1));
      crowdFrameTime = time;
      requestDraw();
    } else crowdFrameTime = null;
    renderer.render(scene, camera);
    const active = effects || animatingCrowd || flying && (held.size > 0 || hasTouchMotion());
    if (!sampleStart) sampleStart = time;
    frames++;
    if (!active || !lastStats || time - lastStats >= 350) {
      const {render, memory} = renderer.info;
      onStats?.({drawCalls:render.calls, submittedTriangles:render.triangles, mapTriangles, meshes:mapMeshes.length,
        instances:mapInstances, geometries:memory.geometries, textures:memory.textures,
        fps:active && time > sampleStart ? Math.round((frames - 1) * 1000 / (time - sampleStart)) : null});
      lastStats = time;
      frames = 0;
      sampleStart = 0;
    }
  }

  function setPreset(next) {
    toggleFlight(false);
    const survey = view?.survey && Object.hasOwn(view.survey, next) ? view.survey[next] : null;
    preset = survey ? next : next === 'start' && view?.camera ? 'start' : 'overview';
    const settings = survey ?? (preset === 'start' ? view.camera : null);
    const target = settings ? new THREE.Vector3(...settings.target) : sphere.center;
    controls.target.copy(target);
    if (survey) camera.position.fromArray(survey.position);
    else {
      const [azimuth, polar, distance] = settings?.orbit ?? [12, 40, radius * 2.35];
      camera.position.setFromSphericalCoords(distance, THREE.MathUtils.degToRad(polar), THREE.MathUtils.degToRad(azimuth)).add(target);
    }
    frameCamera();
    controls.update();
    requestDraw();
    return preset;
  }

  function toggleFlight(enable) {
    stopMotion();
    if (ended) return flying;
    if (flying === enable) return flying;
    flying = enable;
    controls.enabled = !enable;
    if (enable) {
      rotation.setFromQuaternion(camera.quaternion);
      element.focus({ preventScroll: true });
    } else {
      camera.getWorldDirection(forward);
      controls.target.copy(camera.position).addScaledVector(forward, 6);
      controls.update();
    }
    onStatus(navigationHint());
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
      const layer = layers.get(object);
      const name = object.userData.name ?? object.name;
      const layerEnabled = layer === 'vacatedCrowdSeats' ? !visibleLayers.crowd :
        layer === 'kelp' && visibleLayers.hullKelpOnly ?
          /\bhull kelp$/i.test(name) && !/outlying/i.test(name) : !layer || visibleLayers[layer];
      object.visible = visible && layerEnabled && (!isolated || !selection.overlay && selection.members.has(object));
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

  function frameSelection() {
    if (!selection || outline.box.isEmpty()) return;
    toggleFlight(false);
    const selectedSphere = outline.box.getBoundingSphere(new THREE.Sphere());
    const offset = camera.position.clone().sub(controls.target).normalize();
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfAngle = Math.min(vertical, Math.atan(Math.tan(vertical)*camera.aspect));
    const distance = Math.max(.5, selectedSphere.radius / Math.sin(halfAngle) * 1.15);
    controls.target.copy(selectedSphere.center);
    camera.position.copy(selectedSphere.center).addScaledVector(offset, distance);
    controls.update();
    requestDraw();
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
    const usingTouch = event.pointerType === 'touch';
    if (usingTouch !== touchInput) {
      touchInput = usingTouch;
      onStatus(navigationHint());
    }
    activePointers.add(event.pointerId);
    if (activePointers.size > 1) {
      multiTouch = true;
      press = null;
      return;
    }
    if (event.button !== 0 || press || multiTouch) return;
    press = {id: event.pointerId, x: event.clientX, y: event.clientY,
      lastX: event.clientX, lastY: event.clientY, dragged: false};
    if (flying) element.setPointerCapture(event.pointerId);
  }, inputOptions);
  element.addEventListener('pointermove', (event) => {
    if (press?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) press.dragged = true;
    const dx = event.clientX - press.lastX;
    const dy = event.clientY - press.lastY;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (!flying) return;
    rotation.y -= dx * .003;
    rotation.x = THREE.MathUtils.clamp(rotation.x - dy * .003, -1.55, 1.55);
    camera.quaternion.setFromEuler(rotation);
    requestDraw();
  }, inputOptions);
  element.addEventListener('pointerup', (event) => {
    activePointers.delete(event.pointerId);
    const pick = press?.id === event.pointerId && !press.dragged && !multiTouch &&
      activePointers.size === 0 && !flying && !isolated;
    if (press?.id === event.pointerId) press = null;
    if (!activePointers.size) multiTouch = false;
    if (!pick) return;
    const rect = element.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, false).find(({ object, point }) =>
      visible(object) && (!cutaway || !roofPlane || roofPlane.distanceToPoint(point) >= 0) &&
      (!showSub || !hullMeshes.has(object) || subPlane.distanceToPoint(point) >= 0));
    select(hit);
  }, inputOptions);
  function cancelPointer(event) {
    activePointers.delete(event.pointerId);
    if (press?.id === event.pointerId) press = null;
    multiTouch = activePointers.size > 0;
  }
  element.addEventListener('pointercancel', cancelPointer, inputOptions);
  element.addEventListener('lostpointercapture', cancelPointer, inputOptions);
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') clearSelection();
    const key = event.key.toLowerCase();
    if (!flying || !movementKeys.has(key)) return;
    event.preventDefault();
    held.add(key);
    requestDraw();
  }, inputOptions);
  element.addEventListener('keyup', (event) => held.delete(event.key.toLowerCase()), inputOptions);
  element.addEventListener('blur', stopMotion, inputOptions);
  window.addEventListener('blur', stopMotion, inputOptions);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopMotion();
  }, inputOptions);
  compactMedia.addEventListener('change', () => {
    frameCamera();
    onStatus(navigationHint());
    requestDraw();
  }, inputOptions);
  controls.addEventListener('change', requestDraw);

  function frameCamera() {
    const { clientWidth: width, clientHeight: height } = element;
    if (!width || !height) return;
    camera.aspect = width / height;
    if (!flying && preset === 'overview' && !compactMedia.matches) {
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
  refreshVisibility();

  async function setCollision(mode, enabled) {
    if (mode === 'collision') showCollision = enabled;
    else showCollisionFill = enabled;
    if (enabled && (loadCollision || embeddedBoxes.length) && !pendingCollision) {
      pendingCollision = (async () => {
        let model;
        if (embeddedBoxes.length) model = embeddedCollision(embeddedBoxes, collisionFill);
        else {
          const {blob, extensions} = await loadCollision();
          if (ended) return;
          ({scene:model} = await loadScene(blob, extensions, renderer));
        }
        colliderResources = sceneResources(model);
        if (ended) { disposeResources(colliderResources); return; }
        colliderRoot = model;
        model.updateMatrixWorld(true);
        for (const {object} of colliderResources.drawables) {
          if (!object.isMesh) continue;
          const line = new THREE.LineSegments(new THREE.EdgesGeometry(object.geometry, 20), lineMaterial);
          // Keep outlines as siblings so the surface and wire are independently visible.
          line.matrix.copy(object.matrixWorld);
          line.matrixAutoUpdate = false;
          scene.add(line);
          object.material = collisionFill;
          colliderItems.push({surface:object,line});
        }
        scene.add(model);
      })().catch(error => {
        pendingCollision = null;
        onStatus(error.message);
        throw error;
      });
    }
    await pendingCollision;
    for (const {surface,line} of colliderItems) {
      surface.visible = showCollisionFill;
      line.visible = showCollision;
    }
    requestDraw();
  }

  return {
    element,
    get hint() { return navigationHint(); },
    get flying() { return flying; },
    get navigationMode() { return navigationMode; },
    review: { profile:view?.profile, hasStart:Boolean(view?.camera), hasRoof:Boolean(roofPlane || roofs.length),
      survey:Object.entries(view?.survey ?? {}).map(([id, preset]) => [id, preset.label]), deepSix,
      hasBoundary:Boolean(boundary), hasCollision:Boolean(loadCollision || embeddedBoxes.length), hasSub:hullMeshes.size>0,
      hasCrowdAnimation:Boolean(crowdClip), layersFound },
    setPreset,
    resetCamera: () => setPreset(preset),
    toggleFlight,
    setNavigationMode,
    zoomBy,
    setTouchMotion,
    clearSelection,
    frameSelection,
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
      if (faceoffGrade) faceoffGrade.value = mode === 'studio' ? 1 : 0;
      scene.environmentIntensity = low ? .18 : .55;
      key.intensity = low ? .2 : 1.1;
      fill.intensity = low ? .5 : 1.25;
      const [, skyTint, groundTint, directTint, exposure] = reviewLighting(view?.profile)[mode] ?? [];
      fill.color.set(skyTint ?? 0xfff3e4);
      fill.groundColor.set(groundTint ?? 0x65758c);
      key.color.set(directTint ?? 0xfff0d8);
      renderer.toneMappingExposure = exposure ?? 1;
      requestDraw();
    },
    setWireframe(enabled) {
      if (enabled && !wireMeshes.size) for (const mesh of pickables) {
        const material = hullMeshes.has(mesh) ? neonSub : neon;
        const wire = mesh.isInstancedMesh ? new THREE.InstancedMesh(mesh.geometry, material, mesh.count) :
          new THREE.Mesh(mesh.geometry, material);
        if (mesh.isInstancedMesh) wire.instanceMatrix = mesh.instanceMatrix;
        wire.renderOrder = 2;
        mesh.add(wire);
        wireMeshes.set(mesh, wire);
      }
      for (const wire of wireMeshes.values()) wire.visible = enabled;
      requestDraw();
    },
    setBoundary(enabled) {
      if (boundary) boundary.visible = enabled;
      requestDraw();
    },
    setCollision,
    setLayer(layer, enabled) {
      visibleLayers[layer] = enabled;
      refreshVisibility();
    },
    setCrowdAnimation(enabled) {
      crowdAnimation = Boolean(crowdMixer && enabled);
      crowdFrameTime = null;
      lastStats = 0;
      requestDraw();
    },
    setSubCutaway(enabled) {
      showSub = enabled;
      for (const material of [...hullMaterials, neonSub]) {
        material.clippingPlanes = enabled ? [subPlane] : null;
      }
      clearSelection();
    },
    setWater(enabled, preset) {
      if (!water) return;
      effects = enabled;
      water.power.value = enabled ? 1 : 0;
      water.frequency.value = causticPresets[preset] ?? 1;
      lastStats = 0;
      requestDraw();
    },
    dispose() {
      ended = true;
      stopMotion();
      activePointers.clear();
      inputEvents.abort();
      observer.disconnect();
      controls.removeEventListener('change', requestDraw);
      controls.dispose();
      clearSelection(false);
      cancelAnimationFrame(pendingFrame);
      crowdMixer?.uncacheRoot(root);
      outline.geometry.dispose();
      outline.material.dispose();
      studio.dispose();
      if (boundary) {boundary.geometry.dispose();boundary.material.dispose();}
      for (const {line} of colliderItems) line.geometry.dispose();
      if (colliderRoot) disposeResources(colliderResources);
      lineMaterial.dispose();
      collisionFill.dispose();
      neon.dispose();
      neonSub.dispose();
      disposeResources(resources);
      renderer.dispose();
      renderer.forceContextLoss();
      element.remove();
    },
  };
}
