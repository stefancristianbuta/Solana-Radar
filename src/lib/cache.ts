import type { ModuleId } from "./types";
import { recordCache } from "./telemetry/registry";

interface Entry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
  lastAccess: number;
}

const MAX_ENTRIES = 120;

const g = globalThis as typeof globalThis & {
  __radarCache?: Map<string, Entry<unknown>>;
  __radarRevalidate?: Map<string, Promise<unknown>>;
};

function map(): Map<string, Entry<unknown>> {
  if (!g.__radarCache) g.__radarCache = new Map();
  return g.__radarCache;
}

function revalidating(): Map<string, Promise<unknown>> {
  if (!g.__radarRevalidate) g.__radarRevalidate = new Map();
  return g.__radarRevalidate;
}

function evictIfNeeded(): void {
  const store = map();
  if (store.size <= MAX_ENTRIES) return;
  const ranked = [...store.entries()].sort((a, b) => a[1].lastAccess - b[1].lastAccess);
  const drop = store.size - MAX_ENTRIES;
  for (let i = 0; i < drop; i++) store.delete(ranked[i][0]);
}

export function cacheGet<T>(module: ModuleId, key: string): T | undefined {
  const hit = map().get(key);
  const now = Date.now();
  if (!hit || hit.staleUntil < now) {
    if (hit) map().delete(key);
    recordCache(module, false);
    return undefined;
  }
  hit.lastAccess = now;
  recordCache(module, true);
  return hit.value as T;
}

export function cachePeek<T>(key: string): { value: T; fresh: boolean } | undefined {
  const hit = map().get(key);
  const now = Date.now();
  if (!hit || hit.staleUntil < now) {
    if (hit) map().delete(key);
    return undefined;
  }
  hit.lastAccess = now;
  return { value: hit.value as T, fresh: hit.freshUntil >= now };
}

export function cacheSet<T>(key: string, value: T, ttlMs: number, staleMs = ttlMs * 4): void {
  const now = Date.now();
  map().set(key, {
    value,
    freshUntil: now + ttlMs,
    staleUntil: now + Math.max(ttlMs, staleMs),
    lastAccess: now,
  });
  evictIfNeeded();
}

export async function cached<T>(
  module: ModuleId,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  staleMs = ttlMs * 6,
  backgroundRevalidate = module !== "geckoterminal",
): Promise<T> {
  const peeked = cachePeek<T>(key);
  if (peeked?.fresh) {
    recordCache(module, true);
    return peeked.value;
  }

  if (peeked && !peeked.fresh && backgroundRevalidate) {
    recordCache(module, true);
    if (!revalidating().has(key)) {
      const job = loader()
        .then((value) => {
          cacheSet(key, value, ttlMs, staleMs);
          return value;
        })
        .catch(() => peeked.value)
        .finally(() => revalidating().delete(key));
      revalidating().set(key, job);
    }
    return peeked.value;
  }

  recordCache(module, false);
  try {
    const value = await loader();
    cacheSet(key, value, ttlMs, staleMs);
    return value;
  } catch (err) {
    const stale = cachePeek<T>(key);
    if (stale) return stale.value;
    throw err;
  }
}

export function sweepCache(): void {
  const now = Date.now();
  for (const [key, entry] of map()) {
    if (entry.staleUntil < now) map().delete(key);
  }
}

export function cacheStats(): { entries: number; maxEntries: number } {
  sweepCache();
  return { entries: map().size, maxEntries: MAX_ENTRIES };
}
