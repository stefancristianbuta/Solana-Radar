import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("paper writer lease can be acquired and held", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-lease-"));
  process.env.SQLITE_PATH = path.join(dir, "lease.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;
  const lease = await import("./lease");
  assert.equal(await lease.acquirePaperLease(), true);
  assert.equal(await lease.holdsPaperLease(), true);
  assert.equal(await lease.heartbeatPaperLease(), true);
});
