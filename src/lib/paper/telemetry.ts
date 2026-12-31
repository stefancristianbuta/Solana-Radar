import { kvGet, kvSet } from "../db";
import { paperConfig } from "./config";
import { STRATEGIES, type StrategyId } from "./strategies";

export interface BookCounters {
  candidates: number;
  entries: number;
  rejections: Record<string, number>;
  exits: Record<string, number>;
  unavailable: Record<string, number>;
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
  };
};

function emptyBook(): BookCounters {
  return { candidates: 0, entries: 0, rejections: {}, exits: {}, unavailable: {} };
}

function emptyState() {
  const books: Record<string, BookState> = {};
  const storedBooks: Record<string, BookCounters> = {};
  for (const strategy of STRATEGIES) {
    books[strategy.id] = {
      sinceBoot: emptyBook(),
      allTime: emptyBook(),
      lastTick: emptyBook(),
      lastEntryAt: null,
      whyNoTrades: null,
    };
    storedBooks[strategy.id] = emptyBook();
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
    allTime: { books: storedBooks, absurdRejected: 0, staleRejected: 0, staleWriteOffs: 0, confirmedRugs: 0, dbWriteErrors: 0, telegramOk: 0, telegramFail: 0 },
    books,
    positions: [] as PositionQuote[],
  };
}

function state() {
  if (!g.__radarPaperTelemetry) g.__radarPaperTelemetry = emptyState();
  return g.__radarPaperTelemetry;
}

function bump(map: Record<string, number>, key: string, n = 1) {
  map[key] = (map[key] ?? 0) + n;
}

function addBook(target: BookCounters, source: BookCounters) {
  target.candidates += source.candidates;
  target.entries += source.entries;
  for (const [key, value] of Object.entries(source.rejections)) bump(target.rejections, key, value);
  for (const [key, value] of Object.entries(source.exits)) bump(target.exits, key, value);
  for (const [key, value] of Object.entries(source.unavailable ?? {})) bump(target.unavailable, key, value);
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
    const parsed = JSON.parse(raw) as StoredAllTime;
    s.allTime = {
      books: { ...s.allTime.books, ...(parsed.books ?? {}) },
      absurdRejected: parsed.absurdRejected ?? 0,
      staleRejected: parsed.staleRejected ?? 0,
      staleWriteOffs: parsed.staleWriteOffs ?? 0,
      confirmedRugs: parsed.confirmedRugs ?? 0,
      dbWriteErrors: parsed.dbWriteErrors ?? 0,
      telegramOk: parsed.telegramOk ?? 0,
      telegramFail: parsed.telegramFail ?? 0,
    };
    for (const strategy of STRATEGIES) {
      s.books[strategy.id].allTime = s.allTime.books[strategy.id] ?? emptyBook();
    }
  } catch (err) {
    s.lastError = safePaperError(err);
  }
}

export async function savePaperTelemetry(): Promise<void> {
  const s = state();
  for (const strategy of STRATEGIES) s.allTime.books[strategy.id] = s.books[strategy.id].allTime;
  await kvSet("paper_telemetry_v1", JSON.stringify(s.allTime));
}

export function beginPaperTick(): void {
  const s = state();
  for (const strategy of STRATEGIES) s.books[strategy.id].lastTick = emptyBook();
}

export function noteCandidate(strategy: StrategyId): void {
  const book = state().books[strategy];
  book.lastTick.candidates += 1;
}

export function noteRejection(strategy: StrategyId, reason: string): void {
  const book = state().books[strategy];
  bump(book.lastTick.rejections, reason);
}

export function noteUnavailable(strategy: StrategyId, field: string): void {
  const book = state().books[strategy];
  if (!book.lastTick.unavailable) book.lastTick.unavailable = {};
  bump(book.lastTick.unavailable, field);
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
  bump(book.lastTick.exits, reason);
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
  };
}

export function paperWhyNoTrades(strategy: string): string | null {
  return state().books[strategy]?.whyNoTrades ?? null;
}
