import { isMapFilename, mapKey, privateLibrary } from '../github.js';

const bundledAssets = null;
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
  ['/review-scene.js', ['review-scene.js', 'text/javascript; charset=utf-8']],
  ['/review-profile.js', ['review-profile.js', 'text/javascript; charset=utf-8']],
  ['/placement.html', ['placement.html', 'text/html; charset=utf-8']],
  ['/placement.js', ['placement.js', 'text/javascript; charset=utf-8']],
  ['/board', ['board.html', 'text/html; charset=utf-8']],
  ['/board.html', ['board.html', 'text/html; charset=utf-8']],
  ['/board.css', ['board.css', 'text/css; charset=utf-8']],
  ['/board.js', ['board.js', 'text/javascript; charset=utf-8']],
]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-7v//oCxXAqFstrYiMQqrjtK9IVdiwRhit5ZQLpcgC3I=' https://cdn.jsdelivr.net/npm/three@0.180.0/; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data: https://cdn.jsdelivr.net/npm/three@0.180.0/; worker-src blob:; frame-src https://*.ts.net; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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
  const next = url.searchParams.get('next') === 'board' ? 'board' : null;
  const login = await seal(env, loginCookie, { state, verifier, file: isMapFilename(file) ? file : null, next }, 600);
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
    method: 'POST', redirect: 'manual',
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
  } catch (error) {
    const status = [401, 403, 404].includes(error.cause) ? error.cause : 'unavailable';
    console.warn('GitHub map repository check failed', { status });
    const reason = status === 403 || status === 404 ? 'access' : 'verify';
    return redirect('/?auth=' + reason, [expired]);
  }
  const session = await seal(env, sessionCookie, { token }, Math.min(expires, 28800));
  const home = login.next === 'board' ? '/board' : login.file ? '/?map=' + encodeURIComponent(login.file) : '/';
  return redirect(home, [expired, session]);
}

