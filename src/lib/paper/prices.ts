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

export function sanePaperPrice(
  priceUsd: number | null | undefined,
  liquidityUsd: number | null | undefined,
  entryPriceUsd?: number | null,
): number | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const liq = liquidityUsd ?? 0;
  if (liq < 500) return null;
  if (entryPriceUsd != null && entryPriceUsd > 0) {
    const multiple = priceUsd / entryPriceUsd;
    if ((multiple > 50 || multiple < 1 / 50) && liq < 5_000) return null;
  }
  return priceUsd;
}

export function rugCollapsed(token: Pick<RadarToken, "liquidityUsd" | "safety">, entryLiq: number | null): boolean {
  const liq = token.liquidityUsd ?? 0;
  if (token.safety?.rugged) return true;
  if (liq < 500) return true;
  if (entryLiq != null && entryLiq >= 2_000 && liq < entryLiq * 0.2 && liq < 2_000) return true;
  return false;
}
