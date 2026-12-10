export const repo = 'https://github.com/AfterHoursStudiosOfficial/GunFight-Maps';
const apiRoot = 'https://api.github.com';
const repoPath = '/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const filenamePattern = /^[a-z0-9][a-z0-9-]{0,69}(?:\.map\.json|\.preview\.json|\.glb)$/;
const draftPrefix = 'refs/heads/map-draft/';
const commitPattern = /^[a-f0-9]{40}$/;

export const isMapFilename = (file) => filenamePattern.test(file);
export const mapKey = (file) => file.replace(/\.(?:map\.json|preview\.json|glb)$/, '');
export const isModel = (file) => file.endsWith('.glb');
const isPreview = (file) => file.endsWith('.preview.json');
const formatPriority = (file) => isModel(file) ? 2 : isPreview(file) ? 1 : 0;
const glbPath = /^[A-Za-z0-9_-][\w.-]*(?:\/[A-Za-z0-9_-][\w.-]*)*\.glb$/;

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

  return {
    verify: (signal) => github(repoPath, { signal }),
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
      for (const branch of drafts) {
        if (typeof branch.ref !== 'string' || !branch.ref.startsWith(draftPrefix)) continue;
        const file = branch.ref.slice(draftPrefix.length) + '.map.json';
        const commit = branch.object?.sha;
        if (!isMapFilename(file) || !commitPattern.test(commit ?? '')) continue;
        const key = mapKey(file);
        maps.set(key, { key, file: maps.get(key)?.file ?? key + '.glb', ref: branch.ref.slice('refs/heads/'.length), revision: commit, commit });
      }
      return [...maps.values()].sort((a, b) => a.key.localeCompare(b.key));
    },
    async load({ file, ref, commit }, signal) {
      if (!isMapFilename(file)) throw new Error('Select a GunFight map file.');
      const key = mapKey(file);
      const files = commit ? [key + '.glb', key + '.preview.json', key + '.map.json'] : [file];
      const pinnedRef = commit ?? ref;
      for (const candidate of files) {
        const raw = isModel(candidate);
        const result = await github(filePath('maps/' + candidate, pinnedRef),
          { signal, allowMissing: true, raw });
        if (!result) continue;
        if (raw) return { format: 'glb', file: candidate, response: result, revision: commit ?? null };
        if (result.encoding !== 'base64' || result.size > 1_000_000) throw new Error('This 2D map is too large for the browser editor.');
        const bytes = Uint8Array.from(atob(result.content), (char) => char.charCodeAt(0));
        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (isPreview(candidate)) {
          if (data?.viewerUrl !== undefined) {
            const url = walkthroughUrl(data.viewerUrl);
            if (!url) throw new Error('The walkthrough needs a trusted HTTPS preview URL.');
            return { format: 'walkthrough', file: candidate, url, revision: commit ?? result.sha };
          }
          if (typeof data?.model !== 'string' || !glbPath.test(data.model)) throw new Error('The preview must point to a GLB file in the same repository.');
          const model = await github(filePath(data.model, pinnedRef), { signal, allowMissing: true, raw: true });
          if (!model) throw new Error('The GLB listed in this map’s preview is missing.');
          return { format: 'glb', file: candidate, response: model, revision: commit ?? result.sha };
        }
        return { format: '2d', file: candidate, map: data, revision: commit ?? result.sha };
      }
      throw new Error('This branch does not contain the map file yet.');
    },
  };
}
