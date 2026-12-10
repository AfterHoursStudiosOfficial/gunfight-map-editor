// The published landing page sends users here once GitHub sign-in is configured.
export const signInSite = 'https://gunfight-map-editor.joewels99.workers.dev';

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
      return (async () => {
        const response = await fetch('/api/map?' + params, { cache: 'no-store', signal });
        if (response.ok && response.headers.get('Content-Type') === 'model/gltf-binary') {
          return {
            format: 'glb', file: response.headers.get('X-Gunfight-Map'),
            revision: response.headers.get('X-Gunfight-Revision'), response,
            view: JSON.parse(response.headers.get('X-Gunfight-View')),
            getCollision: response.headers.get('X-Gunfight-Collision') === 'available' ? async () => {
              const collision = await fetch('/api/collision?' + params, {cache:'no-store',signal});
              return collision.ok ? collision.blob() : null;
            } : null,
          };
        }
        const result = await response.json();
        if (!response.ok) {
          const error = new Error(result.error || 'This map could not be loaded.');
          error.status = response.status;
          throw error;
        }
        return result;
      })();
    },
    signOut: () => request('/api/logout', { method: 'POST' }),
  };
}
