import { cached } from "../cache";
import { chunk, fetchJson, num } from "../http";

const BASE = "https://lite-api.jup.ag/tokens/v2";

export interface JupToken {
  id: string;
  name?: string;
  symbol?: string;
  icon?: string | null;
  decimals?: number;
  twitter?: string;
  website?: string;
  telegram?: string;
  discord?: string;
  dev?: string;
  holderCount?: number;
  launchpad?: string;
  graduatedPool?: string | null;
  graduatedAt?: string | null;
  createdAt?: string;
  mcap?: number;
  fdv?: number;
  usdPrice?: number;
  liquidity?: number;
  organicScore?: number;
  organicScoreLabel?: string;
  firstPool?: { id?: string; createdAt?: string };
  audit?: {
    isSus?: boolean;
    mintAuthorityDisabled?: boolean;
    freezeAuthorityDisabled?: boolean;
    topHoldersPercentage?: number;
    devBalancePercentage?: number;
    devMigrations?: number;
    devMints?: number;
  };
  stats5m?: JupStats;
  stats1h?: JupStats;
  stats6h?: JupStats;
  stats24h?: JupStats;
}

interface JupStats {
  priceChange?: number;
  buyVolume?: number;
  sellVolume?: number;
  numBuys?: number;
  numSells?: number;
  numTraders?: number;
}

async function jupGet<T>(path: string, ttlMs: number, items?: (v: T) => number): Promise<T> {
  return cached(
    "jupiter",
    `jup:${path}`,
    ttlMs,
    async () => fetchJson<T>("jupiter", `${BASE}${path}`, { items, timeoutMs: 12_000, priority: 8 }),
    ttlMs * 6,
  );
}

export async function fetchRecent(): Promise<JupToken[]> {
  const data = await jupGet<JupToken[]>("/recent", 180_000, (v) => (Array.isArray(v) ? v.length : 0));
  return Array.isArray(data) ? data : [];
}

export async function fetchTopTraded(interval: "5m" | "1h" = "1h"): Promise<JupToken[]> {
  const data = await jupGet<JupToken[]>(
    `/toptraded/${interval}`,
    60_000,
    (v) => (Array.isArray(v) ? v.length : 0),
  );
  return Array.isArray(data) ? data : [];
}

export async function fetchTokens(mints: string[], opts: { priority?: number; timeoutMs?: number } = {}): Promise<JupToken[]> {
  const unique = [...new Set(mints.filter(Boolean))];
  const out: JupToken[] = [];
  for (const group of chunk(unique, 50)) {
    const path = `/search?query=${group.join(",")}`;
    const data = opts.timeoutMs
      ? await fetchJson<JupToken[]>("jupiter", `${BASE}${path}`, {
          items: (v) => (Array.isArray(v) ? v.length : 0),
          timeoutMs: opts.timeoutMs,
          priority: opts.priority ?? 12,
        })
      : await jupGet<JupToken[]>(path, 60_000, (v) => (Array.isArray(v) ? v.length : 0));
    if (Array.isArray(data)) out.push(...data);
  }
  return out;
}

export function jupVolume(stats?: JupStats): number {
  return (num(stats?.buyVolume) ?? 0) + (num(stats?.sellVolume) ?? 0);
}
