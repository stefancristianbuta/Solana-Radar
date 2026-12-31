import { cached } from "../cache";
import { chunk, fetchJson, num } from "../http";
import type { SocialLink, WindowStats } from "../types";

const BASE = "https://api.dexscreener.com";

export interface DsPair {
  chainId: string;
  dexId: string;
  url: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  txns?: Record<string, { buys?: number; sells?: number }>;
  volume?: Record<string, number>;
  priceChange?: Record<string, number>;
  liquidity?: { usd?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  boosts?: { active?: number };
  info?: {
    imageUrl?: string;
    header?: string;
    websites?: { url: string; label?: string }[];
    socials?: { url: string; type?: string }[];
  };
}

export interface DsProfile {
  chainId: string;
  tokenAddress: string;
  icon?: string;
  header?: string | null;
  description?: string | null;
  links?: { type?: string | null; label?: string | null; url: string }[];
  amount?: number;
  totalAmount?: number;
}

export async function fetchLatestBoosts(): Promise<DsProfile[]> {
  return cached("dexscreener", "ds:boosts", 45_000, async () => {
    const data = await fetchJson<DsProfile[]>("dexscreener", `${BASE}/token-boosts/latest/v1`, {
      items: (v) => v.length,
    });
    return (data ?? []).filter((x) => x.chainId === "solana");
  });
}

export async function fetchTopBoosts(): Promise<DsProfile[]> {
  return cached("dexscreener", "ds:boosts-top", 60_000, async () => {
    const data = await fetchJson<DsProfile[]>("dexscreener", `${BASE}/token-boosts/top/v1`, {
      items: (v) => v.length,
    });
    return (data ?? []).filter((x) => x.chainId === "solana");
  });
}

export async function fetchLatestProfiles(): Promise<DsProfile[]> {
  return cached("dexscreener", "ds:profiles", 45_000, async () => {
    const data = await fetchJson<DsProfile[]>("dexscreener", `${BASE}/token-profiles/latest/v1`, {
      items: (v) => v.length,
    });
    return (data ?? []).filter((x) => x.chainId === "solana");
  });
}

export async function fetchTokens(
  mints: string[],
  opts: { priority?: number; timeoutMs?: number; cacheMs?: number } = {},
): Promise<DsPair[]> {
  const unique = [...new Set(mints.filter(Boolean))];
  const pairs: DsPair[] = [];
  const cacheMs = opts.cacheMs ?? 30_000;
  for (const group of chunk(unique, 30)) {
    const load = async () => {
      const data = await fetchJson<DsPair[]>(
        "dexscreener",
        `${BASE}/tokens/v1/solana/${group.join(",")}`,
        { items: (v) => (Array.isArray(v) ? v.length : 0), priority: opts.priority, timeoutMs: opts.timeoutMs },
      );
      return Array.isArray(data) ? data : [];
    };
    const key = `ds:tokens:${group.slice().sort().join(",")}`;
    const batch = cacheMs > 0 ? await cached("dexscreener", key, cacheMs, load) : await load();
    pairs.push(...batch);
  }
  return pairs.filter((p) => p.chainId === "solana");
}

export async function fetchTokenPairs(mint: string, opts: { priority?: number; timeoutMs?: number } = {}): Promise<DsPair[]> {
  return cached("dexscreener", `ds:pairs:${mint}`, 45_000, async () => {
    const data = await fetchJson<DsPair[]>("dexscreener", `${BASE}/token-pairs/v1/solana/${mint}`, {
      items: (v) => (Array.isArray(v) ? v.length : 0),
      priority: opts.priority,
      timeoutMs: opts.timeoutMs,
    });
    return Array.isArray(data) ? data : [];
  });
}

export function windowFromPair(pair: DsPair, key: string): WindowStats {
  const tx = pair.txns?.[key] ?? {};
  return {
    buys: tx.buys ?? 0,
    sells: tx.sells ?? 0,
    volumeUsd: num(pair.volume?.[key]) ?? 0,
    priceChangePct: num(pair.priceChange?.[key]),
  };
}

export function linksFromProfile(profile?: DsProfile | null): {
  websites: SocialLink[];
  socials: SocialLink[];
} {
  const websites: SocialLink[] = [];
  const socials: SocialLink[] = [];
  for (const link of profile?.links ?? []) {
    if (!link?.url) continue;
    const type = (link.type || link.label || "website").toLowerCase();
    const item = { type, url: link.url, label: link.label ?? undefined };
    if (type.includes("twitter") || type.includes("x") || type.includes("telegram") || type.includes("discord")) {
      socials.push(item);
    } else {
      websites.push(item);
    }
  }
  return { websites, socials };
}

export function iconUrl(icon?: string | null): string | null {
  if (!icon) return null;
  if (icon.startsWith("http")) return icon;
  return `https://cdn.dexscreener.com/cms/images/${icon}?width=128&height=128&fit=crop&quality=90&format=auto`;
}
