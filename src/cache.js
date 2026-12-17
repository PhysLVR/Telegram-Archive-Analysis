/**
 * Managed Chunked Temporary Cache (IndexedDB)
 * Designed for large Telegram archives (700–800 MB / 1M+ messages)
 * Stores summary metadata separately from chunked message arrays (25k msgs/chunk)
 * so the dashboard opens instantly and memory never spikes during read/write.
 */

const DB_NAME = 'taa_archive_cache_v1';
const DB_VERSION = 1;
const STORE_ARCHIVES = 'archives';
const STORE_CHUNKS = 'chunks';
const SETTINGS_KEY = 'taa_cache_settings_v1';

export const CHUNK_SIZE = 25000;

export function getCacheSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        maxBytes: typeof parsed.maxBytes === 'number' ? parsed.maxBytes : 1536 * 1024 * 1024, // 1.5 GB default
        autoEvict: parsed.autoEvict !== false,
      };
    }
  } catch (_) {}
  return { maxBytes: 1536 * 1024 * 1024, autoEvict: true };
}

export function saveCacheSettings(partial) {
  const next = { ...getCacheSettings(), ...partial };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch (_) {}
  return next;
}

export function estimateBytesFromMessages(totalMessages, sourceBytes = 0) {
  if (sourceBytes > 0) return Math.round(sourceBytes);
  // Rough estimate for parsed message objects in IndexedDB structured clone
  return Math.round(totalMessages * 260);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(STORE_ARCHIVES)) {
        const s = db.createObjectStore(STORE_ARCHIVES, { keyPath: 'id' });
        s.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        db.createObjectStore(STORE_CHUNKS, { keyPath: ['archiveId', 'idx'] });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('خطا در باز کردن IndexedDB'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('خطای تراکنش پایگاه داده'));
    tx.onabort = () => reject(tx.error || new Error('تراکنش لغو شد'));
  });
}

export async function getStorageEstimate() {
  if (navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      return {
        usage: est.usage || 0,
        quota: est.quota || 0,
        supported: true,
      };
    } catch (_) {}
  }
  return { usage: 0, quota: 0, supported: false };
}

export async function listCachedArchives() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARCHIVES, 'readonly');
    const req = tx.objectStore(STORE_ARCHIVES).getAll();
    req.onsuccess = () => {
      const list = (req.result || []).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getCachedArchiveMeta(archiveId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARCHIVES, 'readonly');
    const req = tx.objectStore(STORE_ARCHIVES).get(archiveId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function touchCachedArchive(archiveId, summaryUpdate = null) {
  const db = await openDB();
  const tx = db.transaction(STORE_ARCHIVES, 'readwrite');
  const store = tx.objectStore(STORE_ARCHIVES);
  const meta = await new Promise((res, rej) => {
    const r = store.get(archiveId);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
  if (!meta) return null;
  meta.lastOpenedAt = Date.now();
  if (summaryUpdate) {
    meta.summary = summaryUpdate;
    meta.chatType = summaryUpdate.chat?.type || meta.chatType;
  }
  store.put(meta);
  await txDone(tx);
  return meta;
}

export async function saveArchiveMeta(meta) {
  const db = await openDB();
  const tx = db.transaction(STORE_ARCHIVES, 'readwrite');
  tx.objectStore(STORE_ARCHIVES).put(meta);
  await txDone(tx);
}

export async function putArchiveChunk(archiveId, idx, messages) {
  const db = await openDB();
  const tx = db.transaction(STORE_CHUNKS, 'readwrite');
  tx.objectStore(STORE_CHUNKS).put({ archiveId, idx, messages });
  await txDone(tx);
}

export async function getArchiveChunk(archiveId, idx) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHUNKS, 'readonly');
    const req = tx.objectStore(STORE_CHUNKS).get([archiveId, idx]);
    req.onsuccess = () => resolve(req.result ? req.result.messages : null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteCachedArchive(archiveId) {
  const db = await openDB();
  const meta = await getCachedArchiveMeta(archiveId);
  const chunkCount = meta?.chunkCount || 0;

  // Delete metadata first
  const tx1 = db.transaction(STORE_ARCHIVES, 'readwrite');
  tx1.objectStore(STORE_ARCHIVES).delete(archiveId);
  await txDone(tx1);

  // Delete chunks using key range (handles partial saves too)
  const tx2 = db.transaction(STORE_CHUNKS, 'readwrite');
  const range = IDBKeyRange.bound([archiveId, 0], [archiveId, Math.max(chunkCount + 5, 100000)]);
  tx2.objectStore(STORE_CHUNKS).delete(range);
  await txDone(tx2);
}

export async function clearAllCache() {
  const db = await openDB();
  const tx = db.transaction([STORE_ARCHIVES, STORE_CHUNKS], 'readwrite');
  tx.objectStore(STORE_ARCHIVES).clear();
  tx.objectStore(STORE_CHUNKS).clear();
  await txDone(tx);
}

/**
 * Evicts least-recently-opened archives if saving `incomingBytes` would exceed
 * the user's configured max cache limit. Returns list of evicted titles.
 */
export async function ensureCacheCapacity(incomingBytes, keepArchiveId = null) {
  const settings = getCacheSettings();
  if (!settings.autoEvict || settings.maxBytes <= 0) return [];

  const list = await listCachedArchives();
  let totalUsed = list.reduce((acc, a) => acc + (a.approxBytes || 0), 0);
  const evicted = [];

  // Sort oldest first (LRU)
  const oldestFirst = [...list].sort((a, b) => (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0));
  for (const item of oldestFirst) {
    if (totalUsed + incomingBytes <= settings.maxBytes) break;
    if (keepArchiveId && item.id === keepArchiveId) continue;
    await deleteCachedArchive(item.id);
    totalUsed -= (item.approxBytes || 0);
    evicted.push(item.title);
  }
  return evicted;
}

export function makeArchiveId(title, totalMessages, firstTs, lastTs) {
  const base = `${title || 'chat'}|${totalMessages}|${firstTs || 0}|${lastTs || 0}`;
  let h = 2166136261;
  for (let i = 0; i < base.length; i++) {
    h ^= base.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'arc_' + (h >>> 0).toString(36) + '_' + totalMessages;
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
