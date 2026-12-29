import { cached } from "../cache";
import { fetchJson, num, sleep } from "../http";
import type { WindowStats } from "../types";

const BASE = "https://api.geckoterminal.com/api/v2";
const HEADERS = { Accept: "application/json;version=20230203" };

interface GtPool {
  id: string;
  attributes: {
    name?: string;
    address: string;
    pool_created_at?: string;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
    reserve_in_usd?: string | null;
    base_token_price_usd?: string | null;
    volume_usd?: Record<string, string>;
    price_change_percentage?: Record<string, string>;
    transactions?: Record<
      string,
      { buys?: number; sells?: number; buyers?: number; sellers?: number; unique_traders?: number }
    >;
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

interface GtIncluded {
  id: string;
  type: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
    image_url?: string | null;
  };
}

export interface GtDiscovered {
  mint: string;
  pairAddress: string;
  name: string;
  symbol: string;
  dexId: string;
  imageUrl: string | null;
  priceUsd: number | null;
  fdv: number | null;
  marketCap: number | null;
  liquidityUsd: number | null;
  createdAt: number | null;
  windows: Record<string, WindowStats>;
}

export interface GtTokenInfo {
  address: string;
  name?: string;
  symbol?: string;
  image_url?: string | null;
  description?: string | null;
  websites?: string[];
  twitter_handle?: string | null;
  telegram_handle?: string | null;
  discord_url?: string | null;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  developer_address?: string | null;
  developer_holding_percentage?: string | number | null;
  gt_score?: number | null;
  holders?: {
    count?: number;
    distribution_percentage?: { top_10?: string };
  };
  launchpad_details?: {
    graduation_percentage?: number | null;
    completed?: boolean | null;
  } | null;
}

let lastCall = 0;

async function gtGet<T>(path: string, ttlMs: number, items?: (v: T) => number): Promise<T> {
  return cached("geckoterminal", `gt:${path}`, ttlMs, async () => {
    const wait = 6_200 - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    return fetchJson<T>("geckoterminal", `${BASE}${path}`, { headers: HEADERS, items, timeoutMs: 15_000 });
  });
}

function mintFromRel(id?: string): string | null {
  if (!id) return null;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

function windowFromPool(pool: GtPool, key: string): WindowStats {
  const tx = pool.attributes.transactions?.[key] ?? {};
  return {
    buys: tx.buys ?? 0,
    sells: tx.sells ?? 0,
    volumeUsd: num(pool.attributes.volume_usd?.[key]) ?? 0,
    priceChangePct: num(pool.attributes.price_change_percentage?.[key]),
    buyers: tx.buyers,
    sellers: tx.sellers,
    uniqueTraders: tx.unique_traders ?? (((tx.buyers ?? 0) + (tx.sellers ?? 0)) || undefined),
  };
}

function parsePools(payload: { data?: GtPool[]; included?: GtIncluded[] }): GtDiscovered[] {
  const tokens = new Map<string, GtIncluded>();
  for (const item of payload.included ?? []) {
    if (item.type === "token") tokens.set(item.id, item);
  }
  const out: GtDiscovered[] = [];
  for (const pool of payload.data ?? []) {
    const mint = mintFromRel(pool.relationships?.base_token?.data?.id);
    if (!mint) continue;
    const meta = tokens.get(`solana_${mint}`) ?? tokens.get(pool.relationships?.base_token?.data?.id ?? "");
    const created = pool.attributes.pool_created_at ? Date.parse(pool.attributes.pool_created_at) : null;
    out.push({
      mint,
      pairAddress: pool.attributes.address,
      name: meta?.attributes?.name || pool.attributes.name?.split(" / ")[0] || "Unknown",
      symbol: meta?.attributes?.symbol || pool.attributes.name?.split(" / ")[0] || "???",
      dexId: pool.relationships?.dex?.data?.id || "unknown",
      imageUrl: meta?.attributes?.image_url ?? null,
      priceUsd: num(pool.attributes.base_token_price_usd),
      fdv: num(pool.attributes.fdv_usd),
      marketCap: num(pool.attributes.market_cap_usd),
      liquidityUsd: num(pool.attributes.reserve_in_usd),
      createdAt: created && Number.isFinite(created) ? created : null,
      windows: {
        m5: windowFromPool(pool, "m5"),
        h1: windowFromPool(pool, "h1"),
        h6: windowFromPool(pool, "h6"),
        h24: windowFromPool(pool, "h24"),
      },
    });
  }
  return out;
}

export async function fetchNewPools(): Promise<GtDiscovered[]> {
  const data = await gtGet<{ data?: GtPool[]; included?: GtIncluded[] }>(
    "/networks/solana/new_pools?page=1&include=base_token,quote_token,dex",
    30_000,
    (v) => v.data?.length ?? 0,
  );
  return parsePools(data);
}

export async function fetchTrending(duration: "5m" | "1h"): Promise<GtDiscovered[]> {
  const data = await gtGet<{ data?: GtPool[]; included?: GtIncluded[] }>(
    `/networks/solana/trending_pools?duration=${duration}&include=base_token,quote_token,dex`,
    30_000,
    (v) => v.data?.length ?? 0,
  );
  return parsePools(data);
}

export async function fetchDexPools(dex: string): Promise<GtDiscovered[]> {
  const data = await gtGet<{ data?: GtPool[]; included?: GtIncluded[] }>(
    `/networks/solana/dexes/${dex}/pools?page=1&include=base_token,quote_token,dex`,
    40_000,
    (v) => v.data?.length ?? 0,
  );
  return parsePools(data);
}

export async function fetchTokensMulti(mints: string[]): Promise<
  { mint: string; imageUrl: string | null; name?: string; symbol?: string; launchpad?: GtTokenInfo["launchpad_details"] }[]
> {
  if (!mints.length) return [];
  const slice = mints.slice(0, 30);
  const data = await gtGet<{
    data?: { attributes?: { address?: string; image_url?: string | null; name?: string; symbol?: string; launchpad_details?: GtTokenInfo["launchpad_details"] } }[];
  }>(`/networks/solana/tokens/multi/${slice.join(",")}`, 60_000, (v) => v.data?.length ?? 0);
  return (data.data ?? []).map((row) => ({
    mint: row.attributes?.address || "",
    imageUrl: row.attributes?.image_url ?? null,
    name: row.attributes?.name,
    symbol: row.attributes?.symbol,
    launchpad: row.attributes?.launchpad_details ?? null,
  }));
}

export async function fetchTokenInfo(mint: string): Promise<GtTokenInfo | null> {
  try {
    const data = await gtGet<{ data?: { attributes?: GtTokenInfo } }>(
      `/networks/solana/tokens/${mint}/info`,
      120_000,
    );
    return data.data?.attributes ?? null;
  } catch {
    return null;
  }
}

export async function fetchTokenPools(mint: string): Promise<GtDiscovered[]> {
  try {
    const data = await gtGet<{ data?: GtPool[]; included?: GtIncluded[] }>(
      `/networks/solana/tokens/${mint}/pools?page=1&include=base_token,dex`,
      60_000,
      (v) => v.data?.length ?? 0,
    );
    return parsePools(data);
  } catch {
    return [];
  }
}