function asset(path) {
  const [name, type] = assets.get(path);
  const source = bundledAssets?.[name];
  if (typeof source !== 'string') return json({ error: 'The editor build is unavailable. Try again shortly.' }, 502);
  const body = path === '/' || path === '/board' || path === '/board.html' ? source.replace('<body>', '<body data-session-auth="true">') : source;
  return new Response(body, { headers: { ...headers, 'Content-Type': type } });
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
  if (path.startsWith('/api/board')) return boardRoute(request, url, env);
  if (request.method !== 'GET' || !['/api/session', '/api/maps', '/api/map', '/api/collision'].includes(path)) {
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
  if (path === '/api/collision') {
    const collision = await library.collision({file,ref,commit}, request.signal);
    return collision ? new Response(collision.body, {headers:{...headers,'Content-Type':'model/gltf-binary'}}) :
      json({error:'Collision preview is unavailable for this revision.'},404);
  }
  const result = await library.load({ file, ref, commit });
  if (result.format === 'glb') {
    return new Response(result.response.body, { headers: {
      ...headers,
      'Content-Type': 'model/gltf-binary',
      'X-Gunfight-Map': result.file,
      'X-Gunfight-Revision': result.revision ?? '',
        ...(result.getCollision ? { 'X-Gunfight-Collision':'available' } : {}),
      ...(result.view ? { 'X-Gunfight-View': JSON.stringify(result.view) } : {}),
    } });
  }
  return json(result);
}


// Map board: catalog, thumbnails and each collaborator's ranked list live in GunFight-Maps.
// Catalog, people and thumbnails are read from main. Lists and shared ideas are written to
// the map-board branch (created from main on first save) so ranking commits stay off main.
const boardBranch = 'map-board';
const boardRepo = 'https://api.github.com/repos/AfterHoursStudiosOfficial/GunFight-Maps';
const loginPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const itemId = /^[a-z0-9][a-z0-9-]{0,40}$/;
const boardZones = ['focus', 'second', 'third', 'fourth', 'fifth', 'bulk', 'ideas', 'trash'];

async function gh(token, path, { method = 'GET', body, raw = false, allowMissing = false } = {}) {
  const response = await fetch(path.startsWith('https:') ? path : boardRepo + path, {
    method, redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + token, 'User-Agent': 'AfterHoursStudios-GunFight-Map-Editor',
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 404 && allowMissing) return null;
  if (!response.ok) {
    const error = new Error('GitHub ' + method + ' failed');
    error.status = response.status;
    if (method !== 'GET') {
      // Kept short and shown to the signed-in collaborator, so a failed save says why.
      const detail = await response.json().catch(() => null);
      error.detail = String(detail?.message ?? '').slice(0, 160);
      error.needs = String(response.headers.get('x-accepted-github-permissions') ?? '').slice(0, 80);
      error.step = method + ' ' + path.replace(/\?.*$/, '').split('/').slice(0, 3).join('/');
    }
    throw error;
  }
  return raw ? response : response.status === 204 ? null : response.json();
}

const contentPath = (file, ref) => '/contents/' + file.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(ref);

async function readJson(token, file, ref) {
  const result = await gh(token, contentPath(file, ref), { allowMissing: true });
  if (!result || Array.isArray(result) || result.encoding !== 'base64' || result.size > 500_000) return null;
  const bytes = Uint8Array.from(atob(result.content.replace(/\s/g, '')), (char) => char.charCodeAt(0));
  try { return { data: JSON.parse(decoder.decode(bytes)), sha: result.sha }; } catch { return null; }
}

function encodeJson(value) {
  const bytes = encoder.encode(JSON.stringify(value, null, 1) + '\n');
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

async function boardRef(token) {
  return await gh(token, '/git/ref/heads/' + boardBranch, { allowMissing: true }) ? boardBranch : 'main';
}

async function ensureBranch(token) {
  if (await gh(token, '/git/ref/heads/' + boardBranch, { allowMissing: true })) return;
  const main = await gh(token, '/git/ref/heads/main');
  try {
    await gh(token, '/git/refs', { method: 'POST', body: { ref: 'refs/heads/' + boardBranch, sha: main.object.sha } });
  } catch (error) {
    if (error.status !== 422) throw error; // Created by the other collaborator a moment ago.
  }
}

async function writeJson(token, file, value, message) {
  await ensureBranch(token);
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await gh(token, contentPath(file, boardBranch), { allowMissing: true });
    try {
      return await gh(token, '/contents/' + file.split('/').map(encodeURIComponent).join('/'), {
        method: 'PUT',
        body: { message, content: encodeJson(value), branch: boardBranch, ...(current?.sha ? { sha: current.sha } : {}) },
      });
    } catch (error) {
      if (error.status !== 409 || attempt) throw error;
    }
  }
}

function cleanList(input) {
  const seen = new Set();
  const list = {};
  for (const zone of boardZones) {
    list[zone] = [];
    for (const id of Array.isArray(input?.[zone]) ? input[zone].slice(0, 400) : []) {
      if (typeof id === 'string' && itemId.test(id) && !seen.has(id)) { seen.add(id); list[zone].push(id); }
    }
  }
  return list;
}

const cleanText = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

async function readBody(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return null;
  const text = await request.text();
  if (text.length > 60_000) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function boardRoute(request, url, env) {
  const session = await open(request, env, sessionCookie);
  if (!session) return json({ error: 'Sign in with GitHub to open the map board.', signIn: true }, 401);
  const token = session.token;
  const path = url.pathname;
  try {
    if (request.method === 'GET' && path.startsWith('/api/board/thumb/')) {
      const id = path.slice('/api/board/thumb/'.length);
      if (!itemId.test(id)) return json({ error: 'Unknown map.' }, 404);
      const image = await gh(token, contentPath('board/thumbs/' + id + '.webp', 'main'), { raw: true, allowMissing: true });
      if (!image) return json({ error: 'No picture for this map yet.' }, 404);
      return new Response(image.body, { headers: { ...headers, 'Cache-Control': 'private, max-age=86400', 'Content-Type': 'image/webp' } });
    }
    const me = (await gh(token, 'https://api.github.com/user')).login;
    if (request.method === 'GET' && path === '/api/board') {
      const ref = await boardRef(token);
      const [catalog, people, ideas, dir, thumbDir] = await Promise.all([
        readJson(token, 'board/catalog.json', 'main'),
        readJson(token, 'board/people.json', 'main'),
        readJson(token, 'board/ideas.json', ref),
        gh(token, contentPath('board/lists', ref), { allowMissing: true }),
        gh(token, contentPath('board/thumbs', 'main'), { allowMissing: true }),
      ]);
      // Picture versions, so a replaced picture is fetched again instead of served from cache.
      const thumbs = {};
      for (const item of Array.isArray(thumbDir) ? thumbDir : []) {
        if (item.type === 'file' && item.sha && /^[a-z0-9-]+\.webp$/.test(item.name)) thumbs[item.name.slice(0, -5)] = String(item.sha).slice(0, 10);
      }
      // Curated ideas (pictures, edits) live on main; ideas added from the board live on the
      // save branch. Show main's version of an idea, then any the branch adds.
      const mainIdeas = ref === 'main' ? null : await readJson(token, 'board/ideas.json', 'main');
      const ideaList = [];
      const seen = new Set();
      for (const idea of [...(mainIdeas?.data?.ideas ?? []), ...(ideas?.data?.ideas ?? [])]) {
        if (!idea || typeof idea.id !== 'string' || seen.has(idea.id)) continue;
        seen.add(idea.id);
        ideaList.push(idea);
      }
      const lists = {};
      await Promise.all((Array.isArray(dir) ? dir : []).filter((item) => item.type === 'file' && /^[A-Za-z0-9-]+\.json$/.test(item.name))
        .slice(0, 20).map(async (item) => {
          const login = item.name.slice(0, -5);
          const result = await readJson(token, 'board/lists/' + item.name, ref);
          if (result && loginPattern.test(login)) lists[login] = { ...cleanList(result.data), t: Number(result.data.t) || 0, by: login };
        }));
      return json({ me, branch: ref, catalog: catalog?.data ?? null, people: people?.data ?? {}, ideas: ideaList, lists, thumbs });
    }
    if (request.method === 'PUT' && path === '/api/board/list') {
      const body = await readBody(request);
      if (!body || !loginPattern.test(me)) return json({ error: 'That change could not be read.' }, 400);
      const list = { ...cleanList(body.list), t: Date.now() };
      const note = cleanText(body.note, 120) || 'reordered maps';
      await writeJson(token, 'board/lists/' + me + '.json', list, 'Map board (' + me + '): ' + note);
      return json({ ok: true, t: list.t });
    }
    if (request.method === 'POST' && path === '/api/board/idea') {
      const body = await readBody(request);
      const name = cleanText(body?.name, 60);
      const special = cleanText(body?.special, 120);
      if (!name || !special) return json({ error: 'Give the idea a name and its special feature.' }, 400);
      const ref = await boardRef(token);
      const current = (await readJson(token, 'board/ideas.json', ref))?.data ?? { ideas: [] };
      const ideas = Array.isArray(current.ideas) ? current.ideas.slice(0, 300) : [];
      let id = 'idea-' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'map');
      while (ideas.some((idea) => idea.id === id)) id += '-2';
      ideas.push({ id, name, special, blurb: cleanText(body?.blurb, 400), by: me, added: new Date().toISOString().slice(0, 10) });
      await writeJson(token, 'board/ideas.json', { ideas }, 'Map board (' + me + '): added idea ' + name);
      return json({ ok: true, ideas });
    }
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    if (error.status === 401) {
      const response = json({ error: 'Your GitHub session expired. Sign in again.', signIn: true }, 401);
      response.headers.set('Set-Cookie', cookie(sessionCookie, '', 0));
      return response;
    }
    if (error.status === 403 || error.status === 404) {
      const writing = request.method !== 'GET';
      const why = writing && error.detail ? ` (GitHub ${error.status} on ${error.step}: "${error.detail}"${error.needs ? ', needs ' + error.needs : ''})` : '';
      return json({ error: writing
        ? 'GitHub would not save this. The GunFight sign-in app needs Contents set to Read and write on GunFight-Maps, and your sign-in must be renewed after that change.' + why
        : 'Your GitHub account needs access to GunFight-Maps.', permission: writing }, 403);
    }
    console.warn('Map board request failed', { status: error.status ?? 'error' });
    return json({ error: 'GitHub is temporarily unavailable. Try again shortly.' }, 502);
  }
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
