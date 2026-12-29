import { cacheGet, cacheSet } from "./cache";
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
}

const g = globalThis as typeof globalThis & {
  __radarLogoIndex?: Map<string, LogoRecord>;
};

function index(): Map<string, LogoRecord> {
  if (!g.__radarLogoIndex) g.__radarLogoIndex = new Map();
  return g.__radarLogoIndex;
}

export function rememberLogo(rec: LogoRecord): void {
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

export async function resolveLogoBytes(mint: string): Promise<CachedLogo> {
  const cached = cacheGet<CachedLogo>("logos", `logo:${mint}`);
  if (cached) return cached;

  const rec = lookupLogo(mint);
  const symbol = rec?.symbol || mint.slice(0, 3);
  if (rec?.remoteUrl) {
    try {
      let fetched;
      try {
        fetched = await fetchBuffer("logos", rec.remoteUrl, 8_000);
      } catch {
        await new Promise((r) => setTimeout(r, 400));
        fetched = await fetchBuffer("logos", rec.remoteUrl, 8_000);
      }
      const { buf, contentType } = fetched;
      const value = { buf, contentType: contentType.startsWith("image/") ? contentType : "image/png", placeholder: false };
      cacheSet(`logo:${mint}`, value, 30 * 60_000);
      return value;
    } catch {
      // fall through to placeholder
    }
  }

  const value = { buf: placeholderSvg(mint, symbol), contentType: "image/svg+xml", placeholder: true };
  cacheSet(`logo:${mint}`, value, 5 * 60_000);
  recordCache("logos", false);
  recordSuccess("logos", { latencyMs: 1, items: 1, cacheHit: false });
  return value;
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
