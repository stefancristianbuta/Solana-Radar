import { kvGet, kvSet } from "../db";
import { dexCallsLastMinute, dexscreenerPausedMs } from "../limiter";
import { paperConfig } from "./config";
import { STRATEGIES, type StrategyId } from "./strategies";

export interface InsiderGraphTelemetry {
  samples: number;
  max: number;
  last: number | null;
}

export interface BookCounters {
  candidates: number;
  entries: number;
  rejections: Record<string, number>;
  exits: Record<string, number>;
  unavailable: Record<string, number>;
  insiderGraph: InsiderGraphTelemetry;
}

export interface PositionQuote {
  strategy: string;
  mint: string;
  symbol: string | null;
  quoteAgeMs: number | null;
  source: string;
  stale: boolean;
}

interface BookState {
  sinceBoot: BookCounters;
  allTime: BookCounters;
  lastTick: BookCounters;
  lastEntryAt: string | null;
  whyNoTrades: string | null;
}

export interface PaperTelemetrySnapshot {
  labels: { sinceBoot: string; allTime: string; lastTick: string };
  lastTickAt: string | null;
  lastTickMs: number | null;
  stalePositions: number;
  absurdRejected: { sinceBoot: number; allTime: number };
  staleRejected: { sinceBoot: number; allTime: number };
  staleWriteOffs: { sinceBoot: number; allTime: number };
  confirmedRugs: { sinceBoot: number; allTime: number };
  dbWriteErrors: { sinceBoot: number; allTime: number };
  telegramOk: { sinceBoot: number; allTime: number };
  telegramFail: { sinceBoot: number; allTime: number };
  lastError: string | null;
  degradedReasons: string[];
  status: "ok" | "degraded" | "disabled" | "idle";
  positions: PositionQuote[];
  books: Record<string, BookState>;
  strategyVersion: string | null;
  reprice: {
    targetMs: number;
    actualMs: number;
    latencyMs: number | null;
    rateLimited: number;
    dexCallsLastMinute: number;
    lastAt: string | null;
  };
}

interface StoredAllTime {
  books: Record<string, BookCounters>;
  absurdRejected: number;
  staleRejected: number;
  staleWriteOffs: number;
  confirmedRugs: number;
  dbWriteErrors: number;
  telegramOk: number;
  telegramFail: number;
}

const g = globalThis as typeof globalThis & {
  __radarPaperTelemetry?: {
    loaded: boolean;
    lastTickAt: string | null;
    lastTickMs: number | null;
    lastError: string | null;
    absurdBoot: number;
    staleBoot: number;
    staleWriteOffBoot: number;
    confirmedRugBoot: number;
    dbBoot: number;
    tgOkBoot: number;
    tgFailBoot: number;
    allTime: StoredAllTime;
    books: Record<string, BookState>;
    positions: PositionQuote[];
    repriceTargetMs: number;
    repriceActualMs: number;
    repriceLatencyMs: number | null;
    repriceRateLimited: number;
    repriceLastAt: string | null;
    repriceBackoffUntil: number;
    strategyVersion: string | null;
  };
};

function emptyInsiderGraph(): InsiderGraphTelemetry {
  return { samples: 0, max: 0, last: null };
}

function emptyBook(): BookCounters {
  return { candidates: 0, entries: 0, rejections: {}, exits: {}, unavailable: {}, insiderGraph: emptyInsiderGraph() };
}

function normalizeInsiderGraph(raw: unknown): InsiderGraphTelemetry {
  const row = raw && typeof raw === "object" ? (raw as Partial<InsiderGraphTelemetry>) : {};
  const last = row.last == null ? null : asCount(row.last);
  return { samples: asCount(row.samples), max: asCount(row.max), last };
}

function emptyStored(): StoredAllTime {
  const books: Record<string, BookCounters> = {};
  for (const strategy of STRATEGIES) books[strategy.id] = emptyBook();
  return {
    books,
    absurdRejected: 0,
    staleRejected: 0,
    staleWriteOffs: 0,
    confirmedRugs: 0,
    dbWriteErrors: 0,
    telegramOk: 0,
    telegramFail: 0,
  };
}

function asCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function copyCounts(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(value);
    if (Number.isFinite(n)) out[key] = n;
  }
  return out;
}

export function normalizeBookCounters(raw: unknown): BookCounters {
  const row = raw && typeof raw === "object" ? (raw as Partial<BookCounters>) : {};
  return {
    candidates: asCount(row.candidates),
    entries: asCount(row.entries),
    rejections: copyCounts(row.rejections),
    exits: copyCounts(row.exits),
    unavailable: copyCounts(row.unavailable),
    insiderGraph: normalizeInsiderGraph(row.insiderGraph),
  };
}

export function mergeStoredTelemetry(parsed: unknown): StoredAllTime {
  const merged = emptyStored();
  if (!parsed || typeof parsed !== "object") return merged;
  const row = parsed as Partial<StoredAllTime> & { books?: Record<string, unknown> };
  const books = row.books && typeof row.books === "object" ? row.books : {};
  for (const strategy of STRATEGIES) {
    merged.books[strategy.id] = normalizeBookCounters(books[strategy.id]);
  }
  merged.absurdRejected = asCount(row.absurdRejected);
  merged.staleRejected = asCount(row.staleRejected);
  merged.staleWriteOffs = asCount(row.staleWriteOffs);
  merged.confirmedRugs = asCount(row.confirmedRugs);
  merged.dbWriteErrors = asCount(row.dbWriteErrors);
  merged.telegramOk = asCount(row.telegramOk);
  merged.telegramFail = asCount(row.telegramFail);
  return merged;
}

function ensureBook(book: BookCounters): BookCounters {
  book.candidates = asCount(book.candidates);
  book.entries = asCount(book.entries);
  if (!book.rejections) book.rejections = {};
  if (!book.exits) book.exits = {};
  if (!book.unavailable) book.unavailable = {};
  if (!book.insiderGraph) book.insiderGraph = emptyInsiderGraph();
  return book;
}

function emptyState() {
  const books: Record<string, BookState> = {};
  for (const strategy of STRATEGIES) {
    books[strategy.id] = {
      sinceBoot: emptyBook(),
      allTime: emptyBook(),
      lastTick: emptyBook(),
      lastEntryAt: null,
      whyNoTrades: null,
    };
  }
  return {
    loaded: false,
    lastTickAt: null,
    lastTickMs: null,
    lastError: null,
    absurdBoot: 0,
    staleBoot: 0,
    staleWriteOffBoot: 0,
    confirmedRugBoot: 0,
    dbBoot: 0,
    tgOkBoot: 0,
    tgFailBoot: 0,
    allTime: emptyStored(),
    books,
    positions: [] as PositionQuote[],
    repriceTargetMs: paperConfig().repriceMs,
    repriceActualMs: paperConfig().repriceMs,
    repriceLatencyMs: null as number | null,
    repriceRateLimited: 0,
    repriceLastAt: null as string | null,
    repriceBackoffUntil: 0,
    strategyVersion: null as string | null,
  };
}

function state() {
  if (!g.__radarPaperTelemetry) g.__radarPaperTelemetry = emptyState();
  return g.__radarPaperTelemetry;
}

function bump(map: Record<string, number> | null | undefined, key: string, n = 1): Record<string, number> {
  const target = map ?? {};
  target[key] = (target[key] ?? 0) + n;
  return target;
}

function addBook(target: BookCounters, source: BookCounters) {
  const dest = ensureBook(target);
  const src = ensureBook(source);
  dest.candidates += src.candidates;
  dest.entries += src.entries;
  for (const [key, value] of Object.entries(src.rejections)) dest.rejections = bump(dest.rejections, key, value);
  for (const [key, value] of Object.entries(src.unavailable)) dest.unavailable = bump(dest.unavailable, key, value);
  dest.insiderGraph.samples += src.insiderGraph.samples;
  dest.insiderGraph.max = Math.max(dest.insiderGraph.max, src.insiderGraph.max);
  if (src.insiderGraph.last != null) dest.insiderGraph.last = src.insiderGraph.last;
}

export function safePaperError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, "bot[redacted]")
    .replace(/\?[^\s]+/g, "")
    .slice(0, 240);
}

