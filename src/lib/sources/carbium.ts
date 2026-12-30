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

export async function fetchCarbium(mint: string): Promise<CarbiumToken | null> {
  try {
    return await cached("carbium", `carb:${mint}`, 6 * 60 * 60_000, async () =>
      fetchJson<CarbiumToken>("carbium", `https://tokens.carbium.io/tokens/${mint}`, {
        timeoutMs: 2_500,
        quietAbort: true,
      }),
    );
  } catch {
    return null;
  }
}
