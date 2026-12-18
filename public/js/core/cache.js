import { Timestamp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

/**
 * Lightweight TTL + Persistent localStorage Delta-Sync Cache.
 * Reduces Firestore reads by serving from localStorage and fetching only
 * documents where updatedAt > lastSyncedAt.
 */
const memCache = new Map();
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const LS_PREFIX = "bdk_col_";

export function getCached(key) {
  const now = Date.now();
  const mem = memCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.value;
  }
  try {
    const raw = sessionStorage.getItem(`bdk_cache_${key}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.expiresAt > now) {
        memCache.set(key, parsed);
        return parsed.value;
      }
      sessionStorage.removeItem(`bdk_cache_${key}`);
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function setCached(key, value, ttlMs = DEFAULT_TTL_MS) {
  const entry = { value, expiresAt: Date.now() + ttlMs };
  memCache.set(key, entry);
  try {
    sessionStorage.setItem(`bdk_cache_${key}`, JSON.stringify(entry));
  } catch {
    // Ignore quota errors
  }
}

export function invalidateCache(keyPrefix = "") {
  for (const k of memCache.keys()) {
    if (!keyPrefix || k.startsWith(keyPrefix)) {
      memCache.delete(k);
    }
  }
  try {
    const keysToRemove = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(`bdk_cache_${keyPrefix}`)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

// --- Persistent localStorage Collection & Delta-Sync Helpers ---

function serializeValue(val) {
  if (val && typeof val.toMillis === "function") {
    return { __tsMs: val.toMillis() };
  }
  if (val instanceof Date) {
    return { __tsMs: val.getTime() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function hydrateValue(val) {
  if (val && typeof val === "object" && typeof val.__tsMs === "number") {
    const ms = val.__tsMs;
    return {
      toMillis: () => ms,
      toDate: () => new Date(ms),
    };
  }
  if (Array.isArray(val)) {
    return val.map(hydrateValue);
  }
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = hydrateValue(v);
    }
    return out;
  }
  return val;
}

export function getLocalCollection(key) {
  try {
    const raw = localStorage.getItem(`${LS_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.items)) return null;
    return {
      items: parsed.items.map(hydrateValue),
      lastSyncedAt: Number(parsed.lastSyncedAt || 0),
    };
  } catch {
    return null;
  }
}

export function setLocalCollection(key, items, lastSyncedAt = Date.now()) {
  try {
    const payload = {
      lastSyncedAt,
      items: items.map(serializeValue),
    };
    localStorage.setItem(`${LS_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

export function mergeLocalCollectionDelta(key, deltaItems, lastSyncedAt = Date.now()) {
  const existing = getLocalCollection(key)?.items || [];
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const item of deltaItems) {
    map.set(item.id, item);
  }
  const merged = Array.from(map.values());
  setLocalCollection(key, merged, lastSyncedAt);
  return merged;
}

export function removeLocalCollectionItem(key, id) {
  const existing = getLocalCollection(key);
  if (!existing) return;
  const filtered = existing.items.filter((item) => item.id !== id);
  setLocalCollection(key, filtered, existing.lastSyncedAt);
}

export function clearLocalCollection(key) {
  try {
    localStorage.removeItem(`${LS_PREFIX}${key}`);
  } catch {
    // Ignore
  }
}

export function toFirestoreTimestamp(ms) {
  return Timestamp.fromMillis(ms);
}
