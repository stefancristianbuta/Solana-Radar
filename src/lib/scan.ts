import { fetchTokenPairs, fetchTokens as fetchDsTokens, type DsPair } from "./sources/dexscreener";
import { fetchTokens as fetchJupTokens } from "./sources/jupiter";
import { fetchReport, type RugReport } from "./sources/rugcheck";
import { mergeToken } from "./merge";
import { refreshScoreAndRisk } from "./rescore";
import { evaluateQuality } from "./quality";
import { telegramEligible } from "./rug";
import { isEarlyCoin } from "./history";
import { fetchJson } from "./http";
import type { TokenDetailPayload } from "./types";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TOKEN_PROGRAMS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
const SCAN_TIMEOUT_MS = 3_500;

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

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function pairBaseMint(address: string): Promise<string | null> {
  try {
    const data = await fetchJson<{ pair?: { baseToken?: { address?: string } }; pairs?: { baseToken?: { address?: string } }[] }>(
      "dexscreener",
      `https://api.dexscreener.com/latest/dex/pairs/solana/${address}`,
      { timeoutMs: SCAN_TIMEOUT_MS, priority: 20 },
    );
    return data.pair?.baseToken?.address || data.pairs?.[0]?.baseToken?.address || null;
  } catch {
    return null;
  }
}

async function accountIsMint(address: string): Promise<boolean | null> {
  try {
    const data = await fetchJson<{ result?: { value?: { owner?: string } | null } }>("solana", "https://api.mainnet-beta.solana.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "scan",
        method: "getAccountInfo",
        params: [address, { encoding: "jsonParsed" }],
      }),
      timeoutMs: SCAN_TIMEOUT_MS,
      priority: 20,
    });
    const owner = data.result?.value?.owner;
    if (!owner) return null;
    return TOKEN_PROGRAMS.has(owner);
  } catch {
    return null;
  }
}

export async function resolveMint(input: string): Promise<string | null> {
  const candidate = extractMint(input);
  if (!candidate) return null;

  const [pairs, fromPair] = await Promise.all([
    withTimeout(fetchTokenPairs(candidate, { priority: 20, timeoutMs: SCAN_TIMEOUT_MS }).catch(() => [] as DsPair[]), SCAN_TIMEOUT_MS).then((rows) => rows ?? []),
    pairBaseMint(candidate),
  ]);
  if (pairs.some((pair) => pair.baseToken?.address === candidate)) return candidate;
  if (fromPair && BASE58.test(fromPair) && fromPair !== candidate) return fromPair;

  const mintAccount = await accountIsMint(candidate);
  if (mintAccount) return candidate;
  if (mintAccount === false) {
    const gtMint = await geckoPoolMint(candidate);
    if (gtMint) return gtMint;
    if (pairs[0]?.baseToken?.address) return pairs[0].baseToken.address;
    return null;
  }
  if (pairs[0]?.baseToken?.address) return pairs[0].baseToken.address;
  return candidate;
}

async function geckoPoolMint(address: string): Promise<string | null> {
  try {
    const data = await fetchJson<{ data?: { relationships?: { base_token?: { data?: { id?: string } } } } }>(
      "geckoterminal",
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${address}`,
      { timeoutMs: SCAN_TIMEOUT_MS, priority: 20, headers: { Accept: "application/json" } },
    );
    const id = data.data?.relationships?.base_token?.data?.id;
    const mint = id?.includes("_") ? id.split("_").slice(1).join("_") : id;
    return mint && BASE58.test(mint) ? mint : null;
  } catch {
    return null;
  }
}

export interface ScanResult extends TokenDetailPayload {
  mint: string;
  filterReasons: string[];
  wouldAlert: boolean;
  early: boolean;
  late: boolean;
  pending?: string[];
}

function resultFromToken(mint: string, token: ScanResult["token"], chartUrl: string): ScanResult {
  const decision = evaluateQuality(token, { stay: false });
  return {
    mint,
    token,
    chartUrl,
    filterReasons: decision.reasons,
    wouldAlert:
      Boolean(token.safety.sources.includes("rugcheck")) &&
      telegramEligible(token) &&
      isEarlyCoin(token) &&
      (token.ageMs == null || token.ageMs <= Number(process.env.TELEGRAM_MAX_AGE_H || 6) * 3_600_000),
    early: isEarlyCoin(token) && (token.ageMs == null || token.ageMs <= 2 * 3_600_000),
    late: !isEarlyCoin(token),
  };
}

export async function scanMint(mint: string): Promise<ScanResult | { error: string; status: number }> {
  if (!isSolanaMint(mint)) return { error: "Not a Solana mint", status: 400 };

  const { getCachedToken } = await import("./feed");
  const cached = getCachedToken(mint);
  if (cached?.token?.safety?.sources?.includes("rugcheck")) {
    return resultFromToken(mint, cached.token, cached.chartUrl);
  }

  const pending: string[] = [];
  const [pairsResult, dsResult, jupResult, rugResult] = await Promise.allSettled([
    withTimeout(fetchTokenPairs(mint, { priority: 20, timeoutMs: SCAN_TIMEOUT_MS }), SCAN_TIMEOUT_MS),
    withTimeout(fetchDsTokens([mint], { priority: 20, timeoutMs: SCAN_TIMEOUT_MS }), SCAN_TIMEOUT_MS),
    withTimeout(fetchJupTokens([mint], { priority: 12, timeoutMs: SCAN_TIMEOUT_MS }), SCAN_TIMEOUT_MS),
    withTimeout(fetchReport(mint, { priority: 20, timeoutMs: SCAN_TIMEOUT_MS }), SCAN_TIMEOUT_MS),
  ]);

  const pairs = pairsResult.status === "fulfilled" ? pairsResult.value ?? [] : [];
  const dsPairs = dsResult.status === "fulfilled" ? dsResult.value ?? [] : [];
  const jupRows = jupResult.status === "fulfilled" ? jupResult.value ?? [] : [];
  const rug = rugResult.status === "fulfilled" ? rugResult.value : null;
  if (pairsResult.status !== "fulfilled" || pairsResult.value == null) pending.push("dexscreener");
  if (jupResult.status !== "fulfilled" || jupResult.value == null) pending.push("jupiter");
  if (rugResult.status !== "fulfilled" || rugResult.value == null) pending.push("rugcheck");

  const allPairs = [...pairs, ...dsPairs];
  const merged = mergeToken({
    mint,
    dsPairs: allPairs,
    jup: jupRows[0] ?? null,
    rug: rug as RugReport | null,
  });

  if (!merged) {
    if (pending.length) return { error: "Scan sources timed out", status: 504 };
    if (!allPairs.length && !jupRows.length) return { error: "No pairs yet", status: 404 };
    return { error: "Unknown token", status: 404 };
  }

  const token = refreshScoreAndRisk(merged);
  return {
    ...resultFromToken(
      mint,
      token,
      `https://dexscreener.com/solana/${token.pairAddress}?embed=1&theme=dark&trades=0&info=0&tabs=0&chartLeftToolbar=0&chartTheme=dark&chartStyle=1&chartType=usd&interval=15`,
    ),
    pending: pending.length ? pending : undefined,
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
