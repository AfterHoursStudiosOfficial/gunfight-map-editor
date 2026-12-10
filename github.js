import { defaultReviewView } from './review-profile.js';

export const repo = 'https://github.com/AfterHoursStudiosOfficial/GunFight-Maps';
const apiRoot = 'https://api.github.com';
const repoPath = '/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const filenamePattern = /^[a-z0-9][a-z0-9-]{0,69}(?:\.preview\.json|\.glb)$/;
const draftPrefix = 'refs/heads/map-draft/';
const commitPattern = /^[a-f0-9]{40}$/;
// Commit manifests are immutable. Keep resolved filenames across Worker requests
// and browser polls; every list still authenticates its main/branch reads.
// This cache contains no credentials or model contents.
const draftManifests = new Map();
const maximumDraftManifests = 256;

export const isMapFilename = (file) => filenamePattern.test(file);
// Old shared links can still select the corresponding 3D map by slug.
export const mapKey = (file) => file.replace(/\.(?:map\.json|preview\.json|glb)$/, '');
export const isModel = (file) => file.endsWith('.glb');
const isPreview = (file) => file.endsWith('.preview.json');
const formatPriority = (file) => isPreview(file) ? 2 : isModel(file) ? 1 : 0;
const glbPath = /^[A-Za-z0-9_-][\w.-]*(?:\/[A-Za-z0-9_-][\w.-]*)*\.glb$/;

function previewView(view) {
  if (view === undefined) return null;
  if (!view || typeof view !== 'object') throw new Error('Invalid 3D preview settings.');
  const { camera, hiddenNodes, sourceBytes, nodeCount, cutawayHeight } = view;
  const vector = (values, limits) => Array.isArray(values) && values.length === limits.length &&
    Array.from(values).every((value, index) => Number.isFinite(value) &&
      value >= limits[index][0] && value <= limits[index][1]);
  const result = {};
  if (cutawayHeight !== undefined) {
    if (!Number.isFinite(cutawayHeight) || Math.abs(cutawayHeight) > 10_000) {
      throw new Error('The roof cutaway height must be a number in meters.');
    }
    result.cutawayHeight = cutawayHeight;
  }
  if (camera !== undefined) {
    if (!vector(camera?.target, Array(3).fill([-10_000, 10_000])) ||
        !vector(camera?.orbit, [[-360, 360], [1, 179], [.05, 10_000]])) {
      throw new Error('The preview camera needs a target in meters and a valid orbit.');
    }
    result.camera = { target: camera.target, orbit: camera.orbit };
  }
  if (hiddenNodes !== undefined) {
    if (!Number.isInteger(sourceBytes) || sourceBytes < 20 || sourceBytes > 100_000_000 ||
        !Number.isInteger(nodeCount) || nodeCount < 1 || nodeCount > 1_000_000 ||
        !Array.isArray(hiddenNodes) || hiddenNodes.length > 128 ||
        !hiddenNodes.every((id) => Number.isInteger(id) && id >= 0 && id < nodeCount)) {
      throw new Error('Hidden preview nodes need valid indices and the size and node count of the source GLB.');
    }
    Object.assign(result, { hiddenNodes, sourceBytes, nodeCount });
  }
  return result;
}

export function walkthroughUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname.endsWith('.ts.net') &&
        !url.username && !url.password && !url.port && !url.search) return url.href;
  } catch { /* The descriptor must contain a URL. */ }
  return null;
}
export const fileUrl = (file, ref = 'main', action = 'blob') =>
  repo + '/' + action + '/' + ref.split('/').map(encodeURIComponent).join('/') + '/maps/' + encodeURIComponent(file);
export const isRepositoryToken = (token) => /^(github_pat_|ghu_)[a-zA-Z0-9_]{20,300}$/.test(token);

