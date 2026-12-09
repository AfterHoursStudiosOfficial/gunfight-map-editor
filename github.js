export const repo = 'https://github.com/AfterHoursStudiosOfficial/GunFight-Maps';
const apiRoot = 'https://api.github.com';
const repoPath = '/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const filenamePattern = /^[a-z0-9][a-z0-9-]{0,69}\.map\.json$/;

export const isMapFilename = (file) => filenamePattern.test(file);
export const fileUrl = (file) => repo + '/blob/main/maps/' + encodeURIComponent(file);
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
      const entries = await github(repoPath + '/contents/maps?ref=main', { signal, allowMissing: true });
      return Array.isArray(entries)
        ? entries.filter((item) => item.type === 'file' && isMapFilename(item.name)).sort((a, b) => a.name.localeCompare(b.name))
        : [];
    },
    async load(file, signal) {
      if (!isMapFilename(file)) throw new Error('Select a GunFight map file.');
      const result = await github(repoPath + '/contents/maps/' + encodeURIComponent(file) + '?ref=main', { signal });
      if (result.encoding !== 'base64' || result.size > 1_000_000) throw new Error('This map is too large for the browser editor.');
      const bytes = Uint8Array.from(atob(result.content), (char) => char.charCodeAt(0));
      return { map: JSON.parse(new TextDecoder().decode(bytes)), sha: result.sha };
    },
  };
}
