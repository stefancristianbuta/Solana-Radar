import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("database transactions commit all writes and roll back failed batches", async () => {
  const dir = mkdtempSync(join(tmpdir(), "solana-radar-paper-tx-"));
  process.env.SQLITE_PATH = join(dir, "test.sqlite");
  try {
    const { getDb } = await import("../db");
    const db = await getDb();

    await db.transaction(async (tx) => {
      await tx.run("INSERT INTO kv (k, v) VALUES ($1, $2)", ["tx_commit_a", "a"]);
      await tx.run("INSERT INTO kv (k, v) VALUES ($1, $2)", ["tx_commit_b", "b"]);
    });
    const committed = await db.all<{ k: string; v: string }>(
      "SELECT k, v FROM kv WHERE k IN ($1, $2) ORDER BY k",
      ["tx_commit_a", "tx_commit_b"],
    );
    assert.deepEqual(committed.map((row) => ({ k: row.k, v: row.v })), [{ k: "tx_commit_a", v: "a" }, { k: "tx_commit_b", v: "b" }]);

    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.run("INSERT INTO kv (k, v) VALUES ($1, $2)", ["tx_rollback_a", "a"]);
        await tx.run("INSERT INTO kv (k, v) VALUES ($1, $2)", ["tx_rollback_a", "duplicate"]);
      }),
    );
    const rolledBack = await db.all<{ k: string }>("SELECT k FROM kv WHERE k = $1", ["tx_rollback_a"]);
    assert.equal(rolledBack.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
