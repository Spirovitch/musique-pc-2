'use strict';

const SL = window.StatsLogic;
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i;
const SUPPORTED = typeof window.showDirectoryPicker === 'function';

/* ====================================================================
   Utilitaires
   ==================================================================== */
const $ = (selector, parent = document) => parent.querySelector(selector);

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  prev: 'M6 6h2v12H6zM9.5 12L18 6v12z',
  next: 'M16 6h2v12h-2zM6 18V6l8.5 6z',
  shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
  queue: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
  more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  pip: 'M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z',
  note: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
};

function icon(name, size = 22, extra = '') {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path fill="currentColor" d="${ICONS[name]}"/>${extra}</svg>`;
}

function fmtClock(seconds) {
  if (!isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtDuration(seconds) {
  const total = Math.round(seconds || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, '0')} s`;
  return `${s} s`;
}

const playsText = (n) => (n > 1 ? `${n} lectures` : `${n} lecture`);
const countText = (n) => (n > 1 ? `${n} morceaux` : `${n} morceau`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const byName = (a, b) => collator.compare(a.name, b.name);
const byTitle = (a, b) => collator.compare(a.title, b.title);

function shuffleArray(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

/* ====================================================================
   Base de données locale (IndexedDB)
   ==================================================================== */
const idb = {
  db: null,
  open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('musique-pc', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('kv');
        request.result.createObjectStore('covers');
      };
      request.onsuccess = () => {
        idb.db = request.result;
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
  },
  request(store, mode, makeRequest) {
    return new Promise((resolve, reject) => {
      const transaction = idb.db.transaction(store, mode);
      const req = makeRequest(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(req ? req.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  },
  get(store, key) {
    return idb.request(store, 'readonly', (s) => s.get(key));
  },
  set(store, key, value) {
    return idb.request(store, 'readwrite', (s) => s.put(value, key));
  },
  remove(store, key) {
    return idb.request(store, 'readwrite', (s) => s.delete(key));
  },
  entries(store) {
    return new Promise((resolve, reject) => {
      const result = [];
      const transaction = idb.db.transaction(store, 'readonly');
      const cursorRequest = transaction.objectStore(store).openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) {
          result.push([cursor.key, cursor.value]);
          cursor.continue();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
    });
  },
};

/* ====================================================================
   État de l'application
   ==================================================================== */
const state = {
  tracks: [],
  trackById: new Map(),
  trackByKey: new Map(),
  covers: new Map(), // clé de pochette -> adresse blob:
  playlists: [],
  musicHandle: null,
  syncHandle: null,
  perm: { music: 'none', sync: 'none' },
  nav: { view: 'home', libTab: 'titres', detail: null, query: '', stack: [] },
  recent: [], // derniers morceaux écoutés (identifiants)
  scan: null,
  stats: { days: {}, info: {} },
  phoneStats: null,
  phoneUpdated: null,
  statsUI: { source: 'pc', period: 'week', year: new Date().getFullYear() },
  syncStatus: { last: null, error: null },
  lists: new Map(),
  listCounter: 0,
  addTracks: null, // fenêtre « Ajouter des morceaux » : { playlistId, selected, query }
  backup: null, // sauvegarde trouvée dans Google Drive : { stats, playlists }
  forceStatsWrite: false,
  forcePlaylistsWrite: false,
};

const player = {
  queue: [],
  orig: [],
  current: null,
  shuffle: false,
  repeat: 'off', // 'off' | 'all' | 'one'
  token: 0,
  lastT: null,
  played: 0,
  counted: false,
};

const cache = { artists: null, albums: null };
const audio = $('#audio');
let currentUrl = null;
let statsRevision = 0;
let statsSavedRevision = 0;
let syncedRevision = -1;
let playlistsRevision = 0;
let playlistsSyncedRevision = -1;
let syncing = false;
let userSeeking = false;
let menuActions = [];

/* ====================================================================
   Bibliothèque
   ==================================================================== */
function rebuildTrackIndex() {
  state.trackById = new Map(state.tracks.map((t) => [t.id, t]));
  state.trackByKey = new Map(state.tracks.map((t) => [SL.trackKey(t), t]));
  cache.artists = null;
  cache.albums = null;
}

async function loadCovers() {
  for (const [key, blob] of await idb.entries('covers')) {
    state.covers.set(key, URL.createObjectURL(blob));
  }
}

function albumOrder(a, b) {
  const x = a.trackNo;
  const y = b.trackNo;
  if (x != null && y != null && x !== y) return x - y;
  if (x != null && y == null) return -1;
  if (x == null && y != null) return 1;
  return collator.compare(a.title, b.title);
}

function firstCover(tracks) {
  const found = tracks.find((t) => t.coverKey && state.covers.has(t.coverKey));
  return found ? found.coverKey : null;
}

function getArtists() {
  if (!cache.artists) {
    const map = new Map();
    for (const t of state.tracks) {
      if (!map.has(t.artist)) map.set(t.artist, []);
      map.get(t.artist).push(t);
    }
    cache.artists = [...map.entries()]
      .map(([name, tracks]) => ({ name, tracks: tracks.sort(albumOrder), coverKey: firstCover(tracks) }))
      .sort(byName);
  }
  return cache.artists;
}

function getAlbums() {
  if (!cache.albums) {
    const map = new Map();
    for (const t of state.tracks) {
      if (!map.has(t.album)) map.set(t.album, []);
      map.get(t.album).push(t);
    }
    cache.albums = [...map.entries()]
      .map(([name, tracks]) => {
        const artists = new Set(tracks.map((t) => t.artist));
        return {
          name,
          artist: artists.size === 1 ? [...artists][0] : 'Artistes divers',
          tracks: tracks.sort(albumOrder),
          coverKey: firstCover(tracks),
        };
      })
      .sort(byName);
  }
  return cache.albums;
}

/* ---------- Analyse du dossier de musique ---------- */
async function* walk(directory, prefix = '') {
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind === 'directory') {
      yield* walk(handle, `${prefix}${name}/`);
    } else if (AUDIO_EXT.test(name)) {
      yield { path: `${prefix}${name}`, handle };
    }
  }
}

function readTags(file) {
  return new Promise((resolve) => {
    if (!window.jsmediatags) return resolve(null);
    try {
      window.jsmediatags.read(file, {
        onSuccess: (tag) => resolve(tag.tags),
        onError: () => resolve(null),
      });
    } catch (error) {
      resolve(null);
    }
  });
}

async function makeThumb(picture) {
  const blob = new Blob([new Uint8Array(picture.data)], { type: picture.format || 'image/jpeg' });
  const bitmap = await createImageBitmap(blob);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const side = Math.min(bitmap.width, bitmap.height);
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85));
}

const pendingCovers = new Set();

async function readTrackMeta(path, file) {
  const tags = await readTags(file);
  const fileName = path.split('/').pop().replace(/\.[^.]+$/, '');
  const title = (tags && tags.title) || fileName;
  const artist = (tags && tags.artist) || 'Artiste inconnu';
  const album = (tags && tags.album) || 'Album inconnu';

  let trackNo = null;
  if (tags && tags.track) {
    const n = parseInt(String(tags.track).split('/')[0], 10);
    if (!Number.isNaN(n)) trackNo = n;
  }

  let coverKey = null;
  if (tags && tags.picture) {
    const key = `${SL.normalize(album)}|${SL.normalize(artist)}`;
    coverKey = key;
    if (!state.covers.has(key) && !pendingCovers.has(key)) {
      pendingCovers.add(key);
      try {
        const blob = await makeThumb(tags.picture);
        if (blob) {
          await idb.set('covers', key, blob);
          state.covers.set(key, URL.createObjectURL(blob));
        }
      } catch (error) {
        console.warn('Pochette illisible', path, error);
      } finally {
        pendingCovers.delete(key);
      }
    }
  }

  return { id: path, path, title, artist, album, trackNo, coverKey, size: file.size, mtime: file.lastModified };
}

function scanText() {
  const scan = state.scan;
  if (!scan) return '';
  if (scan.phase === 'files') return 'Recherche des fichiers audio…';
  return `Analyse de la musique : ${scan.done} / ${scan.total}`;
}

async function scanLibrary() {
  if (!state.musicHandle || state.perm.music !== 'granted') return;
  if (state.scan && state.scan.running) return;
  state.scan = { running: true, phase: 'files', done: 0, total: 0 };
  render({ keepScroll: true });

  try {
    const found = [];
    for await (const item of walk(state.musicHandle)) found.push(item);
    state.scan.phase = 'tags';
    state.scan.total = found.length;

    const previous = new Map(state.tracks.map((t) => [t.id, t]));
    const result = [];
    let next = 0;

    const worker = async () => {
      while (next < found.length) {
        const { path, handle } = found[next++];
        try {
          const file = await handle.getFile();
          const old = previous.get(path);
          if (old && old.size === file.size && old.mtime === file.lastModified) {
            result.push(old);
          } else {
            result.push(await readTrackMeta(path, file));
          }
        } catch (error) {
          console.warn('Fichier ignoré', path, error);
        }
        state.scan.done++;
        if (state.scan.done % 10 === 0) {
          const banner = $('#scanBanner');
          if (banner) banner.textContent = scanText();
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));

    state.tracks = result;
    rebuildTrackIndex();
    await idb.set('kv', 'library', state.tracks);
    toast(`${countText(state.tracks.length)} dans la bibliothèque.`);
  } catch (error) {
    toast(`Analyse interrompue : ${error.message}`);
  } finally {
    state.scan = null;
    render({ keepScroll: true });
  }
}

async function getFileForTrack(track) {
  let directory = state.musicHandle;
  const parts = track.path.split('/');
  for (let i = 0; i < parts.length - 1; i++) directory = await directory.getDirectoryHandle(parts[i]);
  const fileHandle = await directory.getFileHandle(parts[parts.length - 1]);
  return fileHandle.getFile();
}

/* ====================================================================
   Autorisations et dossiers
   ==================================================================== */
async function queryPerm(handle, mode) {
  if (!handle) return 'none';
  try {
    return await handle.queryPermission({ mode });
  } catch (error) {
    return 'none';
  }
}

async function refreshPermissions() {
  state.perm.music = await queryPerm(state.musicHandle, 'read');
  state.perm.sync = await queryPerm(state.syncHandle, 'readwrite');
}

function folderError(error) {
  if (error && error.name === 'AbortError') return;
  toast("Impossible d'ouvrir ce dossier. Edge refuse certains dossiers système (Documents, Téléchargements, Bureau…) : choisis un sous-dossier.");
}

async function chooseMusicFolder() {
  try {
    const handle = await window.showDirectoryPicker({ id: 'musique', mode: 'read', startIn: 'music' });
    state.musicHandle = handle;
    state.perm.music = 'granted';
    await idb.set('kv', 'musicHandle', handle);
    await scanLibrary();
  } catch (error) {
    folderError(error);
  }
}

async function chooseSyncFolder() {
  try {
    const handle = await window.showDirectoryPicker({ id: 'synchro', mode: 'readwrite' });
    state.syncHandle = handle;
    state.perm.sync = 'granted';
    await idb.set('kv', 'syncHandle', handle);
    statsRevision++;
    await syncNow();
    render({ keepScroll: true });
  } catch (error) {
    folderError(error);
  }
}

async function reconnect(kind) {
  const handle = kind === 'music' ? state.musicHandle : state.syncHandle;
  const mode = kind === 'music' ? 'read' : 'readwrite';
  if (!handle) return;
  try {
    state.perm[kind] = await handle.requestPermission({ mode });
  } catch (error) {
    toast(`Autorisation refusée : ${error.message}`);
  }
  if (state.perm[kind] === 'granted' && kind === 'sync') syncNow();
  render({ keepScroll: true });
}

/* ====================================================================
   Playlists
   ==================================================================== */
async function savePlaylists() {
  playlistsRevision++;
  try {
    await idb.set('kv', 'playlists', state.playlists);
  } catch (error) {
    console.warn('Sauvegarde des playlists impossible', error);
    toast("Impossible d'enregistrer tes playlists.");
  }
}

function newPlaylist(trackIds = []) {
  const name = window.prompt('Nom de la playlist :', 'Ma playlist');
  if (name === null) return null;
  const playlist = { id: uid(), name: name.trim() || 'Ma playlist', trackIds: [...trackIds] };
  state.playlists.push(playlist);
  savePlaylists();
  if (trackIds.length) toast(`Ajouté à « ${playlist.name} ».`);
  render({ keepScroll: true });
  return playlist;
}

function addToPlaylist(playlistId, ids) {
  const playlist = state.playlists.find((p) => p.id === playlistId);
  if (!playlist) return;
  const before = playlist.trackIds.length;
  for (const id of ids) if (!playlist.trackIds.includes(id)) playlist.trackIds.push(id);
  const added = playlist.trackIds.length - before;
  savePlaylists();
  toast(added > 1 ? `${added} morceaux ajoutés à « ${playlist.name} ».` : `Ajouté à « ${playlist.name} ».`);
  render({ keepScroll: true });
}

function playlistTracks(playlist) {
  return playlist.trackIds.map((id) => state.trackById.get(id)).filter(Boolean);
}

function movePlaylistTrack(playlistId, id, delta) {
  const playlist = state.playlists.find((p) => p.id === playlistId);
  if (!playlist) return;
  const i = playlist.trackIds.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= playlist.trackIds.length) return;
  [playlist.trackIds[i], playlist.trackIds[j]] = [playlist.trackIds[j], playlist.trackIds[i]];
  savePlaylists();
  render({ keepScroll: true });
}

function removeFromPlaylist(playlistId, id) {
  const playlist = state.playlists.find((p) => p.id === playlistId);
  if (!playlist) return;
  playlist.trackIds = playlist.trackIds.filter((x) => x !== id);
  savePlaylists();
  render({ keepScroll: true });
}

/* ====================================================================
   Lecture
   ==================================================================== */
function startPlayback(track, list) {
  const source = list && list.length ? list : state.tracks;
  player.orig = source.slice();
  if (player.shuffle) {
    const rest = source.filter((t) => t.id !== track.id);
    shuffleArray(rest);
    player.queue = [track, ...rest];
  } else {
    player.queue = source.slice();
  }
  if (!player.queue.some((t) => t.id === track.id)) player.queue.unshift(track);
  return loadAndPlay(track);
}

async function loadAndPlay(track) {
  if (state.perm.music !== 'granted') {
    toast("Autorise d'abord l'accès à ton dossier de musique.");
    render({ keepScroll: true });
    return;
  }
  const token = ++player.token;
  try {
    const file = await getFileForTrack(track);
    if (token !== player.token) return;
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = URL.createObjectURL(file);
    audio.src = currentUrl;
    player.current = track;
    player.lastT = null;
    player.played = 0;
    player.counted = false;
    markRecent(track);
    updatePlayerBar();
    markCurrent();
    updateMediaSession(track);
    await audio.play();
  } catch (error) {
    if (token !== player.token) return;
    toast(`Impossible de lire « ${track.title} » : ${error.message}`);
  }
}

function markRecent(track) {
  state.recent = [track.id, ...state.recent.filter((id) => id !== track.id)].slice(0, 30);
  idb.set('kv', 'recent', state.recent).catch(() => {});
}

function queueIndex() {
  if (!player.current) return -1;
  return player.queue.findIndex((t) => t.id === player.current.id);
}

function nextTrack() {
  if (!player.current) return;
  const i = queueIndex();
  if (i >= 0 && i + 1 < player.queue.length) return loadAndPlay(player.queue[i + 1]);
  if (player.repeat === 'all' && player.queue.length) return loadAndPlay(player.queue[0]);
  audio.pause();
  audio.currentTime = 0;
}

function previousTrack() {
  if (!player.current) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  const i = queueIndex();
  if (i > 0) loadAndPlay(player.queue[i - 1]);
  else audio.currentTime = 0;
}

function togglePlay() {
  if (!player.current) {
    if (state.tracks.length) startPlayback(state.tracks[0], state.tracks);
    return;
  }
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

function toggleShuffle() {
  player.shuffle = !player.shuffle;
  if (player.current && player.orig.length) {
    if (player.shuffle) {
      const rest = player.orig.filter((t) => t.id !== player.current.id);
      shuffleArray(rest);
      player.queue = [player.current, ...rest];
    } else {
      player.queue = player.orig.slice();
    }
  }
  updatePlayerBar();
}

function cycleRepeat() {
  player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off';
  updatePlayerBar();
}

function insertAfterCurrent(list, track) {
  const i = player.current ? list.findIndex((t) => t.id === player.current.id) : -1;
  if (i >= 0) list.splice(i + 1, 0, track);
  else list.push(track);
}

function removeFromQueues(id) {
  const keep = (t) => t.id !== id || (player.current && player.current.id === id);
  player.queue = player.queue.filter(keep);
  player.orig = player.orig.filter(keep);
}

function playNext(track) {
  if (!player.current) return startPlayback(track, [track]);
  if (track.id === player.current.id) return;
  removeFromQueues(track.id);
  insertAfterCurrent(player.queue, track);
  insertAfterCurrent(player.orig, track);
  toast('Sera lu ensuite.');
  if (!$('#modal').hidden) renderQueueModal();
}

function addToQueue(track) {
  if (!player.current) return startPlayback(track, [track]);
  if (track.id === player.current.id) return;
  removeFromQueues(track.id);
  player.queue.push(track);
  player.orig.push(track);
  toast("Ajouté à la file d'attente.");
  if (!$('#modal').hidden) renderQueueModal();
}

audio.addEventListener('play', () => {
  player.lastT = null;
  updatePlayerBar();
});
audio.addEventListener('pause', () => {
  player.lastT = null;
  updatePlayerBar();
  flushStats();
});
audio.addEventListener('seeking', () => {
  player.lastT = null;
});
audio.addEventListener('loadedmetadata', updateProgressUI);
audio.addEventListener('ended', () => {
  if (player.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } else {
    nextTrack();
  }
});
audio.addEventListener('error', () => {
  if (player.current && audio.src) toast(`Erreur de lecture : « ${player.current.title} ».`);
});
audio.addEventListener('timeupdate', () => {
  const t = audio.currentTime;
  if (!audio.paused && player.current) {
    if (player.lastT != null) {
      const delta = t - player.lastT;
      if (delta > 0 && delta < 5) {
        recordListening(player.current, delta);
        player.played += delta;
        const threshold = Math.min(30, (isFinite(audio.duration) ? audio.duration : 60) / 2);
        if (!player.counted && player.played >= threshold) {
          player.counted = true;
          recordPlay(player.current);
        }
      }
    }
    player.lastT = t;
  }
  updateProgressUI();
});

/* ---------- Touches multimédia (clavier, casque) ---------- */
function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const session = navigator.mediaSession;
  const set = (action, handler) => {
    try {
      session.setActionHandler(action, handler);
    } catch (error) {
      /* action non prise en charge */
    }
  };
  set('play', () => audio.play().catch(() => {}));
  set('pause', () => audio.pause());
  set('previoustrack', () => previousTrack());
  set('nexttrack', () => nextTrack());
  set('seekto', (event) => {
    if (event.seekTime != null) audio.currentTime = event.seekTime;
  });
}

function updateMediaSession(track) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  const cover = track.coverKey ? state.covers.get(track.coverKey) : null;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: cover ? [{ src: cover, sizes: '256x256', type: 'image/jpeg' }] : [],
  });
}

