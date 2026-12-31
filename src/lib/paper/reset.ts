import { getDb, kvGet, kvSet } from "../db";
import { log } from "../telemetry/log";
import { paperConfig } from "./config";
import { acquirePaperLease, holdsPaperLease } from "./lease";
import { STRATEGIES } from "./strategies";
import { resetPaperTelemetry } from "./telemetry";

export const PAPER_RESET_VERSION = 3;
const VERSION_KEY = "paper_reset_version";
const AT_KEY = "paper_reset_at";
const ARCHIVE_V1 = "paper_archive_v1";
const ARCHIVE_V2 = "paper_archive_v2";
const ARCHIVE_V3 = "paper_archive_v3";

const MANUAL_AT_KEY = "paper_manual_reset_at";
const PENDING_KEY = "paper_reset_pending";
const MANUAL_COOLDOWN_MS = 60_000;
const KEEP_KEYS = new Set([
  VERSION_KEY,
  AT_KEY,
  ARCHIVE_V1,
  ARCHIVE_V2,
  ARCHIVE_V3,
  "paper_control_state",
  "paper_strategy_version",
  MANUAL_AT_KEY,
  PENDING_KEY,
]);

const g = globalThis as typeof globalThis & {
  __radarPaperReset?: Promise<void>;
};

function resetVersion(raw: string | null): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

async function paperKv(): Promise<Record<string, string>> {
  const db = await getDb();
  const rows = await db.all<{ k: string; v: string }>("SELECT k, v FROM kv WHERE k LIKE 'paper_%'");
  const out: Record<string, string> = {};
  for (const row of rows) out[row.k] = row.v;
  return out;
}

async function archivePaperData(): Promise<void> {
  if (await kvGet(ARCHIVE_V3)) return;
  const db = await getDb();
  const archive = {
    version: PAPER_RESET_VERSION,
    archivedAt: new Date().toISOString(),
    accounts: await db.all("SELECT * FROM paper_accounts"),
    positions: await db.all("SELECT * FROM paper_positions"),
    trades: await db.all("SELECT * FROM paper_trades"),
    burnedDevs: await db.all("SELECT * FROM paper_burned_devs"),
    kv: await paperKv(),
  };
  await kvSet(ARCHIVE_V3, JSON.stringify(archive));
}

async function clearPaperData(): Promise<void> {
  const db = await getDb();
  const cfg = paperConfig();
  const now = new Date().toISOString();
  await db.run("DELETE FROM paper_trades");
  await db.run("DELETE FROM paper_positions");
  await db.run("DELETE FROM paper_accounts");
  await db.run("DELETE FROM paper_burned_devs");
  for (const strategy of STRATEGIES) {
    await db.run(
      "INSERT INTO paper_accounts (strategy, cash_sol, starting_sol, updated_at) VALUES ($1, $2, $3, $4)",
      [strategy.id, cfg.startingSol, cfg.startingSol, now],
    );
  }
  const keys = Object.keys(await paperKv());
  for (const key of keys) {
    if (!KEEP_KEYS.has(key)) await kvSet(key, "");
  }
  await resetPaperTelemetry();
  const runtime = globalThis as typeof globalThis & {
    __radarPaperRuntime?: { openPositions: number; trades: number };
    __radarPaperNotes?: unknown[];
  };
  if (runtime.__radarPaperRuntime) {
    runtime.__radarPaperRuntime.openPositions = 0;
    runtime.__radarPaperRuntime.trades = 0;
  }
  runtime.__radarPaperNotes = [];
}

async function runPaperReset(): Promise<boolean> {
  if (resetVersion(await kvGet(VERSION_KEY)) >= PAPER_RESET_VERSION) return true;
  if (!(await holdsPaperLease()) && !(await acquirePaperLease())) return false;
  if (!(await holdsPaperLease())) return false;
  await archivePaperData();
  await clearPaperData();
  const at = new Date().toISOString();
  await kvSet(AT_KEY, at);
  await kvSet(VERSION_KEY, String(PAPER_RESET_VERSION));
  log("info", "paper", "reset_v3", { at, version: PAPER_RESET_VERSION });
  return true;
}

export function ensurePaperReset(): Promise<void> {
  if (!g.__radarPaperReset) {
    g.__radarPaperReset = runPaperReset()
      .then((done) => {
        if (!done) g.__radarPaperReset = undefined;
      })
      .catch((err) => {
        g.__radarPaperReset = undefined;
        throw err;
      });
  }
  return g.__radarPaperReset;
}

export async function paperResetAt(): Promise<string | null> {
  return (await kvGet(AT_KEY)) || null;
}

