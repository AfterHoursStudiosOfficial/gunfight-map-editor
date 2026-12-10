const repo = 'https://github.com/AfterHoursStudiosOfficial/GunFight-Maps';
const apiRoot = 'https://api.github.com';
const repoPath = '/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const filenamePattern = /^[a-z0-9][a-z0-9-]{0,69}(?:\.map\.json|\.preview\.json|\.glb)$/;
const draftPrefix = 'refs/heads/map-draft/';
const commitPattern = /^[a-f0-9]{40}$/;

const isMapFilename = (file) => filenamePattern.test(file);
const mapKey = (file) => file.replace(/\.(?:map\.json|preview\.json|glb)$/, '');
const isModel = (file) => file.endsWith('.glb');
const isPreview = (file) => file.endsWith('.preview.json');
const formatPriority = (file) => isModel(file) ? 2 : isPreview(file) ? 1 : 0;
const glbPath = /^[A-Za-z0-9_-][\w.-]*(?:\/[A-Za-z0-9_-][\w.-]*)*\.glb$/;

function walkthroughUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname.endsWith('.ts.net') &&
        !url.username && !url.password && !url.port && !url.search) return url.href;
  } catch { /* The descriptor must contain a URL. */ }
  return null;
}
const fileUrl = (file, ref = 'main', action = 'blob') =>
  repo + '/' + action + '/' + ref.split('/').map(encodeURIComponent).join('/') + '/maps/' + encodeURIComponent(file);
const isRepositoryToken = (token) => /^(github_pat_|ghu_)[a-zA-Z0-9_]{20,300}$/.test(token);

function privateLibrary(token) {
  async function github(path, { signal, allowMissing = false, raw = false } = {}) {
    const response = await fetch(apiRoot + path, {
      headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
      redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
    });
    if (response.status === 404 && allowMissing) return null;
    if (response.status === 401) throw new Error('GitHub rejected this token. Connect again with a valid one.');
    if (response.status === 403 || response.status === 404) throw new Error('GitHub denied access to the private map repo. Check your repo and token permissions.');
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


const pages = 'https://afterhoursstudiosofficial.github.io/gunfight-map-editor/';
const github = 'https://github.com';
const repositoryId = '1490564944';
const sessionCookie = '__Host-gunfight-session';
const loginCookie = '__Host-gunfight-login';
const gitSha = /^[a-f0-9]{40}$/;
const oauthCode = /^[a-zA-Z0-9_-]{8,256}$/;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/model.js', ['model.js', 'text/javascript; charset=utf-8']],
  ['/github.js', ['github.js', 'text/javascript; charset=utf-8']],
  ['/sign-in.js', ['sign-in.js', 'text/javascript; charset=utf-8']],
  ['/viewer-3d.js', ['viewer-3d.js', 'text/javascript; charset=utf-8']],
]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net/npm/@google/model-viewer@4.1.0/dist/model-viewer.min.js; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:; frame-src https://*.ts.net; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function json(value, status = 200) {
  return Response.json(value, { status, headers });
}

function redirect(location, cookies = []) {
  const response = new Response(null, { status: 303, headers: { ...headers, Location: location } });
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode64(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
}

function cookie(name, value, seconds) {
  return name + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=Lax';
}

function cookieValue(request, name) {
  return (request.headers.get('Cookie') ?? '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
}

async function encryptionKey(env) {
  const secret = await crypto.subtle.importKey('raw', encoder.encode(env.GITHUB_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(env.SITE_ORIGIN), info: encoder.encode('gunfight/session/v1'),
  }, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(env, name, fields, ttl) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify({ ...fields, expires: Date.now() + ttl * 1000 }));
  const cipher = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: encoder.encode(name),
  }, await encryptionKey(env), data);
  return cookie(name, base64url(iv) + '.' + base64url(new Uint8Array(cipher)), ttl);
}

async function open(request, env, name) {
  const value = cookieValue(request, name);
  if (!value || value.length > 3800) return null;
  try {
    const [iv, cipher] = value.split('.');
    const plain = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: decode64(iv), additionalData: encoder.encode(name),
    }, await encryptionKey(env), decode64(cipher));
    const data = JSON.parse(decoder.decode(plain));
    return data.expires > Date.now() ? data : null;
  } catch {
    return null;
  }
}

async function startSignIn(url, env) {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  const file = url.searchParams.get('map') ?? '';
  const login = await seal(env, loginCookie, { state, verifier, file: isMapFilename(file) ? file : null }, 600);
  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID, redirect_uri: env.SITE_ORIGIN + '/auth/callback',
    state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'false',
  });
  return redirect(github + '/login/oauth/authorize?' + params, [login]);
}