/* ====================================================================
   Statistiques : enregistrement et synchronisation
   ==================================================================== */
function recordListening(track, seconds) {
  const key = SL.dayKey(new Date());
  if (!state.stats.days[key]) state.stats.days[key] = { seconds: {}, plays: {} };
  const day = state.stats.days[key];
  day.seconds[track.id] = (day.seconds[track.id] || 0) + seconds;
  state.stats.info[track.id] = { title: track.title, artist: track.artist, album: track.album };
  statsRevision++;
}

function recordPlay(track) {
  const key = SL.dayKey(new Date());
  if (!state.stats.days[key]) state.stats.days[key] = { seconds: {}, plays: {} };
  const day = state.stats.days[key];
  day.plays[track.id] = (day.plays[track.id] || 0) + 1;
  state.stats.info[track.id] = { title: track.title, artist: track.artist, album: track.album };
  statsRevision++;
}

async function flushStats() {
  if (statsSavedRevision === statsRevision) return;
  const revision = statsRevision;
  try {
    await idb.set('kv', 'stats', state.stats);
    statsSavedRevision = revision;
  } catch (error) {
    console.warn('Sauvegarde des stats impossible', error);
  }
}

const hasDays = (stats) => !!(stats && stats.days && Object.keys(stats.days).length > 0);

