import type { ModuleHealth, ModuleId, ModuleStatus } from "../types";
import { paperTelemetrySnapshot } from "../paper/telemetry";
import { log } from "./log";

export const MODULES: ModuleId[] = [
  "dexscreener",
  "geckoterminal",
  "rugcheck",
  "jupiter",
  "pumpfun",
  "carbium",
  "metaplex",
  "helius",
  "birdeye",
  "logos",
  "scoring",
  "feed",
  "api.feed",
  "api.token",
  "api.health",
  "api.metrics",
  "api.status",
  "api.logo",
  "solana",
  "x",
  "db",
  "history",
  "telegram",
  "telegram.poll",
  "manipulation",
  "smartmoney",
  "helius.stream",
  "push",
  "api.track",
  "api.push",
  "api.watch",
  "api.scan",
  "paper",
  "api.paper",
];

interface ModuleState {
  id: ModuleId;
  enabled: boolean;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  errorCount: number;
  successCount: number;
  lastLatencyMs: number | null;
  latencySumMs: number;
  latencyCount: number;
  rateLimitHits: number;
  cacheHits: number;
  cacheMisses: number;
  itemsProcessed: number;
}

function empty(id: ModuleId, enabled = true): ModuleState {
  return {
    id,
    enabled,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    errorCount: 0,
    successCount: 0,
    lastLatencyMs: null,
    latencySumMs: 0,
    latencyCount: 0,
    rateLimitHits: 0,
    cacheHits: 0,
    cacheMisses: 0,
    itemsProcessed: 0,
  };
}

const g = globalThis as typeof globalThis & {
  __radarTelemetry?: Map<ModuleId, ModuleState>;
  __radarStartedAt?: number;
};

function store(): Map<ModuleId, ModuleState> {
  if (!g.__radarTelemetry) {
    g.__radarTelemetry = new Map();
    g.__radarStartedAt = Date.now();
    for (const id of MODULES) {
      const enabled =
        id === "helius" || id === "helius.stream"
          ? Boolean(process.env.HELIUS_API_KEY)
          : id === "birdeye"
            ? false
            : id === "telegram" || id === "telegram.poll"
              ? Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID)
              : id === "x"
                ? false
                : id === "smartmoney"
                  ? Boolean(process.env.SMART_MONEY_WALLETS)
                  : id === "metaplex"
                    ? false
                    : id === "paper"
                      ? !["0", "false", "no", "off"].includes((process.env.PAPER_TRADING_ENABLED || "true").toLowerCase())
                      : true;
      g.__radarTelemetry.set(id, empty(id, enabled));
    }
  }
  return g.__radarTelemetry;
}

function state(id: ModuleId): ModuleState {
  const map = store();
  let s = map.get(id);
  if (!s) {
    s = empty(id);
    map.set(id, s);
  }
  return s;
}

export function startedAt(): number {
  store();
  return g.__radarStartedAt ?? Date.now();
}

export function recordCache(id: ModuleId, hit: boolean): void {
  const s = state(id);
  if (hit) s.cacheHits += 1;
  else s.cacheMisses += 1;
}

export function recordSuccess(
  id: ModuleId,
  opts: { latencyMs: number; items?: number; cacheHit?: boolean },
): void {
  const s = state(id);
  s.successCount += 1;
  s.lastSuccessAt = Date.now();
  s.lastLatencyMs = opts.latencyMs;
  s.latencySumMs += opts.latencyMs;
  s.latencyCount += 1;
  if (opts.items) s.itemsProcessed += opts.items;
  if (opts.cacheHit === true) s.cacheHits += 1;
  if (opts.cacheHit === false) s.cacheMisses += 1;
  maybeLogSummary();
}

const summaryState = globalThis as typeof globalThis & { __radarTelemetrySummaryAt?: number };

function maybeLogSummary(): void {
  const now = Date.now();
  if (summaryState.__radarTelemetrySummaryAt && now - summaryState.__radarTelemetrySummaryAt < 60_000) return;
  summaryState.__radarTelemetrySummaryAt = now;
  const modules = snapshotAll();
  const brief = Object.values(modules)
    .filter((m) => m.successCount || m.errorCount)
    .map((m) => `${m.id}:${m.status}:${m.successCount}/${m.errorCount}`);
  log("info", "feed", "telemetry_summary", { modules: brief.join(",") });
}

