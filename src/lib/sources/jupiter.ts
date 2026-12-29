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

let lastCall = 0;

async function jupGet<T>(path: string, ttlMs: number, items?: (v: T) => number): Promise<T> {
  return cached("jupiter", `jup:${path}`, ttlMs, async () => {
    const wait = 2_100 - (Date.now() - lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return fetchJson<T>("jupiter", `${BASE}${path}`, { items, timeoutMs: 12_000 });
  });
}

export async function fetchRecent(): Promise<JupToken[]> {
  const data = await jupGet<JupToken[]>("/recent", 25_000, (v) => (Array.isArray(v) ? v.length : 0));
  return Array.isArray(data) ? data : [];
}

export async function fetchTopTraded(interval: "5m" | "1h" = "1h"): Promise<JupToken[]> {
  const data = await jupGet<JupToken[]>(
    `/toptraded/${interval}`,
    30_000,
    (v) => (Array.isArray(v) ? v.length : 0),
  );
  return Array.isArray(data) ? data : [];
}

export async function fetchTokens(mints: string[]): Promise<JupToken[]> {
  const unique = [...new Set(mints.filter(Boolean))];
  const out: JupToken[] = [];
  for (const group of chunk(unique, 50)) {
    const data = await jupGet<JupToken[]>(
      `/search?query=${group.join(",")}`,
      30_000,
      (v) => (Array.isArray(v) ? v.length : 0),
    );
    if (Array.isArray(data)) out.push(...data);
  }
  return out;
}

export function jupVolume(stats?: JupStats): number {
  return (num(stats?.buyVolume) ?? 0) + (num(stats?.sellVolume) ?? 0);
}
