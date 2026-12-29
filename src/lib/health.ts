import { feedMeta, startFeedLoop } from "./feed";
import { snapshotAll, startedAt } from "./telemetry/registry";
import type { HealthPayload } from "./types";

export function buildHealth(): HealthPayload {
  startFeedLoop();
  const modules = snapshotAll();
  const meta = feedMeta();
  const core = ["dexscreener", "jupiter", "feed"];
  const coreDown = core.every((id) => modules[id]?.status === "down");
  const anyDegraded = Object.values(modules).some((m) => m.status === "degraded" || m.status === "down");
  const age = meta.updatedAt ? Date.now() - Date.parse(meta.updatedAt) : null;
  let status: HealthPayload["status"] = "ok";
  if (coreDown && meta.tokenCount === 0) status = "unhealthy";
  else if (anyDegraded || (age != null && age > 120_000) || meta.tokenCount === 0) status = "degraded";

  return {
    status,
    uptimeSec: Math.round((Date.now() - startedAt()) / 1000),
    startedAt: new Date(startedAt()).toISOString(),
    feedUpdatedAt: meta.updatedAt,
    tokenCount: meta.tokenCount,
    modules,
  };
}
