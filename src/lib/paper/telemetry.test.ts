import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("old telemetry blob without unavailable or safe_65 survives a Desk tick", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-telemetry-"));
  process.env.SQLITE_PATH = path.join(dir, "telemetry.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;

  const { kvGet, kvSet } = await import("../db");
  const telemetry = await import("./telemetry");

  await kvSet(
    "paper_telemetry_v1",
    JSON.stringify({
      books: {
        baseline: { candidates: 12, entries: 3, rejections: { risk: 4 }, exits: { stop_loss: 1 } },
        safe: { candidates: 12, entries: 0, rejections: { score_too_low: 8 }, exits: {} },
        momentum: { candidates: 12, entries: 1, rejections: { too_old: 5 }, exits: {} },
        survivor: { candidates: 12, entries: 2, rejections: { too_young: 6 }, exits: {} },
        organic: { candidates: 12, entries: 0, rejections: { risk: 9 }, exits: {} },
        desk: { candidates: 12, entries: 0, rejections: { too_old: 7 }, exits: { stop_loss: 2 } },
      },
      absurdRejected: 2,
      staleRejected: 1,
      dbWriteErrors: 0,
      telegramOk: 4,
      telegramFail: 0,
    }),
  );

  await telemetry.loadPaperTelemetry();
  telemetry.beginPaperTick();
  telemetry.noteCandidate("desk");
  telemetry.noteUnavailable("desk", "prior_rugs");
  telemetry.noteUnavailable("desk", "bundled_supply");
  telemetry.noteRejection("desk", "too_old");
  telemetry.finishPaperTick(18, []);
  await telemetry.savePaperTelemetry();

  const snap = telemetry.paperTelemetrySnapshot();
  assert.equal(snap.lastError, null);
  assert.equal(snap.books.desk.allTime.unavailable.prior_rugs, 1);
  assert.equal(snap.books.desk.allTime.unavailable.bundled_supply, 1);
  assert.equal(snap.books.desk.allTime.rejections.too_old, 8);
  assert.equal(snap.books.desk.allTime.exits.stop_loss, 2);
  assert.equal(snap.books.baseline.allTime.entries, 3);
  assert.ok(snap.books.safe_65);
  assert.deepEqual(snap.books.safe_65.allTime.unavailable, {});
  assert.deepEqual(snap.books.safe_65.allTime.rejections, {});
  assert.deepEqual(snap.books.safe_65.allTime.exits, {});

  const saved = JSON.parse((await kvGet("paper_telemetry_v1")) ?? "null") as {
    books: Record<string, { unavailable?: Record<string, number>; rejections?: Record<string, number> }>;
  };
  assert.equal(saved.books.desk.unavailable?.prior_rugs, 1);
  assert.ok(saved.books.safe_65);
  assert.deepEqual(saved.books.safe_65.unavailable, {});
});