async function readSyncJson(name) {
  try {
    const handle = await state.syncHandle.getFileHandle(name);
    const text = await (await handle.getFile()).text();
    return JSON.parse(text);
  } catch (error) {
    // Fichier pas encore créé, ou en cours de synchronisation par Google Drive
    if (error.name === 'NotFoundError' || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function writeSyncJson(name, payload) {
  const handle = await state.syncHandle.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(payload));
  await writable.close();
}

/** Ajoute les stats de `source` à celles de `target` (même identifiants de morceaux). */
function addStats(target, source) {
  for (const [dayName, day] of Object.entries(source.days || {})) {
    if (!target.days[dayName]) target.days[dayName] = { seconds: {}, plays: {} };
    const targetDay = target.days[dayName];
    for (const [id, value] of Object.entries(day.seconds || {})) targetDay.seconds[id] = (targetDay.seconds[id] || 0) + value;
    for (const [id, value] of Object.entries(day.plays || {})) targetDay.plays[id] = (targetDay.plays[id] || 0) + value;
  }
  target.info = { ...(source.info || {}), ...target.info };
}

async function syncNow() {
  if (!state.syncHandle || state.perm.sync !== 'granted' || syncing) return;
  syncing = true;
  try {
    // 1) Stats du PC. On n'écrase jamais une sauvegarde par des stats vides : si ce PC n'a encore rien
    //    enregistré (nouvelle installation) mais qu'une sauvegarde existe, on propose de la restaurer.
    if (statsRevision !== syncedRevision && !(state.backup && state.backup.stats)) {
      const revision = statsRevision;
      const existing = await readSyncJson('stats-pc.json');
      if (!state.forceStatsWrite && !hasDays(state.stats) && hasDays(existing)) {
        state.backup = { ...(state.backup || {}), stats: { days: existing.days, info: existing.info || {} } };
      } else {
        await writeSyncJson('stats-pc.json', {
          app: 'Musique',
          device: 'pc',
          updatedAt: new Date().toISOString(),
          days: state.stats.days,
          info: state.stats.info,
        });
        state.forceStatsWrite = false;
        syncedRevision = revision;
      }
    }

    // 2) Playlists du PC (copie de sécurité), avec la même précaution
    if (playlistsRevision !== playlistsSyncedRevision && !(state.backup && state.backup.playlists)) {
      const revision = playlistsRevision;
      const existing = await readSyncJson('playlists-pc.json');
      const existingList = existing && Array.isArray(existing.playlists) ? existing.playlists : [];
      if (!state.forcePlaylistsWrite && !state.playlists.length && existingList.length) {
        state.backup = { ...(state.backup || {}), playlists: existingList };
      } else {
        await writeSyncJson('playlists-pc.json', {
          app: 'Musique',
          device: 'pc',
          updatedAt: new Date().toISOString(),
          playlists: state.playlists,
        });
        state.forcePlaylistsWrite = false;
        playlistsSyncedRevision = revision;
      }
    }

    // 3) Stats du téléphone (lecture seule)
    const data = await readSyncJson('stats-iphone.json');
    if (data && typeof data.days === 'object') {
      state.phoneStats = { days: data.days, info: data.info || {} };
      state.phoneUpdated = data.updatedAt || null;
      await idb.set('kv', 'phoneStats', { stats: state.phoneStats, updatedAt: state.phoneUpdated });
    }
    state.syncStatus = { last: new Date(), error: null };
  } catch (error) {
    state.syncStatus = { last: state.syncStatus.last, error: error.message || String(error) };
  } finally {
    syncing = false;
  }
  if (!state.nav.detail && (state.nav.view === 'stats' || state.nav.view === 'settings' || state.backup)) {
    render({ keepScroll: true });
  }
}

async function restoreBackup() {
  const backup = state.backup;
  if (!backup) return;
  if (backup.stats) {
    addStats(state.stats, backup.stats);
    statsRevision++;
    await flushStats();
  }
  if (backup.playlists) {
    const have = new Set(state.playlists.map((p) => p.id));
    for (const playlist of backup.playlists) if (!have.has(playlist.id)) state.playlists.push(playlist);
    await savePlaylists();
  }
  state.backup = null;
  toast('Sauvegarde restaurée.');
  await syncNow();
  render({ keepScroll: true });
}

function ignoreBackup() {
  state.forceStatsWrite = true;
  state.forcePlaylistsWrite = true;
  state.backup = null;
  syncNow();
  render({ keepScroll: true });
}

/* ====================================================================
   Rendu : éléments communs
   ==================================================================== */
function coverHtml(coverKey, size = 'md', extraClass = '') {
  const url = coverKey ? state.covers.get(coverKey) : null;
  const style = url ? ` style="background-image:url('${url}')"` : '';
  const inner = url ? '' : icon('note', 20);
  return `<div class="cover ${size} ${extraClass}"${style}>${inner}</div>`;
}

function registerList(tracks) {
  const token = `L${++state.listCounter}`;
  state.lists.set(token, tracks.map((t) => t.id));
  if (state.lists.size > 20) state.lists.delete(state.lists.keys().next().value);
  return token;
}

function trackRow(track, opts) {
  const playing = player.current && player.current.id === track.id;
  const pl = opts.playlistId ? ` data-pl="${esc(opts.playlistId)}"` : '';
  return `<div class="row track${playing ? ' playing' : ''}" data-action="play-track" data-id="${esc(track.id)}">
    ${coverHtml(track.coverKey, 'md')}
    <div style="min-width:0"><div class="t">${esc(track.title)}</div><div class="a">${esc(track.artist)}</div></div>
    <div class="al">${esc(track.album)}</div>
    <button class="more" data-action="track-menu" data-id="${esc(track.id)}"${pl} title="Plus d'options">${icon('more', 20)}</button>
  </div>`;
}

function trackList(tracks, opts = {}) {
  if (!tracks.length) return '<p class="hint">Aucun morceau.</p>';
  const token = registerList(tracks);
  return `<div class="tracklist" data-list="${token}">${tracks.map((t) => trackRow(t, opts)).join('')}</div>`;
}

function markCurrent() {
  document.querySelectorAll('.row.track').forEach((row) => {
    row.classList.toggle('playing', !!player.current && row.dataset.id === player.current.id);
  });
}

function segmented(action, tabs, active) {
  return `<div class="segmented">${tabs
    .map(([id, label]) => `<button class="${id === active ? 'active' : ''}" data-action="${action}" data-value="${esc(id)}">${esc(label)}</button>`)
    .join('')}</div>`;
}

function banners() {
  let html = '';
  if (!SUPPORTED) {
    html += `<div class="banner warn">Ce navigateur ne permet pas d'accéder à tes dossiers. Ouvre cette page avec <b>Microsoft Edge</b> ou Chrome.</div>`;
  }
  if (state.musicHandle && state.perm.music !== 'granted') {
    html += `<div class="banner">Pour lire ta musique, autorise de nouveau l'accès à ton dossier de musique. <button class="btn" data-action="reconnect-music">Autoriser</button></div>`;
  }
  if (state.syncHandle && state.perm.sync !== 'granted') {
    html += `<div class="banner">Pour synchroniser tes statistiques, autorise de nouveau l'accès au dossier de synchronisation. <button class="btn" data-action="reconnect-sync">Autoriser</button></div>`;
  }
  if (state.backup && (state.backup.stats || state.backup.playlists)) {
    html += `<div class="banner">Une sauvegarde de tes statistiques et de tes playlists a été trouvée dans Google Drive.
      <button class="btn primary" data-action="restore-backup">Restaurer</button>
      <button class="btn" data-action="ignore-backup">Ignorer</button></div>`;
  }
  if (state.scan && state.scan.running) html += `<div class="banner" id="scanBanner">${esc(scanText())}</div>`;
  return html;
}

/* ====================================================================
   Rendu : écrans
   ==================================================================== */
function render({ keepScroll = false } = {}) {
  document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('active', b.dataset.nav === state.nav.view));
  const main = $('#main');
  const top = main.scrollTop;

  let html;
  if (state.nav.detail) html = renderDetail();
  else if (state.nav.view === 'home') html = renderHome();
  else if (state.nav.view === 'library') html = renderLibrary();
  else if (state.nav.view === 'search') html = renderSearch();
  else if (state.nav.view === 'playlists') html = renderPlaylists();
  else if (state.nav.view === 'stats') html = renderStats();
  else html = renderSettings();

  main.innerHTML = banners() + html;
  main.scrollTop = keepScroll ? top : 0;

  if (state.nav.view === 'search' && !state.nav.detail && !keepScroll) {
    const input = $('#searchInput');
    if (input) input.focus();
  }
}

function greeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Bonjour';
  if (hour >= 12 && hour < 18) return 'Bon après-midi';
  return 'Bonsoir';
}

