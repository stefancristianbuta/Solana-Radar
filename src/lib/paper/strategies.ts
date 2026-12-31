import { isEarlyCoin } from "../history";
import type { RadarToken, WindowStats } from "../types";
import { antiRugRejectReason, circulatingHolders, copyWithSafetyCache, deskFailClosedReason, isPumpFunCoin, top10Of } from "./antirug";
import type { PaperConfig } from "./config";

export type StrategyId = "baseline" | "safe" | "safe_65" | "momentum" | "survivor" | "organic" | "desk";

export interface StrategyDef {
  id: StrategyId;
  label: string;
  summary: string;
}

export const STRATEGIES: StrategyDef[] = [
  {
    id: "baseline",
    label: "Baseline",
    summary: "Control book. Buys coins that only clear the hard red-flag filter, at a smaller size.",
  },
  {
    id: "safe",
    label: "Safe",
    summary: "Score 70+, rug low or medium, liquidity at least $10k, top 10 holders under 25%.",
  },
  {
    id: "safe_65",
    label: "Safe 65",
    summary: "Same as Safe, with Organic Score at least 65.",
  },
  {
    id: "momentum",
    label: "Momentum",
    summary: "Confirmed buy pressure: 80% buys, volume at least 60% of market cap, 3x volume spike, age under 6h.",
  },
  {
    id: "survivor",
    label: "Survivor",
    summary: "Delayed entry. Coins about 6h or older, still liquid and trading, score 60+.",
  },
  {
    id: "organic",
    label: "Organic",
    summary: "Real-trader tape, not bot or wash flow, rug risk low or medium.",
  },
  {
    id: "desk",
    label: "Desk",
    summary: "Public desk rules on pump.fun coins aged 10-60 minutes. Missing dev hold, top 10, holders, or RugCheck report rejects the coin.",
  },
];

export function hardPaperFlags(token: RadarToken): string[] {
  const flags: string[] = [];
  const liq = token.liquidityUsd ?? 0;
  const badges = new Set((token.badges ?? []).map((badge) => badge.id));
  if (token.safety.rugged) flags.push("LP pulled");
  if (liq < 500) flags.push("Zero or dead liquidity");
  if (token.safety.mintAuthorityRevoked === false) flags.push("Mint authority active");
  if (token.safety.freezeAuthorityRevoked === false) flags.push("Freeze authority active");
  if (badges.has("dev-history") || token.safety.creatorFlags.some((flag) => /mint/i.test(flag))) {
    flags.push("Dev mint flag");
  }
  if (token.safety.lpLockedPct != null && token.safety.lpLockedPct < 5 && liq < 5_000) flags.push("LP pulled");
  return [...new Set(flags)];
}

function buyShare(window: WindowStats): number | null {
  const total = (window.buys ?? 0) + (window.sells ?? 0);
  if (total <= 0) return null;
  return window.buys / total;
}

function mcapOf(token: RadarToken): number {
  return token.marketCap ?? token.fdv ?? 0;
}

export function momentumConfirmed(token: RadarToken, cfg: PaperConfig): boolean {
  if (token.ageMs == null || token.ageMs < cfg.momentumMinAgeMs || token.ageMs > cfg.maxAgeMs) return false;
  const m5 = token.windows.m5;
  const h1 = token.windows.h1;
  const share = buyShare(m5.buys + m5.sells >= 4 ? m5 : h1);
  if (share == null || share < cfg.momentumBuyShare) return false;
  const mcap = mcapOf(token);
  if (mcap <= 0 || h1.volumeUsd / mcap < cfg.momentumVolMcap) return false;
  const baseline = h1.volumeUsd / 12;
  if (baseline <= 0 || m5.volumeUsd < baseline * cfg.momentumSpike) return false;
  return true;
}

