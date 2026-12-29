import { cached } from "../cache";
import { fetchJson } from "../http";

export interface CarbiumToken {
  mint: string;
  symbol?: string;
  name?: string;
  logo_url?: string | null;
  logo_status?: string;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  metaplex_uri?: string | null;
  description?: string | null;
  external_url?: string | null;
}

export interface MetaplexJson {
  name?: string;
  symbol?: string;
  description?: string;
  image?: string;
  external_url?: string;
  extensions?: Record<string, string>;
}

export async function fetchCarbium(mint: string): Promise<CarbiumToken | null> {
  try {
    return await cached("carbium", `carb:${mint}`, 300_000, async () =>
      fetchJson<CarbiumToken>("carbium", `https://tokens.carbium.io/tokens/${mint}`, { timeoutMs: 6_000 }),
    );
  } catch {
    return null;
  }
}

export async function fetchMetaplex(uri: string): Promise<MetaplexJson | null> {
  if (!uri || !/^https?:\/\//i.test(uri)) return null;
  try {
    return await cached("metaplex", `meta:${uri}`, 300_000, async () =>
      fetchJson<MetaplexJson>("metaplex", uri, { timeoutMs: 8_000 }),
    );
  } catch {
    return null;
  }
}
