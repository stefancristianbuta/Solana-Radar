import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("reset skipped without the lease retries after the lease is acquired", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-reset-retry-"));
  process.env.SQLITE_PATH = path.join(dir, "reset-retry.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;
  const { getDb, kvGet, kvSet } = await import("../db");
  const db = await getDb();
  await kvSet("paper_reset_version", "1");
  await db.run("INSERT INTO paper_writer_lease (id, holder, heartbeat_at) VALUES (1, $1, $2)", [
    "other-holder",
    new Date().toISOString(),
  ]);
  const reset = await import("./reset");
  await reset.ensurePaperReset();
  assert.equal(await kvGet("paper_reset_version"), "1");
  await db.run("UPDATE paper_writer_lease SET heartbeat_at = $1 WHERE id = 1", [new Date(Date.now() - 20_000).toISOString()]);
  const lease = await import("./lease");
  assert.equal(await lease.acquirePaperLease(), true);
  await reset.ensurePaperReset();
  assert.equal(await kvGet("paper_reset_version"), "2");
});
