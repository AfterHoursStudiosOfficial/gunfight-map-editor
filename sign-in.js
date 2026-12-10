// The published landing page sends users here once GitHub sign-in is configured.
export const signInSite = '';

export function sessionLibrary() {
  async function request(path, options) {
    const response = await fetch(path, { cache: 'no-store', ...options });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || 'GitHub sign-in is unavailable.');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  return {
    status: () => request('/api/session'),
    list: (signal) => request('/api/maps', { signal }),
    load: ({ file, ref, commit }, signal) => {
      const params = new URLSearchParams({ file, ref });
      if (commit) params.set('commit', commit);
      return request('/api/map?' + params, { signal });
    },
    signOut: () => request('/api/logout', { method: 'POST' }),
  };
}
