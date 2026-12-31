import { cached } from "../cache";
import { fetchJson, num } from "../http";
import type { TopHolder } from "../types";

const BASE = "https://api.rugcheck.xyz/v1";

export interface RugSummary {
  mint: string;
  score?: number;
  score_normalised?: number;
  lpLockedPct?: number;
  risks?: { name?: string; level?: string; description?: string }[];
}

export interface RugReport {
  mint: string;
  creator?: string | null;
  creatorBalance?: number | null;
  mintAuthority?: string | null;
  freezeAuthority?: string | null;
  token?: { mintAuthority?: string | null; freezeAuthority?: string | null; supply?: number; decimals?: number };
  topHolders?: { address?: string; owner?: string; pct?: number; insider?: boolean }[];
  risks?: { name?: string; level?: string; description?: string; score?: number }[];
  score?: number;
  score_normalised?: number;
  totalHolders?: number;
  rugged?: boolean;
  markets?: {
    pubkey?: string;
    marketType?: string;
    liquidityA?: string;
    liquidityB?: string;
    liquidityAAccount?: { owner?: string | null } | null;
    liquidityBAccount?: { owner?: string | null } | null;
    lp?: { lpLockedPct?: number; lpLockedUSD?: number };
  }[];
  knownAccounts?: Record<string, { name?: string; type?: string }>;
  tokenMeta?: { name?: string; symbol?: string; uri?: string; mutable?: boolean };
  fileMeta?: { image?: string };
  launchpad?: string | { name?: string; platform?: string } | null;
  deployPlatform?: string | null;
  graphInsidersDetected?: number | null;
  insiderNetworks?: unknown[] | number | null;
}

async function rcGet<T>(path: string, ttlMs: number, priority = 5, timeoutMs = 20_000): Promise<T> {
  return cached(
    "rugcheck",
    `rc:${path}`,
    ttlMs,
    async () =>
      fetchJson<T>("rugcheck", `${BASE}${path}`, {
        timeoutMs,
        priority,
        items: (value) => (Array.isArray(value) ? value.length : value ? 1 : 0),
      }),
    ttlMs * 4,
  );
}

export async function fetchSummary(mint: string): Promise<RugSummary | null> {
  try {
    const data = await rcGet<RugSummary>(`/tokens/${mint}/report/summary`, 300_000, 7);
    return { ...data, mint };
  } catch {
    return null;
  }
}

export async function fetchReport(mint: string, opts: { priority?: number; timeoutMs?: number } = {}): Promise<RugReport | null> {
  try {
    const report = await rcGet<RugReport>(`/tokens/${mint}/report`, 300_000, opts.priority ?? 1, opts.timeoutMs ?? 20_000);
    const { rememberFullReport } = await import("../safetyCache");
    rememberFullReport(mint, report);
    rememberFreshSnap(mint, report);
    return report;
  } catch {
    return null;
  }
}

export function topHoldersFromReport(report: RugReport | null): TopHolder[] {
  return (report?.topHolders ?? [])
    .map((h) => ({
      address: h.address || "",
      owner: h.owner ?? null,
      pct: num(h.pct) ?? 0,
      insider: Boolean(h.insider),
    }))
    .filter((h) => h.address)
    .slice(0, 20);
}

export function poolAccountsFromReport(report: RugReport | null): string[] {
  const out = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (value) out.add(value);
  };
  for (const market of report?.markets ?? []) {
    add(market.pubkey);
    add(market.liquidityA);
    add(market.liquidityB);
    add(market.liquidityAAccount?.owner);
    add(market.liquidityBAccount?.owner);
  }
  for (const [address, info] of Object.entries(report?.knownAccounts ?? {})) {
    const kind = `${info.type ?? ""} ${info.name ?? ""}`.toLowerCase();
    if (kind.includes("amm") || kind.includes("pool") || kind.includes("pump") || kind.includes("locker")) add(address);
  }
  return [...out];
}

export function top10Pct(holders: TopHolder[]): number | null {
  if (!holders.length) return null;
  return holders.slice(0, 10).reduce((sum, h) => sum + h.pct, 0);
}

export function lpLockedPct(report: RugReport | null, summary: RugSummary | null): number | null {
  if (summary?.lpLockedPct != null) return num(summary.lpLockedPct);
  const vals = (report?.markets ?? [])
    .map((m) => num(m.lp?.lpLockedPct))
    .filter((n): n is number => n != null);
  if (!vals.length) return null;
  return Math.max(...vals);
}

export function launchpadName(value: RugReport["launchpad"] | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === "unknown") return null;
    return trimmed;
  }
  const name = value.name || value.platform || null;
  if (!name || name.toLowerCase() === "unknown") return null;
  return name;
}

