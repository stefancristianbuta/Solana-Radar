import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("one-time paper reset archives old books and leaves radar data alone", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-reset-"));
  process.env.SQLITE_PATH = path.join(dir, "reset.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;
  process.env.PAPER_TRADING_ENABLED = "1";
  process.env.PAPER_STARTING_SOL = "10";

  const { getDb, kvGet, kvSet } = await import("../db");
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    "INSERT INTO paper_accounts (strategy, cash_sol, starting_sol, updated_at, peak_equity, max_drawdown) VALUES ($1, $2, $3, $4, $5, $6)",
    ["baseline", 4.2, 10, now, 10, 0.4],
  );
  await db.run(
    `INSERT INTO paper_positions (
      id, strategy, mint, symbol, opened_at, entry_price_usd, qty_tokens, cost_sol, remaining_qty, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    ["pos_old", "baseline", "MintOld", "OLD", now, 0.01, 100, 1, 100, "open"],
  );
  await db.run(
    `INSERT INTO paper_trades (
      id, strategy, mint, symbol, side, reason, price_usd, sol_amount, token_amount, fee_sol, slippage_bps, pnl_sol, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    ["tr_old", "baseline", "MintOld", "OLD", "buy", "entry", 0.01, 1, 100, 0.01, 20, null, now],
  );
  await db.run("INSERT INTO paper_burned_devs (wallet, mint, burned_at, reason) VALUES ($1, $2, $3, $4)", [
    "DevWallet",
    "MintOld",
    now,
    "stop_loss",
  ]);
  await db.run("INSERT INTO coins (mint, symbol, name, detected_at) VALUES ($1, $2, $3, $4)", ["RadarMint", "RAD", "Radar", now]);
  await kvSet("paper_telemetry_v1", JSON.stringify({ books: { baseline: { candidates: 9, entries: 2, rejections: {}, exits: {} } }, absurdRejected: 3 }));
  await kvSet("paper_control_state", JSON.stringify({ mode: "stopped", by: "web", at: now, source: "web" }));
  await kvSet("alert_keep", "yes");

  const lease = await import("./lease");
  assert.equal(await lease.acquirePaperLease(), true);
  const reset = await import("./reset");
  await reset.ensurePaperReset();

  const accounts = await db.all<{ strategy: string; cash_sol: number; starting_sol: number }>("SELECT strategy, cash_sol, starting_sol FROM paper_accounts");
  assert.equal(accounts.length, 7);
  assert.ok(accounts.every((row) => Number(row.cash_sol) === 10 && Number(row.starting_sol) === 10));
  assert.equal((await db.all("SELECT id FROM paper_positions")).length, 0);
  assert.equal((await db.all("SELECT id FROM paper_trades")).length, 0);
  assert.equal((await db.all("SELECT wallet FROM paper_burned_devs")).length, 0);
  assert.equal((await db.all<{ mint: string }>("SELECT mint FROM coins WHERE mint = $1", ["RadarMint"]))[0]?.mint, "RadarMint");
  assert.equal(await kvGet("alert_keep"), "yes");

  const control = JSON.parse((await kvGet("paper_control_state")) || "null") as { mode: string };
  assert.equal(control.mode, "stopped");
  assert.equal(await kvGet("paper_reset_version"), "3");
  const telemetry = JSON.parse((await kvGet("paper_telemetry_v1")) || "null") as { absurdRejected: number; books: { baseline: { entries: number } } };
  assert.equal(telemetry.absurdRejected, 0);
  assert.equal(telemetry.books.baseline.entries, 0);
  const resetAt = await kvGet("paper_reset_at");
  assert.ok(resetAt);

  const archive = JSON.parse((await kvGet("paper_archive_v3")) || "null") as {
    positions: { id: string }[];
    trades: { id: string }[];
    burnedDevs: { wallet: string }[];
  };
  assert.equal(archive.positions[0]?.id, "pos_old");
  assert.equal(archive.trades[0]?.id, "tr_old");
  assert.equal(archive.burnedDevs[0]?.wallet, "DevWallet");

  await db.run(
    `INSERT INTO paper_trades (
      id, strategy, mint, symbol, side, reason, price_usd, sol_amount, token_amount, fee_sol, slippage_bps, pnl_sol, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    ["tr_new", "safe", "MintNew", "NEW", "buy", "entry", 0.02, 1, 50, 0.01, 20, null, now],
  );
  const again = await import("./reset");
  await again.ensurePaperReset();
  assert.equal((await db.all("SELECT id FROM paper_trades")).length, 1);
  assert.equal(await kvGet("paper_reset_at"), resetAt);
});
