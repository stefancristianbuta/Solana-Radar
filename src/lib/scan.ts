import { fetchTokenPairs, fetchTokens as fetchDsTokens, type DsPair } from "./sources/dexscreener";
import { fetchTokenInfo, fetchTokenPools, type GtDiscovered } from "./sources/geckoterminal";
import { fetchTokens as fetchJupTokens } from "./sources/jupiter";
import { fetchCurrentlyLive } from "./sources/pumpfun";
import { fetchReport, type RugReport } from "./sources/rugcheck";
import { fetchHelius } from "./sources/optional";
import { mergeToken } from "./merge";
import { refreshScoreAndRisk } from "./rescore";
import { evaluateQuality } from "./quality";
import { telegramEligible } from "./rug";
import { isEarlyCoin } from "./history";
import type { RadarToken, TokenDetailPayload } from "./types";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function extractMint(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (BASE58.test(raw)) return raw;
  const urlMatch = raw.match(/https?:\/\/[^\s]+/i);
  const text = urlMatch ? urlMatch[0] : raw;
  const fromQuery = text.match(/[?&](?:address|mint|token|ca)=([1-9A-HJ-NP-Za-km-z]{32,44})/i);
  if (fromQuery) return fromQuery[1];
  const parts = text.split(/[/?#&=]/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i].replace(/[^1-9A-HJ-NP-Za-km-z]/g, "");
    if (BASE58.test(part)) return part;
  }
  const embedded = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  return embedded?.[0] ?? null;
}

export function isSolanaMint(mint: string): boolean {
  return BASE58.test(mint);
}

export interface ScanResult extends TokenDetailPayload {
  mint: string;
  filterReasons: string[];
  wouldAlert: boolean;
  early: boolean;
  late: boolean;
}

export async function scanMint(mint: string): Promise<ScanResult | { error: string; status: number }> {
  if (!isSolanaMint(mint)) return { error: "Not a Solana mint", status: 400 };

  const [pairs, dsPairs, jupRows, rug, pumpLive, helius, gtInfo, gtPools] = await Promise.all([
    fetchTokenPairs(mint).catch(() => [] as DsPair[]),
    fetchDsTokens([mint]).catch(() => [] as DsPair[]),
    fetchJupTokens([mint]).catch(() => []),
    fetchReport(mint),
    fetchCurrentlyLive().catch(() => []),
    fetchHelius(mint),
    fetchTokenInfo(mint),
    fetchTokenPools(mint).catch(() => [] as GtDiscovered[]),
  ]);

  const allPairs = [...pairs, ...dsPairs];
  const pump = pumpLive.find((c) => c.mint === mint) ?? null;
  const merged = mergeToken({
    mint,
    dsPairs: allPairs,
    gt: gtPools[0] ?? null,
    gtInfo,
    gtPools,
    jup: jupRows[0] ?? null,
    pump,
    rug: rug as RugReport | null,
    helius,
  });

  if (!merged) {
    if (!allPairs.length && !jupRows.length && !pump && !gtPools.length) {
      return { error: "No pairs yet", status: 404 };
    }
    return { error: "Unknown token", status: 404 };
  }

  const token = refreshScoreAndRisk(merged);
  const decision = evaluateQuality(token, { stay: false });
  const early = isEarlyCoin(token) && (token.ageMs == null || token.ageMs <= 2 * 3_600_000);
  const late = !isEarlyCoin(token);
  const wouldAlert =
    Boolean(token.safety.sources.includes("rugcheck")) &&
    telegramEligible(token) &&
    isEarlyCoin(token) &&
    (token.ageMs == null || token.ageMs <= Number(process.env.TELEGRAM_MAX_AGE_H || 6) * 3_600_000);

  return {
    mint,
    token,
    chartUrl: `https://dexscreener.com/solana/${token.pairAddress}?embed=1&theme=dark&trades=0&info=0&tabs=0&chartLeftToolbar=0&chartTheme=dark&chartStyle=1&chartType=usd&interval=15`,
    filterReasons: decision.reasons,
    wouldAlert,
    early,
    late,
  };
}

export function scanSummary(result: ScanResult): string {
  const token = result.token;
  const flags = [
    ...(token.tags ?? []).filter((t) => t.tone === "good").map((t) => t.label),
    ...(token.rugReasons ?? []).slice(0, 3),
    ...result.filterReasons.slice(0, 3),
  ];
  return [
    `<b>${token.symbol}</b> scan`,
    `Organic <b>${token.score}</b> · Rug <b>${token.rugRisk}</b>`,
    result.wouldAlert ? "Would alert" : "Would not alert",
    flags.length ? flags.join(" · ") : "No major flags",
    `<code>${token.address}</code>`,
  ].join("\n");
}

export type { RadarToken };
