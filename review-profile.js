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
};

export function defaultReviewView(key) {
  return Object.hasOwn(profiles,key) ? {profile: key, ...profiles[key]} : {};
}

export function reviewKey(filename) {
  return filename.toLowerCase().replace(/\.(?:map\.json|preview\.json|glb)$/, '').replaceAll(' ', '-').replace(/^deepsix$/, 'deep-six');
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
  const settings = {studio: ['Studio'], low: ['Low light']};
  if (profile === 'embassy') settings.gala = ['Gala Gold', '#e8cd9b', '#69533b', '#ffd08a', 1.12];
  return settings;
}