export async function loadPaperTelemetry(): Promise<void> {
  const s = state();
  if (s.loaded) return;
  s.loaded = true;
  try {
    const raw = await kvGet("paper_telemetry_v1");
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    s.allTime = mergeStoredTelemetry(parsed);
    for (const strategy of STRATEGIES) {
      s.books[strategy.id] = s.books[strategy.id] ?? {
        sinceBoot: emptyBook(),
        allTime: emptyBook(),
        lastTick: emptyBook(),
        lastEntryAt: null,
        whyNoTrades: null,
      };
      s.books[strategy.id].allTime = s.allTime.books[strategy.id] ?? emptyBook();
      s.books[strategy.id].sinceBoot = ensureBook(s.books[strategy.id].sinceBoot ?? emptyBook());
      s.books[strategy.id].lastTick = ensureBook(s.books[strategy.id].lastTick ?? emptyBook());
    }
  } catch (err) {
    s.lastError = safePaperError(err);
  }
}

export async function resetPaperTelemetry(): Promise<void> {
  const fresh = emptyState();
  fresh.loaded = true;
  g.__radarPaperTelemetry = fresh;
  await savePaperTelemetry();
}

export async function savePaperTelemetry(): Promise<void> {
  const s = state();
  for (const strategy of STRATEGIES) {
    const book = s.books[strategy.id];
    s.allTime.books[strategy.id] = ensureBook(book?.allTime ?? emptyBook());
  }
  await kvSet("paper_telemetry_v1", JSON.stringify(s.allTime));
}

export function beginPaperTick(): void {
  const s = state();
  for (const strategy of STRATEGIES) {
    if (!s.books[strategy.id]) {
      s.books[strategy.id] = {
        sinceBoot: emptyBook(),
        allTime: emptyBook(),
        lastTick: emptyBook(),
        lastEntryAt: null,
        whyNoTrades: null,
      };
    }
    s.books[strategy.id].lastTick = emptyBook();
    ensureBook(s.books[strategy.id].sinceBoot);
    ensureBook(s.books[strategy.id].allTime);
  }
}

export function noteCandidate(strategy: StrategyId): void {
  const book = state().books[strategy];
  if (!book) return;
  book.lastTick.candidates += 1;
}

export function noteRejection(strategy: StrategyId, reason: string): void {
  const book = state().books[strategy];
  if (!book) return;
  book.lastTick.rejections = bump(book.lastTick.rejections, reason);
}

export function noteInsiderGraph(strategy: StrategyId, value: number | null | undefined): void {
  if (value == null || !Number.isFinite(value)) return;
  const book = state().books[strategy];
  if (!book) return;
  const tick = ensureBook(book.lastTick).insiderGraph;
  tick.samples += 1;
  tick.max = Math.max(tick.max, value);
  tick.last = value;
}

export function noteUnavailable(strategy: StrategyId, field: string): void {
  const book = state().books[strategy];
  if (!book) return;
  book.lastTick.unavailable = bump(book.lastTick.unavailable, field);
}

export function setBookLastEntry(strategy: string, at: string | null): void {
  const book = state().books[strategy];
  if (book && at) book.lastEntryAt = at;
}

export function noteEntry(strategy: StrategyId): void {
  const s = state();
  const book = s.books[strategy];
  book.lastTick.entries += 1;
  book.lastEntryAt = new Date().toISOString();
}

export function noteExit(strategy: string, reason: string): void {
  const book = state().books[strategy];
  if (!book) return;
  book.lastTick.exits = bump(book.lastTick.exits, reason);
  book.sinceBoot.exits = bump(book.sinceBoot.exits, reason);
  book.allTime.exits = bump(book.allTime.exits, reason);
}

export function noteAbsurd(): void {
  const s = state();
  s.absurdBoot += 1;
  s.allTime.absurdRejected += 1;
}

export function noteStaleReject(): void {
  const s = state();
  s.staleBoot += 1;
  s.allTime.staleRejected += 1;
}

export function noteStaleWriteOff(): void {
  const s = state();
  s.staleWriteOffBoot = (s.staleWriteOffBoot ?? 0) + 1;
  s.allTime.staleWriteOffs = (s.allTime.staleWriteOffs ?? 0) + 1;
}