function hCard(attrs, coverKey, title, subtitle, extraClass = '') {
  return `<div class="hcard ${extraClass}" ${attrs}>
    ${coverHtml(coverKey, '', extraClass)}<div class="name">${esc(title)}</div>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}</div>`;
}

function renderHome() {
  if (state.tracks.length === 0) {
    return `<h1>${greeting()}</h1>
      <div class="empty">
        <p>Bienvenue ! Choisis le dossier qui contient ta musique pour remplir ton accueil.</p>
        <button class="btn primary" data-action="choose-music">Choisir mon dossier de musique</button>
      </div>`;
  }

  let html = `<h1>${greeting()}</h1>`;

  // Raccourcis vers les playlists
  const playlists = state.playlists.slice(0, 6);
  if (playlists.length) {
    html += `<div class="shortcuts">${playlists
      .map((p) => {
        const tracks = playlistTracks(p);
        return `<div class="shortcut" data-action="open-detail" data-type="playlist" data-key="${esc(p.id)}">
          ${coverHtml(firstCover(tracks), '')}<div class="name">${esc(p.name)}</div></div>`;
      })
      .join('')}</div>`;
  }

  // Écoutés récemment
  const recent = state.recent.map((id) => state.trackById.get(id)).filter(Boolean);
  if (recent.length) {
    const token = registerList(recent);
    html += `<h2>Écoutés récemment</h2><div class="hrow" data-list="${token}">${recent
      .slice(0, 15)
      .map((t) => hCard(`data-action="play-track" data-id="${esc(t.id)}"`, t.coverKey, t.title, t.artist))
      .join('')}</div>`;
  }

  // Artistes préférés (d'après les statistiques), sinon les premiers artistes de la bibliothèque
  const allArtists = getArtists();
  const byName = new Map(allArtists.map((a) => [SL.normalize(a.name), a]));
  const favorites = SL.summarize(state.stats, 'all').artists.map((e) => byName.get(SL.normalize(e.id))).filter(Boolean);
  const artists = (favorites.length ? favorites : allArtists).slice(0, 12);
  if (artists.length) {
    html += `<h2>${favorites.length ? 'Tes artistes préférés' : 'Artistes'}</h2><div class="hrow">${artists
      .map((a) => hCard(`data-action="open-detail" data-type="artist" data-key="${esc(a.name)}"`, a.coverKey, a.name, countText(a.tracks.length), 'round'))
      .join('')}</div>`;
  }

  // Albums
  const albums = getAlbums().slice(0, 12);
  if (albums.length) {
    html += `<h2>Tes albums</h2><div class="hrow">${albums
      .map((a) => hCard(`data-action="open-detail" data-type="album" data-key="${esc(a.name)}"`, a.coverKey, a.name, a.artist))
      .join('')}</div>`;
  }
  return html;
}

function renderLibrary() {
  if (state.tracks.length === 0) {
    return `<h1>Bibliothèque</h1>
      <div class="empty">
        <p>Ta bibliothèque est vide.</p>
        <p>Choisis le dossier qui contient ta musique : l'app le lit sans rien copier.</p>
        <button class="btn primary" data-action="choose-music">Choisir mon dossier de musique</button>
        <p class="hint">Si Edge refuse un dossier (Documents, Téléchargements, Bureau…), choisis un sous-dossier.</p>
      </div>`;
  }
  const tab = state.nav.libTab;
  let html = `<h1>Bibliothèque</h1>${segmented('lib-tab', [['titres', 'Titres'], ['artistes', 'Artistes'], ['albums', 'Albums']], tab)}`;
  if (tab === 'titres') {
    html += trackList([...state.tracks].sort(byTitle));
  } else if (tab === 'artistes') {
    html += `<div class="grid">${getArtists()
      .map(
        (a) => `<div class="card round" data-action="open-detail" data-type="artist" data-key="${esc(a.name)}">
          ${coverHtml(a.coverKey, '', 'round')}<div class="name">${esc(a.name)}</div><div class="sub">${countText(a.tracks.length)}</div></div>`
      )
      .join('')}</div>`;
  } else {
    html += `<div class="grid">${getAlbums()
      .map(
        (a) => `<div class="card" data-action="open-detail" data-type="album" data-key="${esc(a.name)}">
          ${coverHtml(a.coverKey, '')}<div class="name">${esc(a.name)}</div><div class="sub">${esc(a.artist)}</div></div>`
      )
      .join('')}</div>`;
  }
  return html;
}