async function finishSignIn(request, url, env) {
  const login = await open(request, env, loginCookie);
  const expired = cookie(loginCookie, '', 0);
  const code = url.searchParams.get('code') ?? '';
  if (!login || login.state !== url.searchParams.get('state') || !oauthCode.test(code)) {
    return redirect('/?auth=retry', [expired]);
  }
  const result = await fetch(github + '/login/oauth/access_token', {
    method: 'POST', redirect: 'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code,
      code_verifier: login.verifier, redirect_uri: env.SITE_ORIGIN + '/auth/callback', repository_id: repositoryId,
    }),
  });
  if (!result.ok) return redirect('/?auth=retry', [expired]);
  const { access_token: token, expires_in: expires } = await result.json();
  if (!/^ghu_[a-zA-Z0-9_]{20,300}$/.test(token ?? '') || !Number.isInteger(expires) || expires < 1) {
    return redirect('/?auth=retry', [expired]);
  }
  try {
    const repo = await privateLibrary(token).verify();
    if (String(repo.id) !== repositoryId || !repo.private) return redirect('/?auth=access', [expired]);
  } catch {
    return redirect('/?auth=access', [expired]);
  }
  const session = await seal(env, sessionCookie, { token }, Math.min(expires, 28800));
  return redirect(login.file ? '/?map=' + encodeURIComponent(login.file) : '/', [expired, session]);
}

async function asset(path) {
  const [name, type] = assets.get(path);
  const source = await fetch(pages + name, { redirect: 'error' });
  if (!source.ok) return json({ error: 'The editor build is unavailable. Try again shortly.' }, 502);
  if (path === '/') {
    const html = await source.text();
    return new Response(html.replace('<body>', '<body data-session-auth="true">'),
      { headers: { ...headers, 'Content-Type': type } });
  }
  return new Response(source.body, { headers: { ...headers, 'Content-Type': type } });
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!env.SITE_ORIGIN || url.origin !== env.SITE_ORIGIN) return json({ error: 'Unknown site address.' }, 404);
  if (request.method === 'GET' && assets.has(path)) return asset(path);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return json({ error: 'GitHub sign-in has not been configured.' }, 503);
  }
  if (request.method === 'GET' && path === '/login') return startSignIn(url, env);
  if (request.method === 'GET' && path === '/auth/callback') return finishSignIn(request, url, env);
  if (path === '/api/logout' && request.method === 'POST' && request.headers.get('Origin') === url.origin) {
    const response = json({ ok: true });
    response.headers.set('Set-Cookie', cookie(sessionCookie, '', 0));
    return response;
  }
  if (request.method !== 'GET' || !['/api/session', '/api/maps', '/api/map'].includes(path)) {
    return json({ error: 'Page not found.' }, 404);
  }
  const session = await open(request, env, sessionCookie);
  if (path === '/api/session') return json({ connected: Boolean(session) });
  if (!session) return json({ error: 'Sign in to GitHub to view your private map library.' }, 401);
  const library = privateLibrary(session.token);
  if (path === '/api/maps') return json(await library.list());
  const file = url.searchParams.get('file') ?? '';
  const ref = url.searchParams.get('ref');
  const commit = url.searchParams.get('commit');
  if (!isMapFilename(file) ||
      !(ref === 'main' && commit === null || ref === 'map-draft/' + mapKey(file) && gitSha.test(commit ?? ''))) {
    return json({ error: 'Choose a map from the shared dropdown.' }, 400);
  }
  const result = await library.load({ file, ref, commit });
  if (result.format === 'glb') {
    return new Response(result.response.body, { headers: {
      ...headers,
      'Content-Type': 'model/gltf-binary',
      'X-Gunfight-Map': result.file,
      'X-Gunfight-Revision': result.revision ?? '',
    } });
  }
  return json(result);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (request.url.startsWith((env.SITE_ORIGIN ?? '') + '/auth/callback')) {
        return redirect('/?auth=retry', [cookie(loginCookie, '', 0)]);
      }
      if (error.message === 'GitHub rejected this token. Connect again with a valid one.') {
        const response = json({ error: 'Your GitHub session expired. Sign in again.' }, 401);
        response.headers.set('Set-Cookie', cookie(sessionCookie, '', 0));
        return response;
      }
      if (error.message.startsWith('GitHub denied')) return json({ error: 'Your GitHub account needs access to GunFight-Maps.' }, 403);
      if (error.message === 'This branch does not contain the map file yet.') {
        return json({ error: error.message }, 404);
      }
      return json({ error: 'The editor could not load this request. Try again shortly.' }, 502);
    }
  },
};