export function strategyRejectReason(id: StrategyId, token: RadarToken, cfg: PaperConfig, burned?: Set<string>): string | null {
  const subject = id === "baseline" ? token : copyWithSafetyCache(token);
  const liq = subject.liquidityUsd ?? 0;
  if (subject.priceUsd == null || subject.priceUsd <= 0) return "missing_data";
  if (subject.liquidityUsd == null) return "missing_data";
  if (liq < 500) return "liquidity";
  if (subject.ageMs == null) return "missing_data";
  if (!isEarlyCoin(subject)) return "too_old";
  if (!subject.safety.sources.includes("rugcheck")) return id === "desk" ? "missing_rug_report" : "missing_data";
  if (subject.safety.mintAuthorityRevoked == null || subject.safety.freezeAuthorityRevoked == null) return "missing_data";
  const hard = hardPaperFlags(subject);
  if (hard.some((flag) => flag === "LP pulled" || flag === "Zero or dead liquidity")) return "liquidity";
  if (hard.length) return "risk";

  if (id === "baseline") return null;

  const anti = antiRugRejectReason(id, subject, burned);
  if (anti) return anti;

  if (id === "desk") return deskRejectReason(subject, cfg, burned);

  if (id === "safe" || id === "safe_65") {
    const minScore = id === "safe_65" ? cfg.safe65MinScore : cfg.safeMinScore;
    if (subject.score < minScore) return "score_too_low";
    if (subject.rugRisk !== "low" && subject.rugRisk !== "med") return "risk";
    if (liq < cfg.safeMinLiq) return "liquidity";
    const top10 = top10Of(subject);
    if (top10 == null || top10 >= cfg.safeMaxTop10) return "top10";
    if (subject.ageMs != null && subject.ageMs > cfg.maxAgeMs) return "too_old";
    return null;
  }

  if (id === "momentum") {
    if (subject.score < cfg.momentumMinScore) return "score_too_low";
    if (subject.ageMs == null) return "no_momentum_data";
    if (subject.ageMs < cfg.momentumMinAgeMs) return "too_young";
    if (subject.ageMs > cfg.maxAgeMs) return "too_old";
    const m5 = subject.windows.m5;
    const h1 = subject.windows.h1;
    const window = m5.buys + m5.sells >= 4 ? m5 : h1;
    const trades = (window.buys ?? 0) + (window.sells ?? 0);
    const mcap = mcapOf(subject);
    if (trades <= 0 || mcap <= 0 || h1.volumeUsd <= 0) return "no_momentum_data";
    if (!momentumConfirmed(subject, cfg)) return "momentum_below_threshold";
    return null;
  }

  if (id === "survivor") {
    if (subject.ageMs == null || subject.ageMs < cfg.survivorMinAgeMs) return "too_young";
    if (subject.score < cfg.survivorMinScore) return "score_too_low";
    if (liq < cfg.survivorMinLiq) return "liquidity";
    const stillTrading = (subject.windows.h1.volumeUsd ?? 0) > 0 || (subject.windows.m5.buys + subject.windows.m5.sells) > 0;
    if (!stillTrading) return "no_momentum_data";
    return null;
  }

  if (subject.rugRisk === "high") return "risk";
  if (!subject.heuristics.realTraderLike || subject.heuristics.botLike || subject.heuristics.washLike) return "risk";
  if (liq < 8_000) return "liquidity";
  if (subject.ageMs != null && subject.ageMs > cfg.maxAgeMs) return "too_old";
  return null;
}

export function deskUnavailableFields(token: RadarToken): string[] {
  const missing: string[] = [];
  const risks = token.safety.risks ?? [];
  const hasPriorRug = risks.some((risk) => /rug|creator history|prior/i.test(`${risk.name} ${risk.description ?? ""}`));
  const insiderPct = (token.topHolders ?? []).filter((holder) => holder.insider).reduce((sum, holder) => sum + holder.pct, 0);
  const hasSniper = risks.some((risk) => /snip/i.test(`${risk.name} ${risk.description ?? ""}`)) || (token.badges ?? []).some((badge) => badge.id === "snipers");
  if (!hasPriorRug) missing.push("prior_rugs");
  if (!(token.topHolders ?? []).some((holder) => holder.insider) && insiderPct === 0) missing.push("bundled_supply");
  if (!hasSniper) missing.push("sniper_holdings");
  if (!token.creator) missing.push("creator");
  return missing;
}