function renderDetail() {
  const { type, key } = state.nav.detail;
  const back = `<button class="back" data-action="back">${icon('back', 18)} Retour</button>`;
  let title = '';
  let subtitle = '';
  let tracks = [];
  let coverKey = null;
  let actions = '';
  let opts = {};

  if (type === 'artist') {
    const artist = getArtists().find((a) => a.name === key);
    if (!artist) return `${back}<p class="hint">Artiste introuvable.</p>`;
    title = artist.name;
    subtitle = countText(artist.tracks.length);
    tracks = artist.tracks;
    coverKey = artist.coverKey;
  } else if (type === 'album') {
    const album = getAlbums().find((a) => a.name === key);
    if (!album) return `${back}<p class="hint">Album introuvable.</p>`;
    title = album.name;
    subtitle = `${album.artist} · ${countText(album.tracks.length)}`;
    tracks = album.tracks;
    coverKey = album.coverKey;
  } else {
    const playlist = state.playlists.find((p) => p.id === key);
    if (!playlist) return `${back}<p class="hint">Playlist introuvable.</p>`;
    tracks = playlistTracks(playlist);
    title = playlist.name;
    subtitle = countText(tracks.length);
    coverKey = firstCover(tracks);
    opts = { playlistId: playlist.id };
    actions = `<button class="btn primary" data-action="open-add-tracks" data-id="${esc(playlist.id)}">+ Ajouter des morceaux</button>
      <button class="btn" data-action="rename-playlist" data-id="${esc(playlist.id)}">Renommer</button>
      <button class="btn danger" data-action="delete-playlist" data-id="${esc(playlist.id)}">Supprimer</button>`;
  }

  const listToken = registerList(tracks);
  const hint = type === 'playlist' && !tracks.length
    ? '<p class="hint">Playlist vide : clique sur « + Ajouter des morceaux ».</p>'
    : '';
  const rows = tracks.length
    ? `<div class="tracklist" data-list="${listToken}">${tracks.map((t) => trackRow(t, opts)).join('')}</div>`
    : '';
  return `${back}
    <div class="detail-head">
      ${coverHtml(coverKey, 'lg', type === 'artist' ? 'round' : '')}
      <div>
        <h1>${esc(title)}</h1>
        <div class="hint">${esc(subtitle)}</div>
        <div class="detail-actions">
          ${tracks.length ? `<button class="btn primary" data-action="play-all" data-list="${listToken}">Lecture</button>` : ''}
          ${actions}
        </div>
      </div>
    </div>${hint}${rows}`;
}

function searchResultsHtml() {
  const q = SL.normalize(state.nav.query);
  if (!q) return '<p class="hint">Tape quelques lettres pour chercher dans ta bibliothèque.</p>';
  const artists = getArtists().filter((a) => SL.normalize(a.name).includes(q));
  const albums = getAlbums().filter((a) => SL.normalize(a.name).includes(q));
  const tracks = state.tracks.filter((t) => SL.normalize(`${t.title} ${t.artist} ${t.album}`).includes(q)).sort(byTitle);
  if (!artists.length && !albums.length && !tracks.length) return `<p class="hint">Aucun résultat pour « ${esc(state.nav.query)} ».</p>`;

  let html = '';
  if (artists.length) {
    html += `<h2>Artistes</h2><div class="grid">${artists
      .slice(0, 12)
      .map(
        (a) => `<div class="card round" data-action="open-detail" data-type="artist" data-key="${esc(a.name)}">
          ${coverHtml(a.coverKey, '', 'round')}<div class="name">${esc(a.name)}</div><div class="sub">${countText(a.tracks.length)}</div></div>`
      )
      .join('')}</div>`;
  }
  if (albums.length) {
    html += `<h2>Albums</h2><div class="grid">${albums
      .slice(0, 12)
      .map(
        (a) => `<div class="card" data-action="open-detail" data-type="album" data-key="${esc(a.name)}">
          ${coverHtml(a.coverKey, '')}<div class="name">${esc(a.name)}</div><div class="sub">${esc(a.artist)}</div></div>`
      )
      .join('')}</div>`;
  }
  if (tracks.length) html += `<h2>Titres</h2>${trackList(tracks)}`;
  return html;
}

function renderSearch() {
  return `<h1>Recherche</h1>
    <input id="searchInput" class="search" type="search" placeholder="Titres, artistes, albums" value="${esc(state.nav.query)}" autocomplete="off">
    <div id="searchResults">${searchResultsHtml()}</div>`;
}

function renderPlaylists() {
  let html = `<h1>Playlists</h1><div class="detail-actions" style="margin:0 0 14px"><button class="btn primary" data-action="new-playlist">Nouvelle playlist</button></div>`;
  if (!state.playlists.length) return html + '<p class="hint">Aucune playlist pour le moment.</p>';
  html += state.playlists
    .map((p) => {
      const tracks = playlistTracks(p);
      return `<div class="pl-row" data-action="open-detail" data-type="playlist" data-key="${esc(p.id)}">
        ${coverHtml(firstCover(tracks), 'md')}
        <div><div>${esc(p.name)}</div><div class="hint">${countText(tracks.length)}</div></div></div>`;
    })
    .join('');
  return html;
}

/* ---------- Statistiques ---------- */
function statsSources() {
  return { pc: state.stats, phone: state.phoneStats, total: SL.mergeStats([state.stats, state.phoneStats]) };
}

function statCover(kind, entry) {
  let track = null;
  if (kind === 'track') track = state.trackById.get(entry.id) || state.trackByKey.get(entry.id);
  else if (kind === 'artist') track = state.tracks.find((t) => t.artist === entry.title && t.coverKey);
  else track = state.tracks.find((t) => t.album === entry.title && t.coverKey);
  return track ? track.coverKey : null;
}

function topSection(title, entries, kind) {
  if (!entries.length) return '';
  const rows = entries
    .slice(0, 10)
    .map(
      (entry, i) => `<div class="stat-row">
        <div class="rank">${i + 1}</div>
        ${coverHtml(statCover(kind, entry), 'md', kind === 'artist' ? 'round' : '')}
        <div style="min-width:0"><div class="t">${esc(entry.title)}</div>${entry.subtitle ? `<div class="a">${esc(entry.subtitle)}</div>` : ''}</div>
        <div class="vals"><b>${fmtDuration(entry.seconds)}</b><span>${playsText(entry.plays)}</span></div>
      </div>`
    )
    .join('');
  return `<h2>${esc(title)}</h2>${rows}`;
}

function barChart(points, labelOf, tipOf) {
  const max = Math.max(1, ...points.map((p) => p.seconds));
  return `<div class="chart">${points
    .map(
      (p, i) => `<div class="bar-col" title="${esc(tipOf(p))}">
        <div class="bar-wrap"><div class="bar" style="height:${Math.max((p.seconds / max) * 100, 1)}%"></div></div>
        <div class="bar-label">${esc(labelOf(p, i, points.length))}</div></div>`
    )
    .join('')}</div>`;
}

