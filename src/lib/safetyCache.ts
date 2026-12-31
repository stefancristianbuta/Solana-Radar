import { buildSafety } from "./score";
import {
  creatorBalancePctFromReport,
  graphInsidersDetected,
  insiderNetworkCount,
  lpLockedPct,
  poolAccountsFromReport,
  top10Pct,
  topHoldersFromReport,
  type RugReport,
} from "./sources/rugcheck";
import type { RadarToken, SafetyReport, TopHolder } from "./types";

export interface FullSafetySnap {
  at: number;
  top10HolderPct: number | null;
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  lpLockedPct: number | null;
  rugged: boolean | null;
  riskScore: number | null;
  creator: string | null;
  topHolders: TopHolder[];
  risks: SafetyReport["risks"];
  creatorBalancePct: number | null;
  graphInsidersDetected: number | null;
  insiderNetworkCount: number | null;
  top1HolderPct: number | null;
  totalHolders: number | null;
  poolAccounts: string[];
}

const g = globalThis as typeof globalThis & { __radarFullSafety?: Map<string, FullSafetySnap> };

function cache(): Map<string, FullSafetySnap> {
  if (!g.__radarFullSafety) g.__radarFullSafety = new Map();
  return g.__radarFullSafety;
}

function authorityRevoked(value: string | null | undefined): boolean | null {
  if (value === undefined) return null;
  return value == null;
}

export function rememberFullReport(mint: string, report: RugReport): void {
  const holders = topHoldersFromReport(report);
  cache().set(mint, {
    at: Date.now(),
    top10HolderPct: top10Pct(holders),
    mintAuthorityRevoked: authorityRevoked(report.mintAuthority ?? report.token?.mintAuthority),
    freezeAuthorityRevoked: authorityRevoked(report.freezeAuthority ?? report.token?.freezeAuthority),
    lpLockedPct: lpLockedPct(report, null),
    rugged: report.rugged ?? null,
    riskScore: report.score_normalised ?? report.score ?? null,
    creator: report.creator ?? null,
    topHolders: holders,
    risks: (report.risks ?? []).map((r) => ({
      name: r.name || "risk",
      level: r.level || "warn",
      description: r.description,
    })),
    creatorBalancePct: creatorBalancePctFromReport(report),
    graphInsidersDetected: graphInsidersDetected(report),
    insiderNetworkCount: insiderNetworkCount(report),
    top1HolderPct: holders[0]?.pct ?? null,
    totalHolders: report.totalHolders ?? null,
    poolAccounts: poolAccountsFromReport(report),
  });
  if (cache().size > 80) {
    const oldest = [...cache().entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache().delete(oldest[0]);
  }
}

export function getFullSafety(mint: string, maxAgeMs = 10 * 60_000): FullSafetySnap | null {
  const snap = cache().get(mint);
  if (!snap) return null;
  if (Date.now() - snap.at > maxAgeMs) {
    cache().delete(mint);
    return null;
  }
  return snap;
}

function stricterBool(a: boolean | null, b: boolean | null): boolean | null {
  if (a === false || b === false) return false;
  if (a === true || b === true) return true;
  return null;
}

function stricterMax(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.max(a, b);
}

function stricterMin(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.min(a, b);
}

export function applyFullSafety(token: RadarToken, snap: FullSafetySnap): RadarToken {
  const safety = buildSafety({
    mintAuthorityRevoked: stricterBool(token.safety.mintAuthorityRevoked, snap.mintAuthorityRevoked),
    freezeAuthorityRevoked: stricterBool(token.safety.freezeAuthorityRevoked, snap.freezeAuthorityRevoked),
    top10HolderPct: stricterMax(token.safety.top10HolderPct, snap.top10HolderPct),
    lpLockedPct: stricterMin(token.safety.lpLockedPct, snap.lpLockedPct),
    creator: snap.creator || token.safety.creator,
    creatorBalancePct: snap.creatorBalancePct ?? token.safety.creatorBalancePct,
    totalHolders: snap.totalHolders ?? token.safety.totalHolders,
    rugged: token.safety.rugged || snap.rugged,
    riskScore: stricterMax(token.safety.riskScore, snap.riskScore),
    risks: snap.risks.length ? snap.risks : token.safety.risks,
    sources: token.safety.sources.includes("rugcheck") ? token.safety.sources : [...token.safety.sources, "rugcheck"],
    creatorFlags: token.safety.creatorFlags,
    graphInsidersDetected: snap.graphInsidersDetected ?? token.safety.graphInsidersDetected,
    insiderNetworkCount: snap.insiderNetworkCount ?? token.safety.insiderNetworkCount,
    top1HolderPct: snap.top1HolderPct ?? token.safety.top1HolderPct,
    jupiterSus: token.safety.jupiterSus,
    devMints: token.safety.devMints,
  });
  token.safety = safety;
  if (snap.topHolders.length) token.topHolders = snap.topHolders;
  if (snap.poolAccounts?.length) {
    token.poolAccounts = [...new Set([...(token.poolAccounts ?? []), ...snap.poolAccounts])];
  }
  if (snap.totalHolders != null) token.holdersCount = snap.totalHolders;
  if (snap.creator) token.creator = token.creator || snap.creator;
  if (snap.top10HolderPct != null || snap.riskScore != null) {
    token.fieldSources = { ...token.fieldSources, safety: "rugcheck" };
  }
  return token;
}
