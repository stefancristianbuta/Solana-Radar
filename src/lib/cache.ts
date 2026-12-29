import type { ModuleId } from "./types";
import { recordCache } from "./telemetry/registry";

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __radarCache?: Map<string, Entry<unknown>>;
};

function map(): Map<string, Entry<unknown>> {
  if (!g.__radarCache) g.__radarCache = new Map();
  return g.__radarCache;
}

export function cacheGet<T>(module: ModuleId, key: string): T | undefined {
  const hit = map().get(key);
  if (!hit || hit.expiresAt < Date.now()) {
    if (hit) map().delete(key);
    recordCache(module, false);
    return undefined;
  }
  recordCache(module, true);
  return hit.value as T;
}

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  map().set(key, { value, expiresAt: Date.now() + ttlMs });
}

export async function cached<T>(
  module: ModuleId,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const existing = cacheGet<T>(module, key);
  if (existing !== undefined) return existing;
  const value = await loader();
  cacheSet(key, value, ttlMs);
  return value;
}