export async function paperManualResetCooldownMs(): Promise<number> {
  const last = (await kvGet(MANUAL_AT_KEY)) || (await kvGet(PENDING_KEY));
  if (!last) return 0;
  const at = Date.parse(last);
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, MANUAL_COOLDOWN_MS - (Date.now() - at));
}

async function archiveManualPaperData(label: string): Promise<void> {
  const db = await getDb();
  const archivedAt = new Date().toISOString();
  const payload = {
    label,
    archivedAt,
    accounts: await db.all("SELECT * FROM paper_accounts"),
    positions: await db.all("SELECT * FROM paper_positions"),
    trades: await db.all("SELECT * FROM paper_trades"),
    burnedDevs: await db.all("SELECT * FROM paper_burned_devs"),
    kv: await paperKv(),
  };
  await db.run("INSERT INTO paper_archives (id, label, archived_at, payload) VALUES ($1, $2, $3, $4)", [
    `arch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    label,
    archivedAt,
    JSON.stringify(payload),
  ]);
}

async function clearPaperDataKeepingControl(): Promise<void> {
  const db = await getDb();
  const cfg = paperConfig();
  const now = new Date().toISOString();
  await db.run("DELETE FROM paper_trades");
  await db.run("DELETE FROM paper_positions");
  await db.run("DELETE FROM paper_accounts");
  await db.run("DELETE FROM paper_burned_devs");
  for (const strategy of STRATEGIES) {
    await db.run(
      "INSERT INTO paper_accounts (strategy, cash_sol, starting_sol, updated_at) VALUES ($1, $2, $3, $4)",
      [strategy.id, cfg.startingSol, cfg.startingSol, now],
    );
  }
  const keys = Object.keys(await paperKv());
  for (const key of keys) {
    if (!KEEP_KEYS.has(key)) await kvSet(key, "");
  }
  await resetPaperTelemetry();
  const runtime = globalThis as typeof globalThis & {
    __radarPaperRuntime?: { openPositions: number; trades: number };
    __radarPaperNotes?: unknown[];
  };
  if (runtime.__radarPaperRuntime) {
    runtime.__radarPaperRuntime.openPositions = 0;
    runtime.__radarPaperRuntime.trades = 0;
  }
  runtime.__radarPaperNotes = [];
}

async function notifyManualReset(resetAt: string): Promise<void> {
  const cfg = paperConfig();
  if (!cfg.telegramEnabled) return;
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return;
  try {
    const { deliverTelegram } = await import("../telegram");
    await deliverTelegram(
      {
        text: `<b>PAPER</b> · reset\nBooks restarted at ${cfg.startingSol} SOL.\nReset at ${resetAt}`,
        replyMarkup: { inline_keyboard: [] },
      },
      chat,
      bot,
    );
  } catch (err) {
    log("warn", "paper", "reset_telegram_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

export async function runManualPaperReset(): Promise<{ ok: true; resetAt: string } | { ok: false; reason: "not_holder" | "cooldown" }> {
  if (!(await holdsPaperLease())) return { ok: false, reason: "not_holder" };
  const lastDone = await kvGet(MANUAL_AT_KEY);
  if (lastDone && Date.now() - Date.parse(lastDone) < MANUAL_COOLDOWN_MS) return { ok: false, reason: "cooldown" };
  const resetAt = new Date().toISOString();
  await archiveManualPaperData(`manual_${resetAt}`);
  await clearPaperDataKeepingControl();
  await kvSet(AT_KEY, resetAt);
  await kvSet(MANUAL_AT_KEY, resetAt);
  await kvSet(PENDING_KEY, "");
  log("info", "paper", "manual_reset", { at: resetAt });
  await notifyManualReset(resetAt);
  try {
    const { publishPaperStream } = await import("./stream");
    const { getPaperLive } = await import("./report");
    publishPaperStream(await getPaperLive());
  } catch {
    // The next reprice publishes the empty book.
  }
  return { ok: true, resetAt };
}

export async function requestManualPaperReset(): Promise<
  { ok: true; resetAt?: string; pending?: boolean } | { ok: false; reason: "cooldown" }
> {
  if ((await paperManualResetCooldownMs()) > 0) return { ok: false, reason: "cooldown" };
  if (await holdsPaperLease()) {
    const ran = await runManualPaperReset();
    if (!ran.ok) return { ok: false, reason: "cooldown" };
    return { ok: true, resetAt: ran.resetAt };
  }
  await kvSet(PENDING_KEY, new Date().toISOString());
  return { ok: true, pending: true };
}

export async function consumePendingManualReset(): Promise<void> {
  const pending = await kvGet(PENDING_KEY);
  if (!pending) return;
  if (!(await holdsPaperLease())) return;
  await runManualPaperReset();
}