export function noteConfirmedRug(): void {
  const s = state();
  s.confirmedRugBoot = (s.confirmedRugBoot ?? 0) + 1;
  s.allTime.confirmedRugs = (s.allTime.confirmedRugs ?? 0) + 1;
}

export function noteDbWriteError(err: unknown): void {
  const s = state();
  s.dbBoot += 1;
  s.allTime.dbWriteErrors += 1;
  s.lastError = safePaperError(err);
}

export function noteTelegram(ok: boolean, err?: unknown): void {
  const s = state();
  if (ok) {
    s.tgOkBoot += 1;
    s.allTime.telegramOk += 1;
    return;
  }
  s.tgFailBoot += 1;
  s.allTime.telegramFail += 1;
  if (err) s.lastError = safePaperError(err);
}

export function notePaperError(err: unknown): void {
  state().lastError = safePaperError(err);
}

export function finishPaperTick(durationMs: number, positions: PositionQuote[]): void {
  const s = state();
  s.lastTickAt = new Date().toISOString();
  s.lastTickMs = durationMs;
  s.positions = positions;
  const hintAfter = Number(process.env.PAPER_HINT_AFTER_MS || 600_000);
  for (const strategy of STRATEGIES) {
    const book = s.books[strategy.id];
    if (!book) continue;
    addBook(book.sinceBoot, book.lastTick);
    addBook(book.allTime, book.lastTick);
    const lastEntry = book.lastEntryAt ? Date.parse(book.lastEntryAt) : null;
    const idleMs = lastEntry == null ? hintAfter : Date.now() - lastEntry;
    if (book.lastTick.entries > 0 || idleMs < hintAfter) {
      book.whyNoTrades = null;
      continue;
    }
    const idleMin = Math.max(1, Math.round(idleMs / 60_000));
    const top = Object.entries(book.lastTick.rejections).sort((a, b) => b[1] - a[1])[0];
    const since = lastEntry == null ? "No entry recorded yet." : `No entry for ${idleMin}m.`;
    book.whyNoTrades = top
      ? `${since} Last tick mostly rejected for ${top[0].replaceAll("_", " ")} (${top[1]}).`
      : `${since} Last tick found no candidates.`;
  }
}

function degradedReasons(snapshotPositions: PositionQuote[]): string[] {
  const cfg = paperConfig();
  const s = state();
  const reasons: string[] = [];
  if (!cfg.enabled) return reasons;
  const refreshMs = Math.max(20_000, Number(process.env.FEED_REFRESH_MS || 30_000));
  if (!s.lastTickAt) reasons.push("no tick yet");
  else if (Date.now() - Date.parse(s.lastTickAt) > Math.max(90_000, refreshMs * 3)) reasons.push("ticks falling behind");
  if (s.lastTickMs != null && s.lastTickMs > refreshMs) reasons.push("tick slower than feed interval");
  const stale = snapshotPositions.filter((row) => row.stale).length;
  if (stale > 0) reasons.push(`${stale} open position${stale === 1 ? "" : "s"} priced on stale data`);
  if (s.dbBoot > 0) reasons.push("database write failure since boot");
  if (s.lastError && s.lastTickAt && Date.now() - Date.parse(s.lastTickAt) < 180_000 && s.dbBoot > 0) {
    reasons.push(s.lastError);
  }
  if (cfg.telegramEnabled && s.tgFailBoot > 0 && s.tgFailBoot >= s.tgOkBoot) reasons.push("telegram sends failing");
  if (s.lastError && reasons.length === 0 && s.lastTickAt == null) reasons.push(s.lastError);
  return [...new Set(reasons)];
}

export function setPaperStrategyVersion(version: string | null): void {
  state().strategyVersion = version;
}

