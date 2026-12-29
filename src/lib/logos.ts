import { fetchBuffer } from "./http";
import { recordCache, recordSuccess } from "./telemetry/registry";

export interface LogoRecord {
  mint: string;
  symbol: string;
  remoteUrl: string | null;
  source: string | null;
}

interface CachedLogo {
  buf: Buffer;
  contentType: string;
  placeholder: boolean;
  lastAccess: number;
}

const MAX_LOGOS = 48;
const MAX_LOGO_BYTES = 2_000_000;
const LOGO_TTL_MS = 6 * 60 * 60_000;

const g = globalThis as typeof globalThis & {
  __radarLogoIndex?: Map<string, LogoRecord>;
  __radarLogoBytes?: Map<string, CachedLogo & { expiresAt: number }>;
  __radarLogoInflight?: Map<string, Promise<CachedLogo>>;
};

function index(): Map<string, LogoRecord> {
  if (!g.__radarLogoIndex) g.__radarLogoIndex = new Map();
  return g.__radarLogoIndex;
}

function bytes(): Map<string, CachedLogo & { expiresAt: number }> {
  if (!g.__radarLogoBytes) g.__radarLogoBytes = new Map();
  return g.__radarLogoBytes;
}

function inflight(): Map<string, Promise<CachedLogo>> {
  if (!g.__radarLogoInflight) g.__radarLogoInflight = new Map();
  return g.__radarLogoInflight;
}

function logoBytesUsed(): number {
  let total = 0;
  for (const item of bytes().values()) total += item.buf.length;
  return total;
}

function evictLogos(): void {
  const store = bytes();
  while (store.size > MAX_LOGOS || logoBytesUsed() > MAX_LOGO_BYTES) {
    let oldestKey: string | null = null;
    let oldest = Infinity;
    for (const [key, item] of store) {
      if (item.lastAccess < oldest) {
        oldest = item.lastAccess;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    store.delete(oldestKey);
  }
  const idx = index();
  if (idx.size > 300) {
    const extra = [...idx.keys()].slice(0, idx.size - 300);
    for (const key of extra) idx.delete(key);
  }
}

export function rememberLogo(rec: LogoRecord): void {
  const prev = index().get(rec.mint);
  if (prev?.remoteUrl && !rec.remoteUrl) return;
  index().set(rec.mint, rec);
}

export function lookupLogo(mint: string): LogoRecord | undefined {
  return index().get(mint);
}

export function proxiedLogoUrl(mint: string): string {
  return `/api/logo/${mint}`;
}

function hashHue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function placeholderSvg(mint: string, symbol: string): Buffer {
  const hue = hashHue(mint);
  const letters = (symbol || "?").replace(/[^a-zA-Z0-9]/g, "").slice(0, 3).toUpperCase() || "?";
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue},70%,42%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 40) % 360},75%,28%)"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#g)"/>
  <text x="64" y="74" text-anchor="middle" font-family="ui-sans-serif,system-ui" font-size="36" font-weight="700" fill="#f4f7ff">${letters}</text>
</svg>`;
  return Buffer.from(svg);
}

function readCached(mint: string): CachedLogo | undefined {
  const hit = bytes().get(mint);
  if (!hit || hit.expiresAt < Date.now()) {
    if (hit) bytes().delete(mint);
    return undefined;
  }
  hit.lastAccess = Date.now();
  recordCache("logos", true);
  return hit;
}

function writeCached(mint: string, value: CachedLogo, ttlMs: number): void {
  bytes().set(mint, { ...value, expiresAt: Date.now() + ttlMs, lastAccess: Date.now() });
  evictLogos();
}

export async function resolveLogoBytes(mint: string): Promise<CachedLogo> {
  const cached = readCached(mint);
  if (cached) return cached;
  const pending = inflight().get(mint);
  if (pending) return pending;

  const job = (async () => {
    recordCache("logos", false);
    const rec = lookupLogo(mint);
    const symbol = rec?.symbol || mint.slice(0, 3);
    if (rec?.remoteUrl) {
      try {
        const { buf, contentType } = await fetchBuffer("logos", rec.remoteUrl, 8_000);
        const value = {
          buf,
          contentType: contentType.startsWith("image/") ? contentType : "image/png",
          placeholder: false,
          lastAccess: Date.now(),
        };
        writeCached(mint, value, LOGO_TTL_MS);
        return value;
      } catch {
        // fall through to placeholder
      }
    }
    const value = {
      buf: placeholderSvg(mint, symbol),
      contentType: "image/svg+xml",
      placeholder: true,
      lastAccess: Date.now(),
    };
    writeCached(mint, value, 10 * 60_000);
    recordSuccess("logos", { latencyMs: 1, items: 1, cacheHit: false });
    return value;
  })().finally(() => inflight().delete(mint));

  inflight().set(mint, job);
  return job;
}

export function pickLogo(candidates: { url: string | null | undefined; source: string }[]): {
  url: string | null;
  source: string | null;
} {
  for (const c of candidates) {
    if (c.url && /^https?:\/\//i.test(c.url)) return { url: c.url, source: c.source };
  }
  return { url: null, source: null };
}

export function logoCacheStats(): { entries: number; bytes: number } {
  return { entries: bytes().size, bytes: logoBytesUsed() };
}
