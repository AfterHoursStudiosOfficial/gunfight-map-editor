export const repo = 'https://github.com/AfterHoursStudiosOfficial/GunFight-Maps';
const apiRoot = 'https://api.github.com';
const repoPath = '/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const filenamePattern = /^[a-z0-9][a-z0-9-]{0,69}\.map\.json$/;
const draftPrefix = 'refs/heads/map-draft/';
const commitPattern = /^[a-f0-9]{40}$/;

export const isMapFilename = (file) => filenamePattern.test(file);
export const fileUrl = (file, ref = 'main', action = 'blob') =>
  repo + '/' + action + '/' + ref.split('/').map(encodeURIComponent).join('/') + '/maps/' + encodeURIComponent(file);
export const isRepositoryToken = (token) => /^(github_pat_|ghu_)[a-zA-Z0-9_]{20,300}$/.test(token);

export function privateLibrary(token) {
  async function github(path, { signal, allowMissing = false } = {}) {
    const response = await fetch(apiRoot + path, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
      redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
    });
    if (response.status === 404 && allowMissing) return null;
    if (response.status === 401) throw new Error('GitHub rejected this token. Connect again with a valid one.');
    if (response.status === 403 || response.status === 404) throw new Error('GitHub denied access to the private map repo. Check your repo and token permissions.');
    if (!response.ok) throw new Error('GitHub is temporarily unavailable.');
    return response.json();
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
          maps.set(item.name, { file: item.name, ref: 'main', revision: item.sha });
        }
      }
      for (const branch of drafts) {
        if (typeof branch.ref !== 'string' || !branch.ref.startsWith(draftPrefix)) continue;
        const file = branch.ref.slice(draftPrefix.length) + '.map.json';
        const commit = branch.object?.sha;
        if (!isMapFilename(file) || !commitPattern.test(commit ?? '')) continue;
        maps.set(file, { file, ref: branch.ref.slice('refs/heads/'.length), revision: commit, commit });
      }
      return [...maps.values()].sort((a, b) => a.file.localeCompare(b.file));
    },
    async load({ file, ref, commit }, signal) {
      if (!isMapFilename(file)) throw new Error('Select a GunFight map file.');
      const result = await github(repoPath + '/contents/maps/' + encodeURIComponent(file) + '?ref=' + encodeURIComponent(commit ?? ref), { signal, allowMissing: true });
      if (!result) throw new Error('This branch does not contain the map file yet.');
      if (result.encoding !== 'base64' || result.size > 1_000_000) throw new Error('This map is too large for the browser editor.');
      const bytes = Uint8Array.from(atob(result.content), (char) => char.charCodeAt(0));
      return { map: JSON.parse(new TextDecoder().decode(bytes)), revision: commit ?? result.sha };
    },
  };
}