function renderStats() {
  const ui = state.statsUI;
  const sources = statsSources();
  const data = sources[ui.source] || { days: {}, info: {} };
  const sourceTabs = [['pc', 'Ce PC'], ['phone', 'Téléphone'], ['total', 'Total']];
  const periodTabs = [['week', '7 jours'], ['month', '30 jours'], ['year', 'Par an'], ['all', 'Tout']];
  let html = `<h1>Statistiques</h1>${segmented('stats-source', sourceTabs, ui.source)}${segmented('stats-period', periodTabs, ui.period)}`;

  if (ui.source === 'phone' && !state.phoneStats) {
    return `${html}<div class="empty"><p>Les statistiques du téléphone n'ont pas encore été reçues.</p>
      <p class="hint">Choisis le dossier de synchronisation dans Réglages, puis ouvre l'app sur l'iPhone.</p></div>`;
  }

  const years = SL.availableYears(data);
  if (!years.includes(ui.year)) ui.year = years[0];
  if (ui.period === 'year') {
    html += `<div class="row-controls"><label>Année<select data-change="stats-year">${years
      .map((y) => `<option value="${y}"${y === ui.year ? ' selected' : ''}>${y}</option>`)
      .join('')}</select></label></div>`;
  }

  const summary = SL.summarize(data, ui.period, ui.year);
  if (summary.totalSeconds < 1 && summary.totalPlays === 0) {
    html += `<div class="empty"><p>Pas encore de statistiques sur cette période.</p><p class="hint">Écoute de la musique : ton temps d'écoute apparaîtra ici.</p></div>`;
  } else {
    let average = '';
    if (ui.period === 'week') average = `Moyenne : ${fmtDuration(summary.totalSeconds / 7)} par jour`;
    else if (ui.period === 'month') average = `Moyenne : ${fmtDuration(summary.totalSeconds / 30)} par jour`;
    else if (ui.period === 'year') {
      const now = new Date();
      const months = ui.year === now.getFullYear() ? now.getMonth() + 1 : 12;
      average = `Moyenne : ${fmtDuration(summary.totalSeconds / months)} par mois`;
    }
    html += `<div class="panel">
      <div class="hint">Temps d'écoute</div>
      <div class="big-number">${fmtDuration(summary.totalSeconds)}</div>
      <div class="stat-line"><span>${playsText(summary.totalPlays)}</span><span>${countText(summary.distinct)}</span></div>
      ${average ? `<div class="hint">${average}</div>` : ''}</div>`;

    if (ui.period === 'week' || ui.period === 'month') {
      const count = ui.period === 'week' ? 7 : 30;
      const points = SL.dailyPoints(data, count);
      html += `<h2>Minutes par jour</h2>${barChart(
        points,
        (p, i) =>
          count === 7
            ? p.date.toLocaleDateString('fr-FR', { weekday: 'short' })
            : i % 5 === 0 || i === count - 1 ? String(p.date.getDate()) : '',
        (p) => `${p.date.toLocaleDateString('fr-FR')} : ${fmtDuration(p.seconds)}`
      )}`;
    } else if (ui.period === 'year') {
      const points = SL.monthlyPoints(data, ui.year);
      html += `<h2>Minutes par mois</h2>${barChart(
        points,
        (p) => p.date.toLocaleDateString('fr-FR', { month: 'short' }),
        (p) => `${p.date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} : ${fmtDuration(p.seconds)}`
      )}`;
      html += `<h2>Toutes les années</h2>${SL.yearTotals(data)
        .map(
          (t) => `<button class="year-row" data-action="stats-pick-year" data-value="${t.year}">
            <b>${t.year}${t.year === ui.year ? ' <span class="ok">✓</span>' : ''}</b>
            <span><b>${fmtDuration(t.seconds)}</b> <span class="hint">· ${playsText(t.plays)}</span></span></button>`
        )
        .join('')}`;
    }

    html += topSection('Titres les plus écoutés', summary.tracks, 'track');
    html += topSection('Artistes les plus écoutés', summary.artists, 'artist');
    html += topSection('Albums les plus écoutés', summary.albums, 'album');
  }

  if (ui.source === 'pc') {
    html += `<div class="detail-actions" style="margin-top:28px"><button class="btn danger" data-action="stats-reset">Réinitialiser les statistiques de ce PC</button></div>`;
  }
  return html;
}

/* ---------- Réglages ---------- */
function permText(permission) {
  if (permission === 'granted') return '<span class="ok">accès autorisé</span>';
  if (permission === 'none') return 'aucun dossier choisi';
  return '<span class="bad">autorisation à renouveler</span>';
}

function renderSettings() {
  const sync = state.syncStatus;
  const syncLine = !state.syncHandle
    ? 'Aucun dossier de synchronisation choisi.'
    : sync.error
      ? `<span class="bad">Erreur : ${esc(sync.error)}</span>`
      : sync.last
        ? `Dernière synchronisation : ${sync.last.toLocaleTimeString('fr-FR')}`
        : 'En attente de la première synchronisation.';
  const phoneLine = state.phoneStats
    ? `Stats du téléphone reçues${state.phoneUpdated ? ` (mises à jour le ${new Date(state.phoneUpdated).toLocaleString('fr-FR')})` : ''}.`
    : "Stats du téléphone : pas encore reçues.";

  const installTip = location.protocol === 'file:'
    ? `<div class="panel"><h2>Ne plus avoir à autoriser l'accès à chaque démarrage</h2>
        <p class="hint">Edge n'enregistre l'autorisation durablement que pour une application installée depuis un site web : publie l'app sur GitHub Pages, puis installe-la (Edge : menu ⋯ &gt; Applications &gt; Installer ce site en tant qu'application). Les étapes sont dans le fichier LISEZ-MOI.txt.</p></div>`
    : '';

  return `<h1>Réglages</h1>${installTip}
    <div class="panel">
      <h2>Dossier de musique</h2>
      <div>${state.musicHandle ? `<b>${esc(state.musicHandle.name)}</b> · ${countText(state.tracks.length)} · ` : ''}${permText(state.perm.music)}</div>
      <p class="hint">L'app lit tes fichiers sans les copier ni les modifier.</p>
      <div class="btns">
        <button class="btn primary" data-action="choose-music">${state.musicHandle ? 'Changer de dossier' : 'Choisir mon dossier de musique'}</button>
        ${state.musicHandle && state.perm.music !== 'granted' ? '<button class="btn" data-action="reconnect-music">Autoriser l\'accès</button>' : ''}
        ${state.musicHandle && state.perm.music === 'granted' ? '<button class="btn" data-action="rescan">Réanalyser la musique</button>' : ''}
      </div>
    </div>
    <div class="panel">
      <h2>Synchronisation des statistiques</h2>
      <div>${state.syncHandle ? `<b>${esc(state.syncHandle.name)}</b> · ` : ''}${permText(state.perm.sync)}</div>
      <p class="hint">Choisis un dossier de Google Drive (par exemple « Musique-sync ») : l'app y écrit stats-pc.json et lit stats-iphone.json. Utilise un sous-dossier de « Mon Drive », pas la racine.</p>
      <div>${syncLine}</div>
      <div class="hint">${phoneLine}</div>
      <div class="btns">
        <button class="btn primary" data-action="choose-sync">${state.syncHandle ? 'Changer de dossier' : 'Choisir le dossier de synchronisation'}</button>
        ${state.syncHandle && state.perm.sync !== 'granted' ? '<button class="btn" data-action="reconnect-sync">Autoriser l\'accès</button>' : ''}
        ${state.syncHandle && state.perm.sync === 'granted' ? '<button class="btn" data-action="sync-now">Synchroniser maintenant</button>' : ''}
      </div>
    </div>`;
}

/* ---------- Barre de lecture ---------- */
function updatePlayerBar() {
  const track = player.current;
  $('#npInfo').innerHTML = track
    ? `${coverHtml(track.coverKey, 'sm')}<div class="meta"><div class="title">${esc(track.title)}</div><div class="artist">${esc(track.artist)}</div></div>`
    : '<div class="meta"><div class="artist">Aucun morceau en cours</div></div>';
  $('#btnPlay').innerHTML = icon(audio.paused ? 'play' : 'pause', 26);
  $('#btnShuffle').classList.toggle('on', player.shuffle);
  $('#btnRepeat').classList.toggle('on', player.repeat !== 'off');
  $('#btnRepeat').innerHTML = icon('repeat', 22, player.repeat === 'one' ? '<text x="12" y="15.5" font-size="8" font-weight="700" text-anchor="middle" fill="currentColor">1</text>' : '');
  updateProgressUI();
  updateMiniPlayer();
}

function updateProgressUI() {
  const duration = audio.duration;
  const time = audio.currentTime;
  if (!userSeeking) $('#seek').value = isFinite(duration) && duration > 0 ? Math.round((time / duration) * 1000) : 0;
  $('#timeNow').textContent = fmtClock(time);
  $('#timeTotal').textContent = fmtClock(duration);
}

function initPlayerBar() {
  $('#btnShuffle').innerHTML = icon('shuffle');
  $('#btnPrev').innerHTML = icon('prev');
  $('#btnNext').innerHTML = icon('next');
  $('#btnQueue').innerHTML = icon('queue');
  $('#btnMini').innerHTML = icon('pip');
  updatePlayerBar();
}

/* ---------- Mini-lecteur flottant ---------- */
let pipWindow = null;