export function creatorBalancePctFromReport(report: RugReport | null): number | null {
  const balance = num(report?.creatorBalance);
  const supply = num(report?.token?.supply);
  if (balance == null || supply == null || supply <= 0) return null;
  const pct = (balance / supply) * 100;
  if (!Number.isFinite(pct) || pct < 0) return null;
  return pct;
}

export function insiderNetworkCount(report: RugReport | null): number | null {
  const networks = report?.insiderNetworks;
  if (networks == null) return report ? 0 : null;
  if (typeof networks === "number") return Number.isFinite(networks) ? networks : null;
  if (Array.isArray(networks)) return networks.length;
  return null;
}

export function graphInsidersDetected(report: RugReport | null): number | null {
  const n = num(report?.graphInsidersDetected);
  return n;
}

const FRESH_TTL_MS = 90_000;
const FRESH_MAX = 48;

export interface RugFreshSnap {
  at: number;
  mint: string;
  creator: string | null;
  creatorBalancePct: number | null;
  lpLockedPct: number | null;
  topHolders: TopHolder[];
  top10HolderPct: number | null;
  top1HolderPct: number | null;
  risks: { name: string; level: string; description?: string }[];
  graphInsidersDetected: number | null;
  insiderNetworkCount: number | null;
  totalHolders: number | null;
  rugged: boolean | null;
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  launchpad: string | null;
  riskScore: number | null;
  poolAccounts: string[];
}

const freshGlobal = globalThis as typeof globalThis & {
  __radarRugFresh?: Map<string, RugFreshSnap>;
};

function freshCache(): Map<string, RugFreshSnap> {
  if (!freshGlobal.__radarRugFresh) freshGlobal.__radarRugFresh = new Map();
  return freshGlobal.__radarRugFresh;
}

function authorityRevoked(value: string | null | undefined): boolean | null {
  if (value === undefined) return null;
  return value == null || value === "";
}

export function snapshotFromReport(mint: string, report: RugReport): RugFreshSnap {
  const holders = topHoldersFromReport(report);
  return {
    at: Date.now(),
    mint,
    creator: report.creator ?? null,
    creatorBalancePct: creatorBalancePctFromReport(report),
    lpLockedPct: lpLockedPct(report, null),
    topHolders: holders,
    top10HolderPct: top10Pct(holders),
    top1HolderPct: holders[0]?.pct ?? null,
    risks: (report.risks ?? []).map((r) => ({
      name: r.name || "risk",
      level: r.level || "warn",
      description: r.description,
    })),
    graphInsidersDetected: graphInsidersDetected(report),
    insiderNetworkCount: insiderNetworkCount(report),
    totalHolders: report.totalHolders ?? null,
    rugged: report.rugged ?? null,
    mintAuthorityRevoked: authorityRevoked(report.mintAuthority ?? report.token?.mintAuthority),
    freezeAuthorityRevoked: authorityRevoked(report.freezeAuthority ?? report.token?.freezeAuthority),
    launchpad: launchpadName(report.launchpad) ?? launchpadName(report.deployPlatform),
    riskScore: report.score_normalised ?? report.score ?? null,
    poolAccounts: poolAccountsFromReport(report),
  };
}

export function rememberFreshSnap(mint: string, report: RugReport): RugFreshSnap {
  const snap = snapshotFromReport(mint, report);
  const cache = freshCache();
  cache.delete(mint);
  cache.set(mint, snap);
  if (cache.size > FRESH_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  return snap;
}

export function getFreshSnap(mint: string, maxAgeMs = FRESH_TTL_MS): RugFreshSnap | null {
  const snap = freshCache().get(mint);
  if (!snap) return null;
  if (Date.now() - snap.at > maxAgeMs) {
    freshCache().delete(mint);
    return null;
  }
  freshCache().delete(mint);
  freshCache().set(mint, snap);
  return snap;
}

export async function fetchReportFresh(
  mint: string,
  opts: { priority?: number; timeoutMs?: number } = {},
): Promise<RugFreshSnap | null> {
  const cachedSnap = getFreshSnap(mint);
  if (cachedSnap) return cachedSnap;
  try {
    const report = await fetchJson<RugReport>("rugcheck", `${BASE}/tokens/${mint}/report`, {
      timeoutMs: opts.timeoutMs ?? 8_000,
      priority: opts.priority ?? 12,
      items: () => 1,
    });
    const { rememberFullReport } = await import("../safetyCache");
    rememberFullReport(mint, report);
    return rememberFreshSnap(mint, report);
  } catch {
    return getFreshSnap(mint, FRESH_TTL_MS * 2);
  }
}