export function privateLibrary(token) {
  async function github(path, { signal, allowMissing = false, raw = false } = {}) {
    const inBrowser = typeof window === 'object';
    const response = await fetch(apiRoot + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        ...(inBrowser ? {} : { 'User-Agent': 'AfterHoursStudios-GunFight-Map-Editor' }),
      },
      redirect: 'manual', cache: 'no-store', signal,
      ...(inBrowser ? { credentials: 'omit' } : {}),
    });
    if (response.status === 404 && allowMissing) return null;
    if (response.status === 401) throw new Error('GitHub rejected this token. Connect again with a valid one.', { cause: 401 });
    if (response.status === 403 || response.status === 404) {
      throw new Error('GitHub denied access to the private map repo. Check your repo and token permissions.', { cause: response.status });
    }
    if (response.status === 413 && raw) throw new Error('This model exceeds the browser preview limit. Export a smaller GLB preview.');
    if (!response.ok) throw new Error('GitHub is temporarily unavailable.');
    return raw ? response : response.json();
  }

  function filePath(path, ref) {
    return repoPath + '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(ref);
  }

  function collision({file, ref, commit}, signal) {
    if (!isMapFilename(file)) throw new Error('Select a 3D map preview.');
    const path = defaultReviewView(mapKey(file)).collision;
    return path ? github(filePath(path, commit ?? ref), {signal, allowMissing:true, raw:true}) : null;
  }

  async function draftFile(key, commit, signal) {
    let files = draftManifests.get(commit);
    if (!files) {
      const entries = await github(filePath('maps', commit), {signal, allowMissing:true});
      files = new Set((entries ?? []).filter(item => item.type === 'file' && isMapFilename(item.name))
        .map(item => item.name));
      if (draftManifests.size >= maximumDraftManifests) draftManifests.delete(draftManifests.keys().next().value);
      draftManifests.set(commit, files);
    }
    return [key + '.preview.json', key + '.glb'].find(file => files.has(file));
  }

  return {
    verify: (signal) => github(repoPath, { signal }),
    collision,
    async list(signal) {
      const [entries, drafts] = await Promise.all([
        github(repoPath + '/contents/maps?ref=main', { signal, allowMissing: true }),
        github(repoPath + '/git/matching-refs/heads/map-draft', { signal }),
      ]);
      const maps = new Map();
      for (const item of entries ?? []) {
        if (item.type === 'file' && isMapFilename(item.name)) {
          const key = mapKey(item.name);
          if (!maps.has(key) || formatPriority(item.name) > formatPriority(maps.get(key).file)) {
            maps.set(key, { key, file: item.name, ref: 'main', revision: item.sha });
          }
        }
      }
      const pending = drafts.filter(branch => typeof branch.ref === 'string' && branch.ref.startsWith(draftPrefix) &&
        isMapFilename(branch.ref.slice(draftPrefix.length) + '.glb') && commitPattern.test(branch.object?.sha ?? ''));
      let next = 0;
      // Bound cold-cache requests; unchanged commits add no requests to the 25s poll.
      await Promise.all(Array.from({length: Math.min(4, pending.length)}, async () => {
        while (next < pending.length) {
          const branch = pending[next++];
          const key = branch.ref.slice(draftPrefix.length);
          const commit = branch.object.sha;
          const file = await draftFile(key, commit, signal);
          // A 2D-only or missing draft must not replace a usable main 3D preview.
          if (file) maps.set(key, {key, file, ref:branch.ref.slice('refs/heads/'.length), revision:commit, commit});
        }
      }));
      return [...maps.values()].sort((a, b) => a.key.localeCompare(b.key));
    },
    async load({ file, ref, commit }, signal) {
      if (!isMapFilename(file)) throw new Error('Select a 3D map preview.');
      const key = mapKey(file);
      const files = commit ? [key + '.preview.json', key + '.glb'] : [file];
      const pinnedRef = commit ?? ref;
      const defaults = defaultReviewView(key);
      const getCollision = defaults.collision ? async () => {
        const response = await collision({file, ref, commit}, signal);
        return response?.blob() ?? null;
      } : null;
      for (const candidate of files) {
        const raw = isModel(candidate);
        const result = await github(filePath('maps/' + candidate, pinnedRef),
          { signal, allowMissing: true, raw });
        if (!result) continue;
        if (raw) return { format: 'glb', file: candidate, response: result, revision: commit ?? null, view: defaults, getCollision };
        if (result.encoding !== 'base64' || result.size > 1_000_000) throw new Error('This 3D preview descriptor is too large or has an unsupported encoding.');
        const bytes = Uint8Array.from(atob(result.content), (char) => char.charCodeAt(0));
        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (isPreview(candidate)) {
          if (data?.viewerUrl !== undefined) {
            const url = walkthroughUrl(data.viewerUrl);
            if (!url) throw new Error('The walkthrough needs a trusted HTTPS preview URL.');
            return { format: 'walkthrough', file: candidate, url, revision: commit ?? result.sha };
          }
          if (typeof data?.model !== 'string' || !glbPath.test(data.model)) throw new Error('The preview must point to a GLB file in the same repository.');
          const view = { ...defaults, ...previewView(data.view) };
          const model = await github(filePath(data.model, pinnedRef), { signal, allowMissing: true, raw: true });
          if (!model) throw new Error('The GLB listed in this map’s preview is missing.');
          return { format: 'glb', file: candidate, response: model, revision: commit ?? result.sha, view, getCollision };
        }
      }
      throw new Error('This branch does not contain the map file yet.');
    },
  };
}

