import { cached } from "../cache";
import { fetchJson, num } from "../http";

export interface PumpCoin {
  mint: string;
  name?: string;
  symbol?: string;
  description?: string;
  image_uri?: string | null;
  twitter?: string | null;
  telegram?: string | null;
  website?: string | null;
  creator?: string | null;
  complete?: boolean;
  usd_market_cap?: number;
  market_cap_usd?: number;
  ath_market_cap?: number;
  created_timestamp?: number;
  pump_swap_pool?: string | null;
  pool_address?: string | null;
  volume_1h_usd?: number;
  volume_24h_usd?: number;
}

export async function fetchCurrentlyLive(): Promise<PumpCoin[]> {
  try {
    return await cached("pumpfun", "pump:live", 25_000, async () => {
      const data = await fetchJson<PumpCoin[]>(
        "pumpfun",
        "https://frontend-api-v3.pump.fun/coins/currently-live?limit=40&offset=0&includeNsfw=false",
        {
          headers: { Origin: "https://pump.fun", Referer: "https://pump.fun/" },
          items: (v) => (Array.isArray(v) ? v.length : 0),
          timeoutMs: 10_000,
        },
      );
      return Array.isArray(data) ? data : [];
    });
  } catch {
    return [];
  }
}

export function bondingProgress(coin: PumpCoin | undefined, graduated: boolean | null): number | null {
  if (!coin && graduated == null) return null;
  if (coin?.complete || graduated) return 100;
  const mc = num(coin?.usd_market_cap) ?? num(coin?.market_cap_usd);
  if (mc == null) return null;
  // pump.fun graduation is roughly ~$69k market cap historically; treat as a soft heuristic.
  return Math.max(0, Math.min(99, (mc / 69_000) * 100));
}
