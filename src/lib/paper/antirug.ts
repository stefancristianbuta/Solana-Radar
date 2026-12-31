import { applyFullSafety, getFullSafety } from "../safetyCache";
import { fetchReportFresh, type RugFreshSnap } from "../sources/rugcheck";
import type { RadarToken, TopHolder } from "../types";
import { fetchPositionQuotes } from "./quotes";
import type { StrategyId } from "./strategies";

export const ANTIRUG_THRESHOLDS = {
  lpLockedMinPct: 80,
  devHoldMaxPct: 10,
  top10MaxPct: 45,
  deskTop10MaxPct: 40,
  top1MaxPct: 25,
  thinLiqMcapRatio: 0.04,
  flashDropPct: 15,
  flashWindowMinMs: 10_000,
  flashWindowMaxMs: 30_000,
  freshReportTtlMs: 90_000,
} as const;

const DANGER_RISK =
  /lp unlocked|single holder ownership|top 10 holders high ownership|top 10 high ownership|high ownership|low liquidity/i;

const RING_MAX_SAMPLES = 32;
const RING_MAX_POSITIONS = 64;

interface RingSample {
  t: number;
  price: number;
  liq: number | null;
}

const ringGlobal = globalThis as typeof globalThis & {
  __radarPaperProtectiveRings?: Map<string, RingSample[]>;
};

function rings(): Map<string, RingSample[]> {
  if (!ringGlobal.__radarPaperProtectiveRings) ringGlobal.__radarPaperProtectiveRings = new Map();
  return ringGlobal.__radarPaperProtectiveRings;
}

export function isPumpFunCoin(token: Pick<RadarToken, "launchPlatform" | "address">): boolean {
  const platform = (token.launchPlatform ?? "").trim().toLowerCase();
  return platform === "pump.fun" || token.address.toLowerCase().endsWith("pump");
}

export function cloneRadarToken(token: RadarToken): RadarToken {
  return {
    ...token,
    topHolders: (token.topHolders ?? []).map((holder) => ({ ...holder })),
    sources: [...(token.sources ?? [])],
    badges: (token.badges ?? []).map((badge) => ({ ...badge })),
    tags: (token.tags ?? []).map((tag) => ({ ...tag })),
    poolAccounts: [...(token.poolAccounts ?? [])],
    pools: (token.pools ?? []).map((pool) => ({ ...pool })),
    fieldSources: { ...token.fieldSources },
    safety: {
      ...token.safety,
      sources: [...(token.safety.sources ?? [])],
      risks: (token.safety.risks ?? []).map((risk) => ({ ...risk })),
      creatorFlags: [...(token.safety.creatorFlags ?? [])],
      unsafeReasons: [...(token.safety.unsafeReasons ?? [])],
    },
  };
}

export function hydrateFromSafetyCache(token: RadarToken): RadarToken {
  const snap = getFullSafety(token.address);
  if (snap) applyFullSafety(token, snap);
  return token;
}

export function copyWithSafetyCache(token: RadarToken): RadarToken {
  return hydrateFromSafetyCache(cloneRadarToken(token));
}

export function applyFreshSnap(token: RadarToken, snap: RugFreshSnap): RadarToken {
  token.safety = {
    ...token.safety,
    sources: token.safety.sources.includes("rugcheck") ? token.safety.sources : [...token.safety.sources, "rugcheck"],
    creator: snap.creator ?? token.safety.creator,
    creatorBalancePct: snap.creatorBalancePct ?? token.safety.creatorBalancePct,
    lpLockedPct: snap.lpLockedPct ?? token.safety.lpLockedPct,
    lpLockedOrBurned:
      (snap.lpLockedPct ?? token.safety.lpLockedPct) == null
        ? token.safety.lpLockedOrBurned
        : (snap.lpLockedPct ?? token.safety.lpLockedPct)! >= 80,
    top10HolderPct: snap.top10HolderPct ?? token.safety.top10HolderPct,
    top1HolderPct: snap.top1HolderPct ?? token.safety.top1HolderPct,
    totalHolders: snap.totalHolders ?? token.safety.totalHolders,
    rugged: snap.rugged ?? token.safety.rugged,
    risks: snap.risks.length ? snap.risks : token.safety.risks,
    mintAuthorityRevoked: snap.mintAuthorityRevoked ?? token.safety.mintAuthorityRevoked,
    freezeAuthorityRevoked: snap.freezeAuthorityRevoked ?? token.safety.freezeAuthorityRevoked,
    graphInsidersDetected: snap.graphInsidersDetected ?? token.safety.graphInsidersDetected,
    insiderNetworkCount: snap.insiderNetworkCount ?? token.safety.insiderNetworkCount,
    riskScore: snap.riskScore ?? token.safety.riskScore,
  };
  if (snap.topHolders.length) token.topHolders = snap.topHolders;
  if (snap.totalHolders != null) token.holdersCount = snap.totalHolders;
  if (snap.creator) token.creator = token.creator || snap.creator;
  if (snap.launchpad && !token.launchPlatform) token.launchPlatform = snap.launchpad;
  if (snap.poolAccounts?.length) {
    token.poolAccounts = [...new Set([...(token.poolAccounts ?? []), ...snap.poolAccounts])];
  }
  return token;
}

