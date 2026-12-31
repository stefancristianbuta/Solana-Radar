import { cacheStats } from "./cache";
import { paperRuntime, readPaperStrategyVersion } from "./paper/engine";
import { paperTelemetrySnapshot, setPaperStrategyVersion } from "./paper/telemetry";
import { dbKindHint } from "./db";
import { envFlags } from "./envinfo";
import { feedMeta, startFeedLoop } from "./feed";
import { limiterSnapshot } from "./limiter";
import { snapshotAll, startedAt } from "./telemetry/registry";
import type { HealthPayload } from "./types";

export async function buildHealth(): Promise<HealthPayload> {
  startFeedLoop();
  const modules = snapshotAll();
  const strategyVersion = await readPaperStrategyVersion();
  if (strategyVersion) setPaperStrategyVersion(strategyVersion);
  const paperTelemetry = paperTelemetrySnapshot();
  if (modules.paper) {
    modules.paper = {
      ...modules.paper,
      status: paperTelemetry.status === "idle" ? modules.paper.status : paperTelemetry.status,
      lastError: paperTelemetry.lastError ?? modules.paper.lastError,
    };
    if (paperTelemetry.status === "degraded") modules.paper.status = "degraded";
  }
  const meta = feedMeta();
  const age = meta.updatedAt ? Date.now() - Date.parse(meta.updatedAt) : null;
  const uptime = Date.now() - startedAt();
  const coreDown =
    (modules.dexscreener?.status === "down" && modules.jupiter?.status === "down") ||
    modules.feed?.status === "down";

  let status: HealthPayload["status"] = "ok";
  if (uptime > 90_000 && meta.tokenCount === 0 && coreDown) status = "unhealthy";
  else if (coreDown || (age != null && age > 180_000) || (uptime > 90_000 && meta.tokenCount === 0)) {
    status = "degraded";
  }

  return {
    status,
    uptimeSec: Math.round(uptime / 1000),
    startedAt: new Date(startedAt()).toISOString(),
    feedUpdatedAt: meta.updatedAt,
    tokenCount: meta.tokenCount,
    modules,
    quality: meta.quality,
    env: envFlags(),
    db: dbKindHint(),
    limiter: limiterSnapshot(),
    cache: cacheStats(),
    memory: {
      rss: process.memoryUsage().rss,
      heapUsed: process.memoryUsage().heapUsed,
      heapTotal: process.memoryUsage().heapTotal,
    },
    paper: { ...paperRuntime(), telemetry: paperTelemetry, control: await import("./paper/control").then((mod) => mod.readPaperControl()) },
  };
}
