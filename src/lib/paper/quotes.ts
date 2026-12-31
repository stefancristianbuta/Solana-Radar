import { fetchTokens as fetchDsTokens } from "../sources/dexscreener";
import { fetchTokens as fetchJupTokens } from "../sources/jupiter";
import { HttpError } from "../http";
import { dexCallsLastMinute } from "../limiter";

export interface PositionQuoteFetch {
  mint: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  marketCap: number | null;
  source: string;
  poolGone: boolean;
}

export interface QuoteFetchers {
  fetchDs?: typeof fetchDsTokens;
  fetchJup?: typeof fetchJupTokens;
}

export { dexCallsLastMinute };

const PRICE_CACHE_MS = 12_000;
const LIQ_CACHE_MS = 60_000;

interface JupCacheRow {
  at: number;
  priceUsd: number | null;
  liquidityUsd: number | null;
  marketCap: number | null;
}

const quoteGlobal = globalThis as typeof globalThis & {
  __radarPaperJupQuoteCache?: Map<string, JupCacheRow>;
  __radarPaperJupCalls?: number;
};

function jupCache(): Map<string, JupCacheRow> {
  if (!quoteGlobal.__radarPaperJupQuoteCache) quoteGlobal.__radarPaperJupQuoteCache = new Map();
  return quoteGlobal.__radarPaperJupQuoteCache;
}

export function paperJupiterCallCount(): number {
  return quoteGlobal.__radarPaperJupCalls ?? 0;
}

export function resetPaperJupiterCallCount(): void {
  quoteGlobal.__radarPaperJupCalls = 0;
  quoteGlobal.__radarPaperJupQuoteCache = new Map();
}

async function cachedJupiter(
  mints: string[],
  ttlMs: number,
  fetchJup: typeof fetchJupTokens,
): Promise<Map<string, JupCacheRow>> {
  const cache = jupCache();
  const now = Date.now();
  const stale = mints.filter((mint) => {
    const row = cache.get(mint);
    return !row || now - row.at >= ttlMs;
  });
  if (stale.length) {
    quoteGlobal.__radarPaperJupCalls = (quoteGlobal.__radarPaperJupCalls ?? 0) + 1;
    const rows = await fetchJup(stale, { priority: 1, timeoutMs: 2_500 });
    for (const row of rows) {
      if (!row.id) continue;
      cache.set(row.id, {
        at: now,
        priceUsd: row.usdPrice ?? null,
        liquidityUsd: row.liquidity ?? null,
        marketCap: row.mcap ?? null,
      });
    }
    for (const mint of stale) {
      if (!cache.has(mint) || (cache.get(mint)?.at ?? 0) < now) {
        cache.set(mint, { at: now, priceUsd: null, liquidityUsd: null, marketCap: null });
      }
    }
  }
  const out = new Map<string, JupCacheRow>();
  for (const mint of mints) {
    const row = cache.get(mint);
    if (row) out.set(mint, row);
  }
  return out;
}

export async function fetchPositionQuotes(
  mints: string[],
  opts: { fresh?: boolean; liquidityHints?: Map<string, number | null>; fetchers?: QuoteFetchers } = {},
): Promise<{ quotes: Map<string, PositionQuoteFetch>; failed: boolean; rateLimited: boolean; latencyMs: number }> {
  const unique = [...new Set(mints.filter(Boolean))];
  const quotes = new Map<string, PositionQuoteFetch>();
  const fetchDs = opts.fetchers?.fetchDs ?? fetchDsTokens;
  const fetchJup = opts.fetchers?.fetchJup ?? fetchJupTokens;
  const t0 = Date.now();
  if (!unique.length) return { quotes, failed: false, rateLimited: false, latencyMs: 0 };
  let dexOk = false;
  let rateLimited = false;
  try {
    const pairs = await fetchDs(unique, {
      priority: opts.fresh ? 4 : 9,
      timeoutMs: 2_500,
      cacheMs: opts.fresh ? 0 : 30_000,
    });
    dexOk = true;
    for (const mint of unique) {
      const mine = pairs.filter((pair) => pair.baseToken?.address === mint);
      if (!mine.length) {
        quotes.set(mint, { mint, priceUsd: null, liquidityUsd: null, marketCap: null, source: "dexscreener", poolGone: true });
        continue;
      }
      const best = mine.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
      quotes.set(mint, {
        mint,
        priceUsd: Number(best.priceUsd) || null,
        liquidityUsd: best.liquidity?.usd ?? null,
        marketCap: best.marketCap ?? best.fdv ?? null,
        source: "dexscreener",
        poolGone: false,
      });
    }
  } catch (err) {
    dexOk = false;
    rateLimited = err instanceof HttpError && err.status === 429;
  }

  const missingPrice = unique.filter((mint) => quotes.get(mint)?.priceUsd == null);
  if (missingPrice.length) {
    try {
      const rows = await cachedJupiter(missingPrice, PRICE_CACHE_MS, fetchJup);
      for (const mint of missingPrice) {
        const row = rows.get(mint);
        if (!row?.priceUsd) continue;
        const prev = quotes.get(mint);
        quotes.set(mint, {
          mint,
          priceUsd: row.priceUsd,
          liquidityUsd: prev?.liquidityUsd ?? row.liquidityUsd,
          marketCap: prev?.marketCap ?? row.marketCap,
          source: "jupiter",
          poolGone: false,
        });
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 429) rateLimited = true;
      // A missing DEX pair is not proof of a dead pool if the independent Jupiter check failed.
      for (const mint of missingPrice) {
        const previous = quotes.get(mint);
        if (previous?.poolGone) previous.poolGone = false;
      }
      if (!dexOk) return { quotes, failed: true, rateLimited, latencyMs: Date.now() - t0 };
    }
  }

  const missingLiq = unique.filter((mint) => {
    const quote = quotes.get(mint);
    if (!quote || quote.priceUsd == null || quote.liquidityUsd != null) return false;
    const hint = opts.liquidityHints?.get(mint);
    return hint == null;
  });
  if (missingLiq.length) {
    try {
      const rows = await cachedJupiter(missingLiq, LIQ_CACHE_MS, fetchJup);
      for (const mint of missingLiq) {
        const quote = quotes.get(mint);
        const row = rows.get(mint);
        if (!quote || row?.liquidityUsd == null) continue;
        quote.liquidityUsd = row.liquidityUsd;
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 429) rateLimited = true;
    }
  }

  return { quotes, failed: !dexOk && quotes.size === 0, rateLimited, latencyMs: Date.now() - t0 };
}
