import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("manual reset archives history, restarts books, and keeps control plus cooldown", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-reset-manual-"));
  process.env.SQLITE_PATH = path.join(dir, "reset-manual.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;
  process.env.PAPER_TRADING_ENABLED = "1";
  process.env.PAPER_STARTING_SOL = "10";
  process.env.PAPER_TELEGRAM_ENABLED = "0";

  const { getDb, kvGet, kvSet } = await import("../db");
  const db = await getDb();
  const now = new Date().toISOString();
  await kvSet("paper_reset_version", "3");
  await kvSet("paper_strategy_version", "antirug_v1:2026-12-31T14:54:53.342Z");
  await kvSet("paper_control_state", JSON.stringify({ mode: "stopped", by: "web", at: now, source: "web" }));
  await kvSet("paper_session:baseline", JSON.stringify({ key: "session", equity: 8 }));
  await kvSet("paper_last_buy:safe", now);
  await kvSet("paper_sl_until:desk", new Date(Date.now() + 60_000).toISOString());
  await kvSet("paper_telemetry_v1", JSON.stringify({ books: { baseline: { candidates: 4, entries: 1, rejections: { risk: 2 }, exits: {} } } }));
  await db.run(
    "INSERT INTO paper_accounts (strategy, cash_sol, starting_sol, updated_at) VALUES ($1, $2, $3, $4)",
    ["baseline", 4.2, 10, now],
  );
  await db.run(
    `INSERT INTO paper_positions (
      id, strategy, mint, symbol, opened_at, entry_price_usd, qty_tokens, cost_sol, remaining_qty, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    ["pos_live", "baseline", "MintLive", "LIVE", now, 0.01, 100, 1, 100, "open"],
  );
  await db.run(
    `INSERT INTO paper_trades (
      id, strategy, mint, symbol, side, reason, price_usd, sol_amount, token_amount, fee_sol, slippage_bps, pnl_sol, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    ["tr_live", "baseline", "MintLive", "LIVE", "buy", "entry", 0.01, 1, 100, 0.01, 20, null, now],
  );

  const lease = await import("./lease");
  assert.equal(await lease.acquirePaperLease(), true);
  const reset = await import("./reset");
  const first = await reset.requestManualPaperReset();
  assert.equal(first.ok, true);

  const accounts = await db.all<{ strategy: string; cash_sol: number; starting_sol: number }>(
    "SELECT strategy, cash_sol, starting_sol FROM paper_accounts",
  );
  assert.equal(accounts.length, 7);
  assert.ok(accounts.every((row) => Number(row.cash_sol) === 10 && Number(row.starting_sol) === 10));
  assert.equal((await db.all("SELECT id FROM paper_positions")).length, 0);
  assert.equal((await db.all("SELECT id FROM paper_trades")).length, 0);
  assert.equal(await kvGet("paper_session:baseline"), "");
  assert.equal(await kvGet("paper_last_buy:safe"), "");
  assert.equal(await kvGet("paper_sl_until:desk"), "");
  assert.equal(await kvGet("paper_strategy_version"), "antirug_v1:2026-12-31T14:54:53.342Z");
  const control = JSON.parse((await kvGet("paper_control_state")) || "null") as { mode: string };
  assert.equal(control.mode, "stopped");
  assert.ok(await kvGet("paper_reset_at"));
  const telemetry = JSON.parse((await kvGet("paper_telemetry_v1")) || "null") as { books: { baseline: { entries: number } } };
  assert.equal(telemetry.books.baseline.entries, 0);

  const archives = await db.all<{ label: string; payload: string }>("SELECT label, payload FROM paper_archives");
  assert.equal(archives.length, 1);
  const payload = JSON.parse(archives[0].payload) as { positions: { id: string }[]; trades: { id: string }[]; accounts: { cash_sol: number }[] };
  assert.equal(payload.positions[0]?.id, "pos_live");
  assert.equal(payload.trades[0]?.id, "tr_live");
  assert.equal(Number(payload.accounts[0]?.cash_sol), 4.2);

  const second = await reset.requestManualPaperReset();
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.reason, "cooldown");
  assert.equal((await db.all("SELECT id FROM paper_archives")).length, 1);
});