const MINI_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; font-family: "Segoe UI", system-ui, sans-serif; color: #fff; overflow: hidden;
    background: linear-gradient(135deg, #000 0%, #000 25%, #5c080d 100%); }
  .mini { display: flex; align-items: center; gap: 14px; height: 100%; padding: 12px 14px; }
  .cover { width: 86px; height: 86px; border-radius: 8px; background: #2a2a2a center/cover; flex-shrink: 0; }
  .info { min-width: 0; flex: 1; }
  .title { font-weight: 600; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .artist { font-size: 12px; color: rgba(255,255,255,.65); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 8px; }
  .buttons { display: flex; align-items: center; gap: 8px; }
  button { width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: rgba(255,255,255,.8); cursor: pointer;
    display: flex; align-items: center; justify-content: center; }
  button:hover { color: #fff; background: rgba(255,255,255,.12); }
  button.big { width: 44px; height: 44px; background: #fff; color: #000; }
  button.big:hover { background: #fff; color: #000; transform: scale(1.06); }
`;

async function toggleMiniPlayer() {
  if (pipWindow) {
    pipWindow.close();
    return;
  }
  if (!('documentPictureInPicture' in window)) {
    toast("Le mini-lecteur n'est pas disponible dans cette version d'Edge.");
    return;
  }
  try {
    pipWindow = await window.documentPictureInPicture.requestWindow({ width: 380, height: 130 });
  } catch (error) {
    pipWindow = null;
    toast(`Impossible d'ouvrir le mini-lecteur : ${error.message}`);
    return;
  }
  const doc = pipWindow.document;
  doc.title = 'Musique';
  const style = doc.createElement('style');
  style.textContent = MINI_CSS;
  doc.head.append(style);
  doc.body.innerHTML = `<div class="mini">
    <div class="cover" id="miniCover"></div>
    <div class="info">
      <div class="title" id="miniTitle"></div>
      <div class="artist" id="miniArtist"></div>
      <div class="buttons">
        <button id="miniPrev" title="Précédent">${icon('prev')}</button>
        <button id="miniPlay" class="big" title="Lecture / pause"></button>
        <button id="miniNext" title="Suivant">${icon('next')}</button>
      </div>
    </div></div>`;
  doc.getElementById('miniPrev').addEventListener('click', () => previousTrack());
  doc.getElementById('miniPlay').addEventListener('click', () => togglePlay());
  doc.getElementById('miniNext').addEventListener('click', () => nextTrack());
  pipWindow.addEventListener('pagehide', () => {
    pipWindow = null;
  });
  updateMiniPlayer();
}

function updateMiniPlayer() {
  if (!pipWindow) return;
  const doc = pipWindow.document;
  const track = player.current;
  const cover = track && track.coverKey ? state.covers.get(track.coverKey) : null;
  doc.getElementById('miniCover').style.backgroundImage = cover ? `url('${cover}')` : 'none';
  doc.getElementById('miniTitle').textContent = track ? track.title : 'Aucun morceau en cours';
  doc.getElementById('miniArtist').textContent = track ? track.artist : '';
  doc.getElementById('miniPlay').innerHTML = icon(audio.paused ? 'play' : 'pause', 24);
}

/* ---------- Menus et fenêtres ---------- */
function openMenu(anchor, items) {
  menuActions = [];
  const html = items
    .map((item) => {
      if (item.header) return `<div class="menu-header">${esc(item.header)}</div>`;
      if (item.separator) return '<div class="menu-sep"></div>';
      menuActions.push(item.run);
      return `<button class="menu-item" data-menu-index="${menuActions.length - 1}">${esc(item.label)}</button>`;
    })
    .join('');
  const popup = $('#popup');
  popup.innerHTML = html;
  popup.hidden = false;
  const rect = anchor.getBoundingClientRect();
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  let top = rect.bottom + 4;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}

function closeMenu() {
  $('#popup').hidden = true;
  menuActions = [];
}

function openTrackMenu(button) {
  const track = state.trackById.get(button.dataset.id);
  if (!track) return;
  const items = [
    { label: 'Lire ensuite', run: () => playNext(track) },
    { label: "Ajouter à la file d'attente", run: () => addToQueue(track) },
    { separator: true },
    { header: 'Ajouter à une playlist' },
    ...state.playlists.map((p) => ({ label: p.name, run: () => addToPlaylist(p.id, [track.id]) })),
    { label: '+ Nouvelle playlist…', run: () => newPlaylist([track.id]) },
  ];
  const playlistId = button.dataset.pl;
  if (playlistId) {
    items.push(
      { separator: true },
      { label: 'Monter dans la playlist', run: () => movePlaylistTrack(playlistId, track.id, -1) },
      { label: 'Descendre dans la playlist', run: () => movePlaylistTrack(playlistId, track.id, 1) },
      { label: 'Retirer de cette playlist', run: () => removeFromPlaylist(playlistId, track.id) }
    );
  }
  openMenu(button, items);
}

function openModal(html) {
  const modal = $('#modal');
  modal.innerHTML = `<div class="modal-panel">${html}</div>`;
  modal.hidden = false;
}

function closeModal() {
  $('#modal').hidden = true;
  $('#modal').innerHTML = '';
  state.addTracks = null;
}

/* ---------- Ajouter plusieurs morceaux à une playlist ---------- */
function addCandidates() {
  const adding = state.addTracks;
  const playlist = state.playlists.find((p) => p.id === adding.playlistId);
  const existing = new Set(playlist ? playlist.trackIds : []);
  const q = SL.normalize(adding.query);
  const all = [...state.tracks]
    .sort(byTitle)
    .filter((t) => !q || SL.normalize(`${t.title} ${t.artist} ${t.album}`).includes(q));
  return { all, existing };
}

function addListHtml() {
  const adding = state.addTracks;
  const { all, existing } = addCandidates();
  if (!all.length) return '<p class="hint">Aucun résultat.</p>';
  const shown = all.slice(0, 400);
  const rows = shown
    .map((t) => {
      const already = existing.has(t.id);
      const selected = adding.selected.has(t.id);
      return `<div class="add-row${selected ? ' selected' : ''}${already ? ' disabled' : ''}"${already ? '' : ' data-action="add-toggle"'} data-id="${esc(t.id)}">
        <div class="check">${selected || already ? '✓' : ''}</div>
        ${coverHtml(t.coverKey, 'md')}
        <div style="min-width:0"><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)} · ${esc(t.album)}${already ? ' · déjà dans la playlist' : ''}</div></div>
      </div>`;
    })
    .join('');
  const more = all.length > shown.length ? `<p class="hint">Affichage limité à ${shown.length} morceaux sur ${all.length} : précise ta recherche.</p>` : '';
  return rows + more;
}

function updateAddCount() {
  const button = $('#addConfirm');
  if (!button || !state.addTracks) return;
  const n = state.addTracks.selected.size;
  button.textContent = n ? `Ajouter (${n})` : 'Ajouter';
  button.disabled = n === 0;
}

function refreshAddList() {
  const list = $('#addList');
  if (list) list.innerHTML = addListHtml();
  updateAddCount();
}

function openAddTracks(playlistId) {
  const playlist = state.playlists.find((p) => p.id === playlistId);
  if (!playlist) return;
  state.addTracks = { playlistId, selected: new Set(), query: '' };
  openModal(`<div class="modal-head"><h2>Ajouter à « ${esc(playlist.name)} »</h2><button class="btn" data-action="add-cancel">Fermer</button></div>
    <input id="addSearch" class="search" type="search" placeholder="Filtrer par titre, artiste, album" autocomplete="off" style="margin-bottom:8px">
    <div class="detail-actions" style="margin:0 0 6px">
      <button class="btn" data-action="add-select-all">Tout sélectionner</button>
      <button class="btn" data-action="add-select-none">Tout désélectionner</button>
    </div>
    <div class="add-list" id="addList">${addListHtml()}</div>
    <div class="modal-foot"><span class="hint">Clique sur les morceaux pour les cocher.</span>
      <button class="btn primary" id="addConfirm" data-action="add-confirm" disabled>Ajouter</button></div>`);
  const input = $('#addSearch');
  if (input) input.focus();
}

function renderQueueModal() {
  const i = queueIndex();
  const upcoming = i >= 0 ? player.queue.slice(i + 1) : [];
  const current = player.current;
  const rows = upcoming
    .map(
      (t) => `<div class="row track" data-action="queue-jump" data-id="${esc(t.id)}">
        ${coverHtml(t.coverKey, 'md')}
        <div style="min-width:0"><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}</div></div>
        <div></div>
        <button class="more" data-action="queue-remove" data-id="${esc(t.id)}" title="Retirer">✕</button></div>`
    )
    .join('');
  openModal(`<div class="modal-head"><h2>File d'attente</h2><button class="btn" data-action="close-modal">Fermer</button></div>
    ${current ? `<div class="hint">En cours</div><div class="row track playing" style="cursor:default">${coverHtml(current.coverKey, 'md')}<div style="min-width:0"><div class="t">${esc(current.title)}</div><div class="a">${esc(current.artist)}</div></div><div></div><div></div></div>` : ''}
    <div class="hint" style="margin-top:12px">À suivre</div>
    ${rows || '<p class="hint">Rien à suivre.</p>'}`);
}

/* ====================================================================
   Navigation et événements
   ==================================================================== */
function snapshotNav() {
  const { view, libTab, detail, query } = state.nav;
  return { view, libTab, detail, query };
}

function openDetail(type, key) {
  state.nav.stack.push(snapshotNav());
  state.nav.detail = { type, key };
  render();
}

function goBack() {
  const previous = state.nav.stack.pop();
  if (previous) Object.assign(state.nav, previous);
  else state.nav.detail = null;
  render();
}

function listFromElement(element) {
  const container = element.closest('[data-list]');
  const ids = container ? state.lists.get(container.dataset.list) : null;
  return ids ? ids.map((id) => state.trackById.get(id)).filter(Boolean) : [];
}

async function onClick(event) {
  const popup = $('#popup');
  const menuItem = event.target.closest('[data-menu-index]');
  if (menuItem) {
    const run = menuActions[Number(menuItem.dataset.menuIndex)];
    closeMenu();
    if (run) run();
    return;
  }
  if (!popup.hidden && !popup.contains(event.target)) closeMenu();

  if (event.target === $('#modal')) {
    closeModal();
    return;
  }

  const navButton = event.target.closest('[data-nav]');
  if (navButton) {
    state.nav.view = navButton.dataset.nav;
    state.nav.detail = null;
    state.nav.stack = [];
    render();
    return;
  }

  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const value = el.dataset.value;

  switch (action) {
    case 'play-track': {
      const track = state.trackById.get(el.dataset.id);
      if (track) startPlayback(track, listFromElement(el));
      break;
    }
    case 'track-menu':
      openTrackMenu(el);
      break;
    case 'play-all': {
      const list = listFromElement(el);
      if (list.length) startPlayback(list[0], list);
      break;
    }
    case 'open-detail':
      openDetail(el.dataset.type, el.dataset.key);
      break;
    case 'back':
      goBack();
      break;
    case 'lib-tab':
      state.nav.libTab = value;
      render();
      break;
    case 'new-playlist':
      newPlaylist();
      break;
    case 'open-add-tracks':
      openAddTracks(el.dataset.id);
      break;
    case 'add-toggle': {
      const adding = state.addTracks;
      if (!adding) break;
      const id = el.dataset.id;
      const selected = !adding.selected.has(id);
      if (selected) adding.selected.add(id);
      else adding.selected.delete(id);
      el.classList.toggle('selected', selected);
      const check = el.querySelector('.check');
      if (check) check.textContent = selected ? '✓' : '';
      updateAddCount();
      break;
    }
    case 'add-select-all': {
      const adding = state.addTracks;
      if (!adding) break;
      const { all, existing } = addCandidates();
      for (const t of all) if (!existing.has(t.id)) adding.selected.add(t.id);
      refreshAddList();
      break;
    }
    case 'add-select-none':
      if (state.addTracks) {
        state.addTracks.selected.clear();
        refreshAddList();
      }
      break;
    case 'add-cancel':
      closeModal();
      break;
    case 'add-confirm': {
      const adding = state.addTracks;
      if (!adding) break;
      const playlistId = adding.playlistId;
      const ids = [...state.tracks].sort(byTitle).filter((t) => adding.selected.has(t.id)).map((t) => t.id);
      closeModal();
      if (ids.length) addToPlaylist(playlistId, ids);
      break;
    }
    case 'rename-playlist': {
      const playlist = state.playlists.find((p) => p.id === el.dataset.id);
      if (!playlist) break;
      const name = window.prompt('Nouveau nom :', playlist.name);
      if (name && name.trim()) {
        playlist.name = name.trim();
        savePlaylists();
        render({ keepScroll: true });
      }
      break;
    }
    case 'delete-playlist': {
      const playlist = state.playlists.find((p) => p.id === el.dataset.id);
      if (playlist && window.confirm(`Supprimer la playlist « ${playlist.name} » ?`)) {
        state.playlists = state.playlists.filter((p) => p.id !== playlist.id);
        if (!state.playlists.length) state.forcePlaylistsWrite = true;
        savePlaylists();
        goBack();
      }
      break;
    }
    case 'stats-source':
      state.statsUI.source = value;
      render({ keepScroll: true });
      break;
    case 'stats-period':
      state.statsUI.period = value;
      render({ keepScroll: true });
      break;
    case 'stats-pick-year':
      state.statsUI.year = Number(value);
      render({ keepScroll: true });
      break;
    case 'stats-reset':
      if (window.confirm('Effacer toutes les statistiques de ce PC ?')) {
        state.stats = { days: {}, info: {} };
        state.forceStatsWrite = true;
        statsRevision++;
        flushStats();
        syncNow();
        render({ keepScroll: true });
      }
      break;
    case 'choose-music':
      chooseMusicFolder();
      break;
    case 'choose-sync':
      chooseSyncFolder();
      break;
    case 'reconnect-music':
      reconnect('music');
      break;
    case 'reconnect-sync':
      reconnect('sync');
      break;
    case 'rescan':
      scanLibrary();
      break;
    case 'restore-backup':
      await restoreBackup();
      break;
    case 'ignore-backup':
      ignoreBackup();
      break;
    case 'sync-now':
      statsRevision++;
      syncNow();
      break;
    case 'toggle-play':
      togglePlay();
      break;
    case 'prev':
      previousTrack();
      break;
    case 'next':
      nextTrack();
      break;
    case 'shuffle':
      toggleShuffle();
      break;
    case 'repeat':
      cycleRepeat();
      break;
    case 'queue':
      renderQueueModal();
      break;
    case 'mini':
      toggleMiniPlayer();
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'queue-jump': {
      const track = state.trackById.get(el.dataset.id);
      if (track) {
        loadAndPlay(track).then(() => {
          if (!$('#modal').hidden) renderQueueModal();
        });
      }
      break;
    }
    case 'queue-remove':
      event.stopPropagation();
      removeFromQueues(el.dataset.id);
      renderQueueModal();
      break;
    default:
      break;
  }
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    onClick(event).catch((error) => toast(`Erreur : ${error.message}`));
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'searchInput') {
      state.nav.query = event.target.value;
      $('#searchResults').innerHTML = searchResultsHtml();
    } else if (event.target.id === 'addSearch' && state.addTracks) {
      state.addTracks.query = event.target.value;
      refreshAddList();
    }
  });

  document.addEventListener('change', (event) => {
    if (event.target.dataset && event.target.dataset.change === 'stats-year') {
      state.statsUI.year = Number(event.target.value);
      render({ keepScroll: true });
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMenu();
      closeModal();
    }
    const typing = event.target.matches && event.target.matches('input[type="search"], input[type="text"], textarea, select');
    if (event.code === 'Space' && !typing) {
      event.preventDefault();
      togglePlay();
    }
  });

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    userSeeking = true;
    if (isFinite(audio.duration)) $('#timeNow').textContent = fmtClock((seek.value / 1000) * audio.duration);
  });
  seek.addEventListener('change', () => {
    if (isFinite(audio.duration)) audio.currentTime = (seek.value / 1000) * audio.duration;
    userSeeking = false;
  });

  $('#volume').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    audio.volume = value / 100;
    idb.set('kv', 'volume', value).catch(() => {});
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushStats();
  });
  window.addEventListener('beforeunload', () => {
    flushStats();
  });
  window.addEventListener('error', (event) => toast(`Erreur : ${event.message}`));
}

