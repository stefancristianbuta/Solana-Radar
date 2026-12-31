import { fetchTokens } from "../sources/dexscreener";
import type { RadarToken } from "../types";

const SOL_MINT = "So11111111111111111111111111111111111111112";

const g = globalThis as typeof globalThis & { __radarSolUsd?: { at: number; price: number } };

export async function solUsdPrice(): Promise<number | null> {
  const cached = g.__radarSolUsd;
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.price;
  try {
    const pairs = await fetchTokens([SOL_MINT], { priority: 3, timeoutMs: 3_500 });
    const best = pairs
      .filter((pair) => (pair.liquidity?.usd ?? 0) >= 10_000)
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
    const price = Number(best?.priceUsd);
    if (!Number.isFinite(price) || price <= 0) return cached?.price ?? null;
    g.__radarSolUsd = { at: Date.now(), price };
    return price;
  } catch {
    return cached?.price ?? null;
  }
}

export function absurdPaperMultiple(priceUsd: number, entryPriceUsd?: number | null): boolean {
  if (entryPriceUsd == null || entryPriceUsd <= 0) return false;
  const multiple = priceUsd / entryPriceUsd;
  return multiple > 50 || multiple < 1 / 50;
}

export function sanePaperPrice(
  priceUsd: number | null | undefined,
  liquidityUsd: number | null | undefined,
  entryPriceUsd?: number | null,
): number | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  if (liquidityUsd == null) {
    return absurdPaperMultiple(priceUsd, entryPriceUsd) ? null : priceUsd;
  }
  if (liquidityUsd < 500) return null;
  if (absurdPaperMultiple(priceUsd, entryPriceUsd) && liquidityUsd < 5_000) return null;
  return priceUsd;
}

export function fillPaperLiquidity(
  quoteLiq: number | null | undefined,
  feedLiq: number | null | undefined,
  lastLiq: number | null | undefined,
): number | null {
  if (quoteLiq != null && Number.isFinite(quoteLiq)) return quoteLiq;
  if (feedLiq != null && Number.isFinite(feedLiq)) return feedLiq;
  if (lastLiq != null && Number.isFinite(lastLiq)) return lastLiq;
  return null;
}

export function rugCollapsed(token: Pick<RadarToken, "liquidityUsd" | "safety">, entryLiq: number | null): boolean {
  const liq = token.liquidityUsd ?? 0;
  if (token.safety?.rugged) return true;
  if (liq < 500) return true;
  if (entryLiq != null && entryLiq >= 2_000 && liq < entryLiq * 0.2 && liq < 2_000) return true;
  return false;
}