export function paperTelemetrySnapshot(): PaperTelemetrySnapshot {
  const cfg = paperConfig();
  const s = state();
  const reasons = degradedReasons(s.positions);
  let status: PaperTelemetrySnapshot["status"] = "ok";
  if (!cfg.enabled) status = "disabled";
  else if (!s.lastTickAt) status = "idle";
  else if (reasons.length) status = "degraded";
  return {
    labels: {
      sinceBoot: "since boot, resets on restart",
      allTime: "all time, stored in the database",
      lastTick: "last tick only",
    },
    lastTickAt: s.lastTickAt,
    lastTickMs: s.lastTickMs,
    stalePositions: s.positions.filter((row) => row.stale).length,
    absurdRejected: { sinceBoot: s.absurdBoot, allTime: s.allTime.absurdRejected },
    staleRejected: { sinceBoot: s.staleBoot, allTime: s.allTime.staleRejected },
    staleWriteOffs: { sinceBoot: s.staleWriteOffBoot ?? 0, allTime: s.allTime.staleWriteOffs ?? 0 },
    confirmedRugs: { sinceBoot: s.confirmedRugBoot ?? 0, allTime: s.allTime.confirmedRugs ?? 0 },
    dbWriteErrors: { sinceBoot: s.dbBoot, allTime: s.allTime.dbWriteErrors },
    telegramOk: { sinceBoot: s.tgOkBoot, allTime: s.allTime.telegramOk },
    telegramFail: { sinceBoot: s.tgFailBoot, allTime: s.allTime.telegramFail },
    lastError: s.lastError,
    degradedReasons: reasons,
    status,
    positions: s.positions,
    books: s.books,
    strategyVersion: s.strategyVersion ?? null,
    reprice: {
      targetMs: s.repriceTargetMs ?? paperConfig().repriceMs,
      actualMs: s.repriceActualMs ?? paperConfig().repriceMs,
      latencyMs: s.repriceLatencyMs ?? null,
      rateLimited: s.repriceRateLimited ?? 0,
      dexCallsLastMinute: dexCallsLastMinute(),
      lastAt: s.repriceLastAt ?? null,
    },
  };
}

export function currentRepriceMs(): number {
  const s = state();
  const target = paperConfig().repriceMs;
  s.repriceTargetMs = target;
  if (Date.now() < (s.repriceBackoffUntil ?? 0) || dexCallsLastMinute() >= 120 || dexscreenerPausedMs() > 0) {
    return Math.max(2_000, target);
  }
  return target;
}

export function noteReprice(input: {
  intervalMs: number;
  latencyMs: number;
  rateLimited: boolean;
  positions: PositionQuote[];
}): void {
  const s = state();
  const target = paperConfig().repriceMs;
  s.repriceTargetMs = target;
  s.repriceLatencyMs = input.latencyMs;
  s.repriceLastAt = new Date().toISOString();
  s.positions = input.positions;
  if (input.rateLimited) {
    s.repriceRateLimited = (s.repriceRateLimited ?? 0) + 1;
    s.repriceBackoffUntil = Date.now() + 30_000;
  }
}

export function noteRepriceInterval(intervalMs: number): void {
  const s = state();
  if (intervalMs > 0) s.repriceActualMs = intervalMs;
}

const reconcileFlag = globalThis as typeof globalThis & { __radarPaperReconciled?: boolean };

export async function reconcilePaperTelemetryFromDb(): Promise<void> {
  if (reconcileFlag.__radarPaperReconciled) return;
  reconcileFlag.__radarPaperReconciled = true;
  const { getDb } = await import("../db");
  const db = await getDb();
  const buys = await db.all<{ strategy: string; n: number }>(
    "SELECT strategy, COUNT(*) AS n FROM paper_trades WHERE side = 'buy' GROUP BY strategy",
  );
  const sells = await db.all<{ strategy: string; reason: string; n: number }>(
    "SELECT strategy, reason, COUNT(*) AS n FROM paper_trades WHERE side = 'sell' GROUP BY strategy, reason",
  );
  const s = state();
  for (const strategy of STRATEGIES) {
    const book = s.books[strategy.id];
    if (!book) continue;
    const entries = Number(buys.find((row) => row.strategy === strategy.id)?.n ?? 0);
    book.allTime.entries = entries;
    book.sinceBoot.entries = entries;
    const exits: Record<string, number> = {};
    for (const row of sells.filter((item) => item.strategy === strategy.id)) exits[row.reason] = Number(row.n);
    book.allTime.exits = exits;
  }
}

export function paperWhyNoTrades(strategy: string): string | null {
  return state().books[strategy]?.whyNoTrades ?? null;
}
