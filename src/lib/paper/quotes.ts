import { fetchTokens as fetchDsTokens } from "../sources/dexscreener";
import { fetchTokens as fetchJupTokens } from "../sources/jupiter";

export interface PositionQuoteFetch {
  mint: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  source: string;
  poolGone: boolean;
}

export async function fetchPositionQuotes(mints: string[]): Promise<{ quotes: Map<string, PositionQuoteFetch>; failed: boolean }> {
  const unique = [...new Set(mints.filter(Boolean))];
  const quotes = new Map<string, PositionQuoteFetch>();
  if (!unique.length) return { quotes, failed: false };
  let dexOk = false;
  try {
    const pairs = await fetchDsTokens(unique, { priority: 8, timeoutMs: 3_500 });
    dexOk = true;
    for (const mint of unique) {
      const mine = pairs.filter((pair) => pair.baseToken?.address === mint);
      if (!mine.length) {
        quotes.set(mint, { mint, priceUsd: null, liquidityUsd: null, source: "dexscreener", poolGone: true });
        continue;
      }
      const best = mine.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
      quotes.set(mint, {
        mint,
        priceUsd: Number(best.priceUsd) || null,
        liquidityUsd: best.liquidity?.usd ?? null,
        source: "dexscreener",
        poolGone: false,
      });
    }
  } catch {
    dexOk = false;
  }

  const missing = unique.filter((mint) => !quotes.has(mint) || quotes.get(mint)?.priceUsd == null);
  if (missing.length) {
    try {
      const rows = await fetchJupTokens(missing, { priority: 8, timeoutMs: 3_500 });
      for (const row of rows) {
        if (!row.id || quotes.get(row.id)?.priceUsd) continue;
        quotes.set(row.id, {
          mint: row.id,
          priceUsd: row.usdPrice ?? null,
          liquidityUsd: row.liquidity ?? null,
          source: "jupiter",
          poolGone: false,
        });
      }
    } catch {
      if (!dexOk) return { quotes, failed: true };
    }
  }
  return { quotes, failed: !dexOk && quotes.size === 0 };
}
