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
  markets?: { lp?: { lpLockedPct?: number; lpLockedUSD?: number } }[];
  tokenMeta?: { name?: string; symbol?: string; uri?: string; mutable?: boolean };
  fileMeta?: { image?: string };
  launchpad?: string | null;
  deployPlatform?: string | null;
}

async function rcGet<T>(path: string, ttlMs: number, priority = 5): Promise<T> {
  return cached(
    "rugcheck",
    `rc:${path}`,
    ttlMs,
    async () => fetchJson<T>("rugcheck", `${BASE}${path}`, { timeoutMs: 20_000, priority }),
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

export async function fetchReport(mint: string): Promise<RugReport | null> {
  try {
    const report = await rcGet<RugReport>(`/tokens/${mint}/report`, 300_000, 1);
    const { rememberFullReport } = await import("../safetyCache");
    rememberFullReport(mint, report);
    return report;
  } catch {
    return null;
  }
}

export async function fetchNewTokens(): Promise<{ mint: string; symbol?: string; creator?: string }[]> {
  try {
    const data = await rcGet<{ mint: string; symbol?: string; creator?: string }[] | null>(
      "/stats/new_tokens",
      30_000,
    );
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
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
    .slice(0, 10);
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
