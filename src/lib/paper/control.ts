import { kvGet, kvSet } from "../db";
import { log } from "../telemetry/log";
import { paperConfig } from "./config";

export type PaperMode = "active" | "stopped";
export type PaperControlAction = "start" | "stop" | "reset";

export interface PaperControlState {
  mode: PaperMode;
  by: string | null;
  at: string | null;
  source: string | null;
  envDisabled: boolean;
}

const STATE_KEY = "paper_control_state";
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 10;
const rateHits = new Map<string, number[]>();

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function normalizePaperMode(raw: string | null | undefined): PaperMode {
  if (raw === "paused" || raw === "stopped") return "stopped";
  return "active";
}

export function normalizePaperAction(raw: string | null | undefined): PaperControlAction | null {
  if (raw === "start" || raw === "resume") return "start";
  if (raw === "stop" || raw === "pause") return "stop";
  if (raw === "reset") return "reset";
  return null;
}

export async function readPaperControl(): Promise<PaperControlState> {
  const cfg = paperConfig();
  const stored = parse<{ mode?: string; by: string | null; at: string | null; source: string | null }>(await kvGet(STATE_KEY));
  return {
    mode: cfg.enabled ? normalizePaperMode(stored?.mode) : "stopped",
    by: stored?.by ?? null,
    at: stored?.at ?? null,
    source: cfg.enabled ? stored?.source ?? null : "PAPER_TRADING_ENABLED",
    envDisabled: !cfg.enabled,
  };
}

export async function paperEntriesAllowed(): Promise<boolean> {
  const state = await readPaperControl();
  return state.mode === "active" && !state.envDisabled;
}

export function paperControlRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (rateHits.get(ip) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    rateHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  rateHits.set(ip, recent);
  if (rateHits.size > 500) {
    for (const [key, stamps] of rateHits) {
      if (!stamps.some((at) => now - at < RATE_WINDOW_MS)) rateHits.delete(key);
    }
  }
  return false;
}

export async function applyPaperControl(action: PaperControlAction, by: string, source: string): Promise<PaperControlState> {
  const cfg = paperConfig();
  if (!cfg.enabled && action === "start") {
    log("info", "paper", "control_blocked", { action, by, source, reason: "PAPER_TRADING_ENABLED" });
    return readPaperControl();
  }
  const mode: PaperMode = action === "start" ? "active" : "stopped";
  const at = new Date().toISOString();
  await kvSet(STATE_KEY, JSON.stringify({ mode, by, at, source }));
  await kvSet("paper_control_pending", "");
  log("info", "paper", "control_applied", { action, mode, by, source });
  return readPaperControl();
}

export async function paperStatusSummary(): Promise<string> {
  const state = await readPaperControl();
  const { getPaperReport } = await import("./report");
  const report = await getPaperReport(5);
  const open = report.strategies.reduce((sum, book) => sum + book.open.length, 0);
  const equity = report.strategies.reduce((sum, book) => sum + book.equitySol, 0);
  const label = state.mode === "active" ? "Running" : "Stopped";
  return [
    `<b>PAPER</b> · ${label}`,
    state.envDisabled ? "Env kill switch is off" : `Set by ${state.by ?? "default"}${state.at ? ` at ${state.at}` : ""}`,
    `Equity ${equity.toFixed(2)} SOL · open ${open}`,
    state.mode === "stopped" ? "No new entries. Open positions keep their exits." : "New entries are on.",
  ].join("\n");
}