export function poolAccountSet(token: RadarToken): Set<string> {
  const out = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (value) out.add(value);
  };
  add(token.pairAddress);
  for (const pool of token.pools ?? []) add(pool.pairAddress);
  for (const account of token.poolAccounts ?? []) add(account);
  return out;
}

export function circulatingHolders(token: RadarToken): TopHolder[] {
  const pools = poolAccountSet(token);
  return (token.topHolders ?? []).filter((holder) => !pools.has(holder.address) && !(holder.owner && pools.has(holder.owner)));
}

export function hasRugcheckDanger(token: RadarToken): boolean {
  return (token.safety.risks ?? []).some((risk) => {
    const text = `${risk.name} ${risk.description ?? ""}`;
    if (!DANGER_RISK.test(text)) return false;
    return (risk.level || "").toLowerCase() === "danger";
  });
}

function poolHolderRows(token: RadarToken): TopHolder[] {
  const pools = poolAccountSet(token);
  return (token.topHolders ?? []).filter((holder) => pools.has(holder.address) || Boolean(holder.owner && pools.has(holder.owner)));
}

export function top10Of(token: RadarToken): number | null {
  const holders = circulatingHolders(token);
  const listed = holders.length ? holders.slice(0, 10).reduce((sum, holder) => sum + holder.pct, 0) : null;
  const aggregate = token.safety.top10HolderPct;
  if (aggregate == null) return listed;
  // RugCheck's aggregate can include LP/pool accounts. Remove known pool shares before comparing.
  const poolPct = poolHolderRows(token).reduce((sum, holder) => sum + holder.pct, 0);
  const adjustedAggregate = Math.max(0, aggregate - poolPct);
  return listed == null ? adjustedAggregate : Math.max(listed, adjustedAggregate);
}

export function top1Of(token: RadarToken): number | null {
  const holders = circulatingHolders(token);
  const listed = holders.length ? Math.max(...holders.map((holder) => holder.pct)) : null;
  const aggregate = token.safety.top1HolderPct;
  if (aggregate == null) return listed;
  const poolMax = Math.max(0, ...poolHolderRows(token).map((holder) => holder.pct));
  // If RugCheck's top holder is a known pool account and no circulating holder is listed,
  // keep this field unknown so fail-closed strategies can reject the incomplete snapshot.
  if (poolMax > 0 && aggregate <= poolMax + 0.5) return listed;
  return listed == null ? aggregate : Math.max(listed, aggregate);
}

export function antiRugRejectReason(id: StrategyId, token: RadarToken, burned?: Set<string>): string | null {
  if (id === "baseline") return null;
  if (token.creator && burned?.has(token.creator)) return "burned_dev";
  if (token.safety.jupiterSus === true) return "jupiter_sus";
  if (hasRugcheckDanger(token)) return "rugcheck_danger";
  if (!isPumpFunCoin(token)) {
    const lp = token.safety.lpLockedPct;
    if (lp == null || lp < ANTIRUG_THRESHOLDS.lpLockedMinPct) return "lp_unlocked";
  }
  if (token.safety.creatorBalancePct != null && token.safety.creatorBalancePct > ANTIRUG_THRESHOLDS.devHoldMaxPct) {
    return "dev_hold";
  }
  const top10Max = id === "desk" ? ANTIRUG_THRESHOLDS.deskTop10MaxPct : ANTIRUG_THRESHOLDS.top10MaxPct;
  const top10 = top10Of(token);
  const top1 = top1Of(token);
  if ((top10 != null && top10 > top10Max) || (top1 != null && top1 > ANTIRUG_THRESHOLDS.top1MaxPct)) {
    return "top_holder_concentration";
  }
  const mcap = token.marketCap ?? token.fdv;
  if (token.liquidityUsd != null && mcap != null && mcap > 0 && token.liquidityUsd / mcap < ANTIRUG_THRESHOLDS.thinLiqMcapRatio) {
    return "thin_liquidity_ratio";
  }
  return null;
}