export function deskRejectReason(token: RadarToken, cfg: PaperConfig, burned?: Set<string>): string | null {
  const subject = copyWithSafetyCache(token);
  if (!isPumpFunCoin(subject)) return "not_pump";
  if (subject.priceUsd == null || subject.liquidityUsd == null || subject.ageMs == null) return "missing_data";
  const missing = deskFailClosedReason(subject);
  if (missing) return missing;
  if (subject.ageMs < cfg.deskMinAgeMs) return "too_young";
  if (subject.ageMs > cfg.deskMaxAgeMs) return "too_old";
  if (subject.creator && burned?.has(subject.creator)) return "burned_dev";
  if (subject.safety.rugged) return "risk";
  if (subject.safety.mintAuthorityRevoked == null || subject.safety.freezeAuthorityRevoked == null) return "missing_data";
  if (subject.safety.mintAuthorityRevoked === false || subject.safety.freezeAuthorityRevoked === false) return "risk";
  if ((subject.safety.risks ?? []).some((risk) => /honeypot/i.test(`${risk.name} ${risk.description ?? ""}`))) return "risk";
  if ((subject.safety.risks ?? []).some((risk) => /rug/i.test(`${risk.name} ${risk.description ?? ""}`) && /creator|dev|history/i.test(`${risk.name} ${risk.description ?? ""}`))) {
    return "risk";
  }
  const badges = new Set((subject.badges ?? []).map((badge) => badge.id));
  if (badges.has("dev-history") || subject.safety.creatorFlags.some((flag) => /mint/i.test(flag))) return "risk";
  const holders = subject.holdersCount ?? subject.safety.totalHolders;
  if (holders != null && holders < 50) return "risk";
  if (subject.safety.creatorBalancePct != null && subject.safety.creatorBalancePct > 10) return "dev_hold";
  const insiderPct = (subject.topHolders ?? []).filter((holder) => holder.insider).reduce((sum, holder) => sum + holder.pct, 0);
  if (insiderPct >= 20) return "risk";
  const top10 = top10ExcludingCurve(subject) ?? top10Of(subject);
  if (top10 != null && top10 > 40) return "top_holder_concentration";
  return null;
}

function top10ExcludingCurve(token: RadarToken): number | null {
  const holders = circulatingHolders(token);
  if (!holders.length) return token.safety.top10HolderPct;
  if (token.graduated !== true) return top10Of(token);
  return holders.slice(0, 10).reduce((sum, holder) => sum + holder.pct, 0);
}

export function strategyWants(id: StrategyId, token: RadarToken, cfg: PaperConfig): boolean {
  return strategyRejectReason(id, token, cfg) == null;
}

export function rankCandidate(token: RadarToken): number {
  const organic = token.heuristics.realTraderLike ? 8 : 0;
  const early = token.ageMs != null && token.ageMs <= 2 * 3_600_000 ? 6 : 0;
  return token.score + organic + early + Math.min(10, (token.liquidityUsd ?? 0) / 5_000);
}

export function positionSolFor(id: StrategyId, cfg: PaperConfig, equitySol = 0): number {
  if (id === "baseline") return Math.max(0, cfg.baselinePositionSol);
  if (id === "desk") {
    const percentageSize = equitySol > 0 ? (equitySol * cfg.deskSizePct) / 100 : cfg.positionSol;
    return Math.max(0, percentageSize);
  }
  return Math.max(0, cfg.positionSol);
}

export function holdMsFor(id: string, entryAgeMs: number | null, cfg: PaperConfig): number {
  if (id === "desk") return cfg.deskHoldMs;
  if (id === "survivor") return cfg.survivorHoldMs;
  if (entryAgeMs == null || entryAgeMs < cfg.survivorMinAgeMs) return cfg.earlyHoldMs;
  return cfg.earlyHoldMs;
}
