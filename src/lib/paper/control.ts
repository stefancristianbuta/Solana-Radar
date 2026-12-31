import { kvGet, kvSet } from "../db";
import { log } from "../telemetry/log";
import { paperConfig } from "./config";

export type PaperMode = "active" | "paused" | "stopped";
export type PaperControlAction = "pause" | "stop" | "resume";

export interface PaperControlState {
  mode: PaperMode;
  by: string | null;
  at: string | null;
  source: string | null;
  pending: null | {
    id: string;
    action: PaperControlAction;
    requestedAt: string;
    expiresAt: string;
  };
  envDisabled: boolean;
}

const STATE_KEY = "paper_control_state";
const PENDING_KEY = "paper_control_pending";
const RATE_KEY = "paper_control_rate";

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function readPaperControl(): Promise<PaperControlState> {
  const cfg = paperConfig();
  const stored = parse<{ mode: PaperMode; by: string | null; at: string | null; source: string | null }>(await kvGet(STATE_KEY));
  const pending = parse<NonNullable<PaperControlState["pending"]>>(await kvGet(PENDING_KEY));
  const livePending = pending && Date.parse(pending.expiresAt) > Date.now() ? pending : null;
  if (pending && !livePending) await kvSet(PENDING_KEY, "");
  return {
    mode: cfg.enabled ? stored?.mode ?? "active" : "stopped",
    by: stored?.by ?? null,
    at: stored?.at ?? null,
    source: cfg.enabled ? stored?.source ?? null : "PAPER_TRADING_ENABLED",
    pending: livePending,
    envDisabled: !cfg.enabled,
  };
}

export async function paperEntriesAllowed(): Promise<boolean> {
  const state = await readPaperControl();
  return state.mode === "active" && !state.envDisabled;
}

export async function paperIsStopped(): Promise<boolean> {
  const state = await readPaperControl();
  return state.mode === "stopped" || state.envDisabled;
}

async function rateLimited(): Promise<boolean> {
  const now = Date.now();
  const stamps = (parse<number[]>(await kvGet(RATE_KEY)) ?? []).filter((at) => now - at < 10 * 60_000);
  if (stamps.length >= 5) {
    await kvSet(RATE_KEY, JSON.stringify(stamps));
    return true;
  }
  stamps.push(now);
  await kvSet(RATE_KEY, JSON.stringify(stamps));
  return false;
}

export async function requestPaperControl(action: PaperControlAction, source: string): Promise<{ ok: boolean; error?: string; id?: string }> {
  if (!["pause", "stop", "resume"].includes(action)) return { ok: false, error: "Unknown action" };
  if (await rateLimited()) return { ok: false, error: "Too many control requests. Try again later." };
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return { ok: false, error: "Telegram confirmation is not configured." };
  const id = Math.random().toString(36).slice(2, 10);
  const requestedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  await kvSet(PENDING_KEY, JSON.stringify({ id, action, requestedAt, expiresAt }));
  log("info", "paper", "control_requested", { action, source, id });
  const label = action === "pause" ? "Pauză" : action === "stop" ? "Stop total" : "Resume";
  const res = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chat,
      text: `<b>PAPER</b> · confirm ${label}\nExpires in 2 minutes.`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[
          { text: "Confirm", callback_data: `pc:ok:${id}` },
          { text: "Cancel", callback_data: `pc:no:${id}` },
        ]],
      },
    }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) return { ok: false, error: "Could not send Telegram confirmation." };
  return { ok: true, id };
}

export async function applyPaperControl(action: PaperControlAction, by: string, source: string): Promise<PaperControlState> {
  const mode: PaperMode = action === "resume" ? "active" : action === "pause" ? "paused" : "stopped";
  const at = new Date().toISOString();
  await kvSet(STATE_KEY, JSON.stringify({ mode, by, at, source }));
  await kvSet(PENDING_KEY, "");
  log("info", "paper", "control_applied", { action, mode, by, source });
  if (action === "stop") {
    const { closeAllPaperPositions } = await import("./engine");
    await closeAllPaperPositions();
  }
  return readPaperControl();
}

export async function resolvePaperPending(id: string, accept: boolean, by: string): Promise<string> {
  const pending = parse<NonNullable<PaperControlState["pending"]>>(await kvGet(PENDING_KEY));
  if (!pending || pending.id !== id) return "No matching paper request.";
  if (Date.parse(pending.expiresAt) <= Date.now()) {
    await kvSet(PENDING_KEY, "");
    log("info", "paper", "control_expired", { id, action: pending.action });
    return "That paper request expired.";
  }
  if (!accept) {
    await kvSet(PENDING_KEY, "");
    log("info", "paper", "control_cancelled", { id, action: pending.action, by });
    return "Paper request cancelled.";
  }
  await applyPaperControl(pending.action, by, "telegram");
  return `Paper ${pending.action} confirmed.`;
}

export async function paperStatusSummary(): Promise<string> {
  const state = await readPaperControl();
  const { getPaperReport } = await import("./report");
  const report = await getPaperReport(5);
  const open = report.strategies.reduce((sum, book) => sum + book.open.length, 0);
  const equity = report.strategies.reduce((sum, book) => sum + book.equitySol, 0);
  return [
    `<b>PAPER</b> · ${state.mode}`,
    state.envDisabled ? "Env kill switch is off" : `Set by ${state.by ?? "default"}${state.at ? ` at ${state.at}` : ""}`,
    `Equity ${equity.toFixed(2)} SOL · open ${open}`,
    state.pending ? `Pending ${state.pending.action}` : "No pending request",
  ].join("\n");
}
