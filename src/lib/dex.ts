const LABELS: Record<string, string> = {
  pumpfun: "pump.fun",
  "pump-fun": "pump.fun",
  pumpswap: "PumpSwap",
  pump_fun_amm: "PumpSwap",
  raydium: "Raydium",
  "raydium-clmm": "Raydium CLMM",
  "raydium-launchlab": "LaunchLab",
  meteora: "Meteora",
  "meteora-dbc": "Meteora DBC",
  meteoradbc: "Meteora DBC",
  "meteora-damm-v2": "Meteora DAMM",
  "meteora-dlmm": "Meteora DLMM",
  orca: "Orca",
  "pump.fun": "pump.fun",
};

export const TARGET_DEX = new Set([
  "pumpfun",
  "pump-fun",
  "pumpswap",
  "pump_fun_amm",
  "raydium",
  "raydium-clmm",
  "raydium-launchlab",
  "meteora",
  "meteora-dbc",
  "meteora-damm-v2",
  "meteora-dlmm",
  "orca",
]);

export function dexLabel(id: string | null | undefined): string {
  if (!id) return "DEX";
  return LABELS[id] ?? id;
}

export function isTargetDex(id: string | null | undefined): boolean {
  if (!id) return false;
  return TARGET_DEX.has(id) || id.includes("meteora") || id.includes("raydium") || id.includes("pump");
}

const QUOTES = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export function isQuoteMint(mint: string): boolean {
  return QUOTES.has(mint);
}