export function recordRateLimitHit(id: ModuleId): void {
  const s = state(id);
  s.rateLimitHits += 1;
}

export function recordFailure(
  id: ModuleId,
  error: unknown,
  opts: { latencyMs?: number; rateLimited?: boolean } = {},
): void {
  const s = state(id);
  s.errorCount += 1;
  s.lastFailureAt = Date.now();
  s.lastError = error instanceof Error ? error.message : String(error);
  if (opts.latencyMs != null) {
    s.lastLatencyMs = opts.latencyMs;
    s.latencySumMs += opts.latencyMs;
    s.latencyCount += 1;
  }
  // Rate-limit hits are counted once in the limiter when a 429 is observed.
  log(opts.rateLimited ? "warn" : "error", id, opts.rateLimited ? "rate_limited" : "failure", {
    latencyMs: opts.latencyMs != null ? Math.round(opts.latencyMs) : null,
    error: s.lastError,
    rateLimitHits: s.rateLimitHits,
  });
}

const ON_DEMAND = new Set<ModuleId>(["logos", "carbium", "db", "telegram", "api.logo", "api.token", "api.track", "api.push", "api.scan", "api.paper"]);

function deriveStatus(s: ModuleState): ModuleStatus {
  if (!s.enabled) return "disabled";
  if (!s.lastSuccessAt && !s.lastFailureAt) return "idle";
  if (s.successCount === 0 && s.errorCount > 0) {
    const failAge = s.lastFailureAt != null ? Date.now() - s.lastFailureAt : 0;
    return failAge < 60_000 && s.errorCount >= 3 ? "down" : "degraded";
  }
  const now = Date.now();
  const successAge = s.lastSuccessAt != null ? now - s.lastSuccessAt : Number.POSITIVE_INFINITY;
  const failAge = s.lastFailureAt != null ? now - s.lastFailureAt : Number.POSITIVE_INFINITY;
  const failedAfterSuccess =
    s.lastFailureAt != null && (s.lastSuccessAt == null || s.lastFailureAt > s.lastSuccessAt);
  if (failedAfterSuccess && failAge < 180_000) {
    return failAge < 60_000 && s.errorCount >= 3 && successAge >= 180_000 ? "down" : "degraded";
  }
  if (ON_DEMAND.has(s.id) && s.lastSuccessAt && !failedAfterSuccess) return "ok";
  if (successAge < 180_000) return "ok";
  if (failAge < 180_000) return "degraded";
  if (s.lastSuccessAt && successAge >= 180_000) return "degraded";
  return "idle";
}

export function snapshotModule(id: ModuleId): ModuleHealth {
  const s = state(id);
  if (id === "paper") {
    const paper = paperTelemetrySnapshot();
    const base = snapshotModuleBase(s);
    if (paper.status === "degraded" || paper.status === "disabled") {
      return { ...base, status: paper.status, lastError: paper.lastError ?? base.lastError };
    }
    return base;
  }
  return snapshotModuleBase(s);
}

function snapshotModuleBase(s: ModuleState): ModuleHealth {
  const lookups = s.cacheHits + s.cacheMisses;
  return {
    id: s.id,
    status: deriveStatus(s),
    enabled: s.enabled,
    lastSuccessAt: s.lastSuccessAt ? new Date(s.lastSuccessAt).toISOString() : null,
    lastFailureAt: s.lastFailureAt ? new Date(s.lastFailureAt).toISOString() : null,
    lastError: s.lastError,
    errorCount: s.errorCount,
    successCount: s.successCount,
    lastLatencyMs: s.lastLatencyMs,
    avgLatencyMs: s.latencyCount ? Math.round(s.latencySumMs / s.latencyCount) : null,
    rateLimitHits: s.rateLimitHits,
    cacheHits: s.cacheHits,
    cacheMisses: s.cacheMisses,
    cacheHitRate: lookups ? Number((s.cacheHits / lookups).toFixed(3)) : null,
    itemsProcessed: s.itemsProcessed,
  };
}

