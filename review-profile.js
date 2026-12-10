// The camera and bounds are in exported GLB units (meters).
const profiles = {
  'deep-six': {
    camera: {target: [0, 5, -2], orbit: [61, 61, 85]},
    bounds: [[-44, 0, -24], [44, 26.8, 24]],
    collision: 'assets/deep-six/deepsix_collision.glb',
  },
  embassy: {
    camera: {target: [0, 2, 0], orbit: [148, 47, 96]},
    bounds: [[-40.5, 0, -28.6], [40.5, 6, 28.6]],
    collision: 'assets/embassy/embassy_collision.glb',
    cutawayHeight: 5.8,
  },
  faceoff: {
    camera: {target: [-4, 2, 0], orbit: [63, 77, 53]},
    cutawayHeight: 23.25,
  },
  crown: {
    camera: {target: [0, 1, 0], orbit: [48, 60, 95]},
    cutawayHeight: 13,
    survey: {
      plan: {label: 'Overhead lane plan', position: [0, 65, .01], target: [0, 0, 0]},
      center: {label: 'Raised centre deck', position: [-15, 8.5, 9], target: [4, 2.6, 0]},
      walkway: {label: 'Right-side walkway', position: [22, 10.6, -7], target: [-6, 2.6, -21.4]},
      underpass: {label: 'Centre underpass', position: [0, 1.58, -8.25], target: [0, 1.4, 6.36]},
      apron: {label: 'Aircraft apron', position: [-31, 8.7, -35.5], target: [-12, 1.6, -45]},
      transitCases: {label: 'Transit-case cover', position: [-39, 3.25, -10.8], target: [-34.8, 1.15, -2.8]},
      scale: {label: 'Centre deck scale', position: [-12, 4.8, 8.3], target: [-7.1, 3.65, 4]},
      west: {label: 'West spawn', position: [-42, 3.5, -9.3], target: [-16, 2.3, -3]},
      east: {label: 'East spawn', position: [42, 3.5, 9.3], target: [16, 2.3, 3]},
    },
  },
};

export function defaultReviewView(key) {
  return Object.hasOwn(profiles,key) ? {profile: key, ...profiles[key]} : {};
}

export function reviewKey(filename) {
  return filename.toLowerCase().replace(/\.(?:map\.json|preview\.json|glb)$/, '').replaceAll(' ', '-').replace(/^deepsix$/, 'deep-six');
}

export function embeddedReviewData(gltf, mapId) {
  const metadata = gltf.nodes?.find(node => node.extras?.gunfight?.mapId === mapId)?.extras.gunfight;
  if (!metadata) return null;
  const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const {x, z} = metadata.bounds ?? {};
  const bounds = [x, z].every(value => Number.isFinite(value) && value > 0) ? [[-x, 0, -z], [x, .08, z]] : undefined;
  const spawns = Array.isArray(metadata.spawns) ? metadata.spawns.slice(0, 4).filter(point) : [];
  const collision = Array.isArray(metadata.collision) ? metadata.collision.filter(box =>
    point(box?.min) && point(box?.max) && box.min.every((value, i) => value < box.max[i])) : [];
  return {bounds, spawns, collision};
}

const deepSixLighting = {
  studio: ['Neutral', '#c2d2d1', '#62594c', '#ffffff', 1.22],
  underwater: ['Teal & Amber', '#6ab8bc', '#2a1e14', '#ffc890', 1.14],
  pacific: ['Pacific Blue', '#659cce', '#393d54', '#bbdef6', 1.16],
  kelp: ['Kelp Green', '#7da888', '#49412b', '#ead29c', 1.21],
  twilight: ['Violet Twilight', '#2b2e4e', '#2f2945', '#dcc2ec', 1.08],
};

export function reviewLighting(profile) {
  if (profile === 'deep-six') return deepSixLighting;
  if (profile === 'faceoff') return {studio: ['Richer color'], original: ['Original color'], low: ['Low light']};
  if (profile === 'crown') return {
    studio: ['Source preview', '#e6e8dc', '#6e6a5c', '#ffe8c8', 1],
    inspection: ['Bright inspection', '#ecf4ed', '#828570', '#fff2dc', 1.25],
    low: ['Low light'],
  };
  const settings = {studio: ['Studio'], low: ['Low light']};
  if (profile === 'embassy') settings.gala = ['Gala Gold', '#e8cd9b', '#69533b', '#ffd08a', 1.12];
  return settings;
}
