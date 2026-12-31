import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizePaperAction, normalizePaperMode } from "./control";

test("legacy paused and stopped states map to stopped", () => {
  assert.equal(normalizePaperMode("active"), "active");
  assert.equal(normalizePaperMode("paused"), "stopped");
  assert.equal(normalizePaperMode("stopped"), "stopped");
  assert.equal(normalizePaperMode(null), "active");
  assert.equal(normalizePaperAction("start"), "start");
  assert.equal(normalizePaperAction("resume"), "start");
  assert.equal(normalizePaperAction("stop"), "stop");
  assert.equal(normalizePaperAction("pause"), "stop");
  assert.equal(normalizePaperAction("reset"), "reset");
});

test("persisted paused state reads as stopped and start resumes entries", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paper-control-"));
  process.env.SQLITE_PATH = path.join(dir, "control.sqlite");
  delete process.env.DATABASE_URL;
  delete process.env.PGHOST;
  delete process.env.POSTGRES_HOST;
  process.env.PAPER_TRADING_ENABLED = "1";

  const { kvSet } = await import("../db");
  const control = await import("./control");
  await kvSet("paper_control_state", JSON.stringify({ mode: "paused", by: "telegram", at: "2026-12-31T12:00:00.000Z", source: "telegram" }));

  const paused = await control.readPaperControl();
  assert.equal(paused.mode, "stopped");
  assert.equal(await control.paperEntriesAllowed(), false);

  const started = await control.applyPaperControl("start", "web", "web");
  assert.equal(started.mode, "active");
  assert.equal(started.by, "web");
  assert.equal(await control.paperEntriesAllowed(), true);

  const stopped = await control.applyPaperControl("stop", "web", "web");
  assert.equal(stopped.mode, "stopped");
  assert.equal(await control.paperEntriesAllowed(), false);
});
