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

export { dexCallsLastMinute };

export async function fetchPositionQuotes(
  mints: string[],
  opts: { fresh?: boolean } = {},
): Promise<{ quotes: Map<string, PositionQuoteFetch>; failed: boolean; rateLimited: boolean; latencyMs: number }> {
  const unique = [...new Set(mints.filter(Boolean))];
  const quotes = new Map<string, PositionQuoteFetch>();
  const t0 = Date.now();
  if (!unique.length) return { quotes, failed: false, rateLimited: false, latencyMs: 0 };
  let dexOk = false;
  let rateLimited = false;
  try {
    const pairs = await fetchDsTokens(unique, {
      priority: 9,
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

  const missing = unique.filter((mint) => {
    const quote = quotes.get(mint);
    return !quote || quote.priceUsd == null || quote.liquidityUsd == null;
  });
  if (missing.length) {
    try {
      const rows = await fetchJupTokens(missing, { priority: 9, timeoutMs: 2_500 });
      for (const row of rows) {
        if (!row.id) continue;
        const prev = quotes.get(row.id);
        if (prev?.priceUsd != null && prev.liquidityUsd != null) continue;
        quotes.set(row.id, {
          mint: row.id,
          priceUsd: prev?.priceUsd ?? row.usdPrice ?? null,
          liquidityUsd: prev?.liquidityUsd ?? row.liquidity ?? null,
          marketCap: prev?.marketCap ?? row.mcap ?? null,
          source: prev?.priceUsd != null ? prev.source : "jupiter",
          poolGone: false,
        });
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 429) rateLimited = true;
      if (!dexOk) return { quotes, failed: true, rateLimited, latencyMs: Date.now() - t0 };
    }
  }
  return { quotes, failed: !dexOk && quotes.size === 0, rateLimited, latencyMs: Date.now() - t0 };
}
