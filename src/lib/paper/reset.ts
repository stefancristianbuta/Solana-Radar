import { getDb, kvGet, kvSet } from "../db";
import { log } from "../telemetry/log";
import { paperConfig } from "./config";
import { acquirePaperLease, holdsPaperLease } from "./lease";
import { STRATEGIES } from "./strategies";
import { resetPaperTelemetry } from "./telemetry";

export const PAPER_RESET_VERSION = 2;
const VERSION_KEY = "paper_reset_version";
const AT_KEY = "paper_reset_at";
const ARCHIVE_V1 = "paper_archive_v1";
const ARCHIVE_V2 = "paper_archive_v2";

const KEEP_KEYS = new Set([VERSION_KEY, AT_KEY, ARCHIVE_V1, ARCHIVE_V2]);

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
  if (await kvGet(ARCHIVE_V2)) return;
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
  await kvSet(ARCHIVE_V2, JSON.stringify(archive));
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
  await kvSet("paper_control_state", JSON.stringify({ mode: "active", by: "reset", at: now, source: "reset_v2" }));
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
  log("info", "paper", "reset_v2", { at, version: PAPER_RESET_VERSION });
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
