import { cached } from "../cache";
import { fetchJson, num } from "../http";

export interface HeliusMintInfo {
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  top10HolderPct: number | null;
  holders: { address: string; pct: number }[];
}

export async function fetchHelius(mint: string): Promise<HeliusMintInfo | null> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) return null;
  try {
    return await cached("helius", `helius:${mint}`, 120_000, async () => {
      const url = `https://mainnet.helius-rpc.com/?api-key=${key}`;
      const mintRes = await fetchJson<{
        result?: { value?: { data?: { parsed?: { info?: { mintAuthority?: string | null; freezeAuthority?: string | null; supply?: string; decimals?: number } } } } };
      }>("helius", url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "mint",
          method: "getAccountInfo",
          params: [mint, { encoding: "jsonParsed" }],
        }),
      });
      const info = mintRes.result?.value?.data?.parsed?.info;
      const largest = await fetchJson<{
        result?: { value?: { address: string; uiAmount?: number; amount?: string }[] };
      }>("helius", url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "largest",
          method: "getTokenLargestAccounts",
          params: [mint],
        }),
      });
      const supply = num(info?.supply);
      const decimals = info?.decimals ?? 0;
      const denom = supply != null ? supply / 10 ** decimals : null;
      const holders = (largest.result?.value ?? []).slice(0, 10).map((h) => {
        const amt = h.uiAmount ?? (h.amount && denom ? Number(h.amount) / 10 ** decimals : 0);
        const pct = denom && denom > 0 ? (amt / denom) * 100 : 0;
        return { address: h.address, pct };
      });
      const top10 = holders.length ? holders.reduce((s, h) => s + h.pct, 0) : null;
      return {
        mintAuthorityRevoked: info ? info.mintAuthority == null : null,
        freezeAuthorityRevoked: info ? info.freezeAuthority == null : null,
        top10HolderPct: top10,
        holders,
      };
    });
  } catch {
    return null;
  }
}

export interface BirdeyeOverview {
  holder?: number;
  marketCap?: number;
  liquidity?: number;
  v24hUSD?: number;
}

export async function fetchBirdeye(mint: string): Promise<BirdeyeOverview | null> {
  const key = process.env.BIRDEYE_API_KEY;
  if (!key) return null;
  try {
    return await cached("birdeye", `be:${mint}`, 60_000, async () => {
      const data = await fetchJson<{ data?: BirdeyeOverview }>(
        "birdeye",
        `https://public-api.birdeye.so/defi/token_overview?address=${mint}`,
        { headers: { "X-API-KEY": key, "x-chain": "solana" } },
      );
      return data.data ?? null;
    });
  } catch {
    return null;
  }
}