export function deskFailClosedReason(token: RadarToken): string | null {
  if (!token.safety.sources.includes("rugcheck")) return "missing_rug_report";
  if (token.safety.creatorBalancePct == null) return "missing_dev_hold";
  if (top10Of(token) == null) return "missing_top10";
  if (token.holdersCount == null && token.safety.totalHolders == null) return "missing_holders";
  return null;
}

export async function preEntryAntiRugCheck(
  token: RadarToken,
  id: StrategyId,
  burned?: Set<string>,
): Promise<{ reason: string | null; view: RadarToken }> {
  const view = copyWithSafetyCache(token);
  if (id === "baseline") return { reason: null, view };
  const snap = await fetchReportFresh(view.address, { priority: 12, timeoutMs: 8_000 });
  if (!snap) return { reason: "missing_rug_report", view };
  applyFreshSnap(view, snap);
  try {
    const fetched = await fetchPositionQuotes([view.address], { fresh: true });
    const quote = fetched.quotes.get(view.address);
    // Never enter using cached candidate price/liquidity when the fresh market check failed.
    if (!quote || quote.priceUsd == null || quote.liquidityUsd == null) {
      return { reason: "missing_data", view };
    }
    view.priceUsd = quote.priceUsd;
    view.liquidityUsd = quote.liquidityUsd;
    if (quote.marketCap != null) view.marketCap = quote.marketCap;
  } catch {
    return { reason: "missing_data", view };
  }
  if (id === "desk") {
    const missing = deskFailClosedReason(view);
    if (missing) return { reason: missing, view };
  }
  return { reason: antiRugRejectReason(id, view, burned), view };
}

export function noteProtectiveSample(positionId: string, price: number, liq: number | null, now = Date.now()): void {
  const store = rings();
  const prev = store.get(positionId) ?? [];
  prev.push({ t: now, price, liq });
  const cutoff = now - ANTIRUG_THRESHOLDS.flashWindowMaxMs;
  const trimmed = prev.filter((sample) => sample.t >= cutoff).slice(-RING_MAX_SAMPLES);
  store.delete(positionId);
  store.set(positionId, trimmed);
  if (store.size > RING_MAX_POSITIONS) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
}

export function protectiveExitReason(positionId: string, now = Date.now()): "flash_crash" | "fast_liquidity_drain" | null {
  const samples = rings().get(positionId);
  if (!samples || samples.length < 2) return null;
  const newest = samples[samples.length - 1];
  const oldest = samples[0];
  if (now - oldest.t < ANTIRUG_THRESHOLDS.flashWindowMinMs) return null;
  const window = samples.filter((sample) => now - sample.t <= ANTIRUG_THRESHOLDS.flashWindowMaxMs);
  if (!window.length) return null;
  const peakPrice = Math.max(...window.map((sample) => sample.price));
  if (peakPrice > 0 && newest.price <= peakPrice * (1 - ANTIRUG_THRESHOLDS.flashDropPct / 100)) return "flash_crash";
  const liqSamples = window.filter((sample) => sample.liq != null && sample.liq > 0);
  if (liqSamples.length >= 2 && newest.liq != null && newest.liq > 0) {
    const peakLiq = Math.max(...liqSamples.map((sample) => sample.liq as number));
    if (peakLiq > 0 && newest.liq <= peakLiq * (1 - ANTIRUG_THRESHOLDS.flashDropPct / 100)) return "fast_liquidity_drain";
  }
  return null;
}

export function clearProtectiveBuffer(positionId: string): void {
  rings().delete(positionId);
}

export function protectiveBufferCount(): number {
  return rings().size;
}