export function snapshotAll(): Record<string, ModuleHealth> {
  const out: Record<string, ModuleHealth> = {};
  for (const id of MODULES) out[id] = snapshotModule(id);
  return out;
}

export function prometheusMetrics(): string {
  const lines: string[] = [
    "# HELP solana_radar_module_up 1 if module is not down",
    "# TYPE solana_radar_module_up gauge",
    "# HELP solana_radar_module_status Numeric status: 2 ok, 1 degraded/idle, 0 down, -1 disabled",
    "# TYPE solana_radar_module_status gauge",
    "# HELP solana_radar_module_errors_total Module error count",
    "# TYPE solana_radar_module_errors_total counter",
    "# HELP solana_radar_module_success_total Module success count",
    "# TYPE solana_radar_module_success_total counter",
    "# HELP solana_radar_module_latency_ms Last observed latency",
    "# TYPE solana_radar_module_latency_ms gauge",
    "# HELP solana_radar_module_rate_limit_hits_total Rate-limit responses",
    "# TYPE solana_radar_module_rate_limit_hits_total counter",
    "# HELP solana_radar_module_cache_hits_total Cache hits",
    "# TYPE solana_radar_module_cache_hits_total counter",
    "# HELP solana_radar_module_cache_misses_total Cache misses",
    "# TYPE solana_radar_module_cache_misses_total counter",
    "# HELP solana_radar_module_items_processed_total Items processed",
    "# TYPE solana_radar_module_items_processed_total counter",
  ];

  const statusNum = (st: ModuleStatus): number => {
    if (st === "ok") return 2;
    if (st === "degraded" || st === "idle") return 1;
    if (st === "disabled") return -1;
    return 0;
  };

  for (const id of MODULES) {
    const m = snapshotModule(id);
    const labels = `module="${id}"`;
    const up = m.status === "down" ? 0 : 1;
    lines.push(`solana_radar_module_up{${labels}} ${up}`);
    lines.push(`solana_radar_module_status{${labels}} ${statusNum(m.status)}`);
    lines.push(`solana_radar_module_errors_total{${labels}} ${m.errorCount}`);
    lines.push(`solana_radar_module_success_total{${labels}} ${m.successCount}`);
    lines.push(`solana_radar_module_latency_ms{${labels}} ${m.lastLatencyMs ?? 0}`);
    lines.push(`solana_radar_module_rate_limit_hits_total{${labels}} ${m.rateLimitHits}`);
    lines.push(`solana_radar_module_cache_hits_total{${labels}} ${m.cacheHits}`);
    lines.push(`solana_radar_module_cache_misses_total{${labels}} ${m.cacheMisses}`);
    lines.push(`solana_radar_module_items_processed_total{${labels}} ${m.itemsProcessed}`);
  }

  lines.push("# HELP solana_radar_uptime_seconds Process uptime");
  lines.push("# TYPE solana_radar_uptime_seconds gauge");
  lines.push(`solana_radar_uptime_seconds ${(Date.now() - startedAt()) / 1000}`);
  const paper = (globalThis as typeof globalThis & {
    __radarPaperRuntime?: { enabled: boolean; openPositions: number; trades: number; lastTickAt: string | null };
  }).__radarPaperRuntime;
  lines.push("# HELP solana_radar_paper_enabled 1 if paper trading is enabled");
  lines.push("# TYPE solana_radar_paper_enabled gauge");
  lines.push(`solana_radar_paper_enabled ${paper?.enabled === false ? 0 : 1}`);
  lines.push("# HELP solana_radar_paper_open_positions Open paper positions");
  lines.push("# TYPE solana_radar_paper_open_positions gauge");
  lines.push(`solana_radar_paper_open_positions ${paper?.openPositions ?? 0}`);
  lines.push("# HELP solana_radar_paper_trades_total Paper trades recorded");
  lines.push("# TYPE solana_radar_paper_trades_total counter");
  lines.push(`solana_radar_paper_trades_total ${paper?.trades ?? 0}`);
  lines.push("# HELP solana_radar_paper_last_tick_seconds Unix time of the last paper tick");
  lines.push("# TYPE solana_radar_paper_last_tick_seconds gauge");
  lines.push(`solana_radar_paper_last_tick_seconds ${paper?.lastTickAt ? Date.parse(paper.lastTickAt) / 1000 : 0}`);
  const detail = paperTelemetrySnapshot();
  lines.push("# HELP solana_radar_paper_tick_duration_ms Last paper tick duration");
  lines.push("# TYPE solana_radar_paper_tick_duration_ms gauge");
  lines.push(`solana_radar_paper_tick_duration_ms ${detail.lastTickMs ?? 0}`);
  lines.push("# HELP solana_radar_paper_stale_positions Open paper positions priced on stale data");
  lines.push("# TYPE solana_radar_paper_stale_positions gauge");
  lines.push(`solana_radar_paper_stale_positions ${detail.stalePositions}`);
  lines.push(`solana_radar_paper_absurd_rejected_total{window="since_boot"} ${detail.absurdRejected.sinceBoot}`);
  lines.push(`solana_radar_paper_absurd_rejected_total{window="all_time"} ${detail.absurdRejected.allTime}`);
  lines.push(`solana_radar_paper_stale_rejected_total{window="since_boot"} ${detail.staleRejected.sinceBoot}`);
  lines.push(`solana_radar_paper_stale_rejected_total{window="all_time"} ${detail.staleRejected.allTime}`);
  lines.push(`solana_radar_paper_db_write_errors_total{window="since_boot"} ${detail.dbWriteErrors.sinceBoot}`);
  lines.push(`solana_radar_paper_db_write_errors_total{window="all_time"} ${detail.dbWriteErrors.allTime}`);
  lines.push(`solana_radar_paper_telegram_ok_total{window="since_boot"} ${detail.telegramOk.sinceBoot}`);
  lines.push(`solana_radar_paper_telegram_fail_total{window="since_boot"} ${detail.telegramFail.sinceBoot}`);
  lines.push(`solana_radar_paper_telegram_ok_total{window="all_time"} ${detail.telegramOk.allTime}`);
  lines.push(`solana_radar_paper_telegram_fail_total{window="all_time"} ${detail.telegramFail.allTime}`);
  for (const [book, stats] of Object.entries(detail.books)) {
    lines.push(`solana_radar_paper_candidates{book="${book}",window="last_tick"} ${stats.lastTick.candidates}`);
    lines.push(`solana_radar_paper_entries{book="${book}",window="last_tick"} ${stats.lastTick.entries}`);
    lines.push(`solana_radar_paper_entries{book="${book}",window="since_boot"} ${stats.sinceBoot.entries}`);
    lines.push(`solana_radar_paper_entries{book="${book}",window="all_time"} ${stats.allTime.entries}`);
    for (const [reason, count] of Object.entries(stats.lastTick.rejections)) {
      lines.push(`solana_radar_paper_rejections{book="${book}",reason="${reason}",window="last_tick"} ${count}`);
    }
    for (const [reason, count] of Object.entries(stats.sinceBoot.exits)) {
      lines.push(`solana_radar_paper_exits{book="${book}",reason="${reason}",window="since_boot"} ${count}`);
    }
  }
  for (const position of detail.positions) {
    lines.push(
      `solana_radar_paper_quote_age_ms{book="${position.strategy}",mint="${position.mint}",source="${position.source}",stale="${position.stale ? 1 : 0}"} ${position.quoteAgeMs ?? -1}`,
    );
  }
  return lines.join("\n") + "\n";
}

export async function timed<T>(
  id: ModuleId,
  fn: () => Promise<T>,
  items?: (value: T) => number,
): Promise<T> {
  const t0 = Date.now();
  try {
    const value = await fn();
    recordSuccess(id, {
      latencyMs: Date.now() - t0,
      items: items ? items(value) : undefined,
    });
    return value;
  } catch (err) {
    const rateLimited = err instanceof Error && /429|rate.?limit/i.test(err.message);
    recordFailure(id, err, { latencyMs: Date.now() - t0, rateLimited });
    throw err;
  }
}