/* ====================================================================
   Démarrage
   ==================================================================== */
async function boot() {
  initPlayerBar();
  bindEvents();
  setupMediaSession();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  try {
    await idb.open();
    state.tracks = (await idb.get('kv', 'library')) || [];
    rebuildTrackIndex();
    await loadCovers();
    state.playlists = (await idb.get('kv', 'playlists')) || [];
    state.recent = (await idb.get('kv', 'recent')) || [];
    state.stats = (await idb.get('kv', 'stats')) || { days: {}, info: {} };
    const phone = await idb.get('kv', 'phoneStats');
    if (phone) {
      state.phoneStats = phone.stats;
      state.phoneUpdated = phone.updatedAt;
    }
    state.musicHandle = (await idb.get('kv', 'musicHandle')) || null;
    state.syncHandle = (await idb.get('kv', 'syncHandle')) || null;
    const volume = await idb.get('kv', 'volume');
    if (typeof volume === 'number') {
      audio.volume = volume / 100;
      $('#volume').value = volume;
    }
    await refreshPermissions();
  } catch (error) {
    toast(`Impossible de charger tes données : ${error.message}`);
  }

  render();
  if (state.syncHandle && state.perm.sync === 'granted') syncNow();

  setInterval(flushStats, 10000);
  setInterval(() => syncNow(), 60000);
}

if (!window.__NO_BOOT__) boot();
