import { getDb } from "../db";
import { log } from "../telemetry/log";

const LEASE_MS = 8_000;

const g = globalThis as typeof globalThis & {
  __radarPaperLease?: { held: boolean; heartbeatAt: number };
  __radarPaperLeaseHolder?: string;
};

function leaseState() {
  if (!g.__radarPaperLease) g.__radarPaperLease = { held: false, heartbeatAt: 0 };
  return g.__radarPaperLease;
}

export function paperLeaseHolder(): string {
  if (!g.__radarPaperLeaseHolder) {
    g.__radarPaperLeaseHolder = `paper_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  }
  return g.__radarPaperLeaseHolder;
}

export async function holdsPaperLease(): Promise<boolean> {
  const db = await getDb();
  const rows = await db.all<{ holder: string; heartbeat_at: string }>("SELECT holder, heartbeat_at FROM paper_writer_lease WHERE id = 1");
  const row = rows[0];
  const fresh = row && Date.now() - Date.parse(row.heartbeat_at) < LEASE_MS;
  const held = Boolean(row && row.holder === paperLeaseHolder() && fresh);
  leaseState().held = held;
  return held;
}

export async function acquirePaperLease(): Promise<boolean> {
  const db = await getDb();
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - LEASE_MS).toISOString();
  const rows = await db.all<{ holder: string; heartbeat_at: string }>("SELECT holder, heartbeat_at FROM paper_writer_lease WHERE id = 1");
  if (!rows.length) {
    try {
      await db.run("INSERT INTO paper_writer_lease (id, holder, heartbeat_at) VALUES (1, $1, $2)", [paperLeaseHolder(), now]);
    } catch {
      return holdsPaperLease();
    }
    leaseState().held = true;
    leaseState().heartbeatAt = Date.now();
    log("info", "paper", "lease_acquired", { holder: paperLeaseHolder() });
    return true;
  }
  const row = rows[0];
  if (row.holder === paperLeaseHolder() || row.heartbeat_at < staleBefore) {
    await db.run("UPDATE paper_writer_lease SET holder = $1, heartbeat_at = $2 WHERE id = 1 AND (holder = $3 OR heartbeat_at < $4)", [
      paperLeaseHolder(),
      now,
      paperLeaseHolder(),
      staleBefore,
    ]);
    const held = await holdsPaperLease();
    if (held) log("info", "paper", "lease_acquired", { holder: paperLeaseHolder(), previous: row.holder });
    return held;
  }
  leaseState().held = false;
  return false;
}

export async function heartbeatPaperLease(): Promise<boolean> {
  if (!(await holdsPaperLease()) && !(await acquirePaperLease())) return false;
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run("UPDATE paper_writer_lease SET heartbeat_at = $1 WHERE id = 1 AND holder = $2", [now, paperLeaseHolder()]);
  return holdsPaperLease();
}
