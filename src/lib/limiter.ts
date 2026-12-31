import type { ModuleId } from "./types";
import { log } from "./telemetry/log";
import { recordRateLimitHit } from "./telemetry/registry";

export interface LimitConfig {
  capacity: number;
  refillPerSec: number;
  minIntervalMs: number;
}

const LIMITS: Record<string, LimitConfig> = {
  geckoterminal: { capacity: 1, refillPerSec: 6 / 60, minIntervalMs: 10_000 },
  jupiter: { capacity: 1, refillPerSec: 0.4, minIntervalMs: 2_500 },
  dexscreener: { capacity: 6, refillPerSec: 3, minIntervalMs: 200 },
  rugcheck: { capacity: 2, refillPerSec: 2, minIntervalMs: 400 },
  pumpfun: { capacity: 1, refillPerSec: 0.4, minIntervalMs: 2_500 },
  carbium: { capacity: 1, refillPerSec: 0.5, minIntervalMs: 2_000 },
  metaplex: { capacity: 1, refillPerSec: 0.3, minIntervalMs: 3_000 },
  logos: { capacity: 3, refillPerSec: 2, minIntervalMs: 250 },
  helius: { capacity: 2, refillPerSec: 1.5, minIntervalMs: 400 },
  birdeye: { capacity: 1, refillPerSec: 0.8, minIntervalMs: 1_200 },
  solana: { capacity: 2, refillPerSec: 1, minIntervalMs: 400 },
  x: { capacity: 1, refillPerSec: 0.2, minIntervalMs: 3_000 },
  telegram: { capacity: 1, refillPerSec: 0.5, minIntervalMs: 1_200 },
};

interface Job<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

interface Bucket {
  tokens: number;
  lastRefill: number;
  lastStart: number;
  pausedUntil: number;
  consecutive429: number;
  queue: Job<unknown>[];
  pumping: boolean;
}

const g = globalThis as typeof globalThis & {
  __radarBuckets?: Map<string, Bucket>;
  __radarInflight?: Map<string, Promise<unknown>>;
};

function buckets(): Map<string, Bucket> {
  if (!g.__radarBuckets) g.__radarBuckets = new Map();
  return g.__radarBuckets;
}

function inflight(): Map<string, Promise<unknown>> {
  if (!g.__radarInflight) g.__radarInflight = new Map();
  return g.__radarInflight;
}

function bucket(source: string): Bucket {
  const map = buckets();
  let b = map.get(source);
  if (!b) {
    const cfg = LIMITS[source] ?? { capacity: 2, refillPerSec: 1, minIntervalMs: 500 };
    b = {
      tokens: cfg.capacity,
      lastRefill: Date.now(),
      lastStart: 0,
      pausedUntil: 0,
      consecutive429: 0,
      queue: [],
      pumping: false,
    };
    map.set(source, b);
  }
  return b;
}

function refill(source: string, b: Bucket): void {
  const cfg = LIMITS[source] ?? { capacity: 2, refillPerSec: 1, minIntervalMs: 500 };
  const now = Date.now();
  const elapsed = (now - b.lastRefill) / 1000;
  b.tokens = Math.min(cfg.capacity, b.tokens + elapsed * cfg.refillPerSec);
  b.lastRefill = now;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pump(source: string): Promise<void> {
  const b = bucket(source);
  if (b.pumping) return;
  b.pumping = true;
  const cfg = LIMITS[source] ?? { capacity: 2, refillPerSec: 1, minIntervalMs: 500 };
  try {
    while (b.queue.length) {
      const now = Date.now();
      if (now < b.pausedUntil) {
        await sleep(Math.min(1_000, b.pausedUntil - now));
        continue;
      }
      refill(source, b);
      const waitInterval = cfg.minIntervalMs - (now - b.lastStart);
      if (b.tokens < 1 || waitInterval > 0) {
        const waitTokens = b.tokens < 1 ? ((1 - b.tokens) / cfg.refillPerSec) * 1000 : 0;
        await sleep(Math.max(25, Math.min(1_000, Math.max(waitInterval, waitTokens))));
        continue;
      }
      b.queue.sort((a, c) => c.priority - a.priority);
      const job = b.queue.shift();
      if (!job) break;
      b.tokens -= 1;
      b.lastStart = Date.now();
      try {
        const value = await job.run();
        b.consecutive429 = 0;
        job.resolve(value);
      } catch (err) {
        job.reject(err);
      }
    }
  } finally {
    b.pumping = false;
    if (b.queue.length) void pump(source);
  }
}

export function noteRateLimit(source: string, retryAfterMs?: number): void {
  const b = bucket(source);
  b.consecutive429 += 1;
  const backoff = Math.min(60_000, 1_000 * 2 ** Math.min(b.consecutive429, 5));
  const jitter = Math.floor(Math.random() * 400);
  const wait = Math.max(retryAfterMs ?? 0, backoff) + jitter;
  b.pausedUntil = Math.max(b.pausedUntil, Date.now() + wait);
  b.tokens = 0;
  recordRateLimitHit(source as ModuleId);
  log("warn", source, "backoff", { waitMs: wait, consecutive429: b.consecutive429 });
}

export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

export function schedule<T>(
  source: string,
  opts: { key?: string; priority?: number },
  run: () => Promise<T>,
): Promise<T> {
  const key = opts.key ? `${source}:${opts.key}` : null;
  if (key) {
    const existing = inflight().get(key);
    if (existing) return existing as Promise<T>;
  }

  const promise = new Promise<T>((resolve, reject) => {
    const b = bucket(source);
    b.queue.push({
      priority: opts.priority ?? 0,
      run: run as () => Promise<unknown>,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    void pump(source);
  }).finally(() => {
    if (key) inflight().delete(key);
  });

  if (key) inflight().set(key, promise);
  return promise;
}

const dexGlobal = globalThis as typeof globalThis & { __radarDexCalls?: number[] };

function dexCalls(): number[] {
  if (!dexGlobal.__radarDexCalls) dexGlobal.__radarDexCalls = [];
  return dexGlobal.__radarDexCalls;
}

export function noteDexCall(): void {
  const calls = dexCalls();
  const now = Date.now();
  calls.push(now);
  while (calls.length && now - calls[0] > 60_000) calls.shift();
  if (calls.length > 240) calls.splice(0, calls.length - 240);
}

export function dexCallsLastMinute(): number {
  const calls = dexCalls();
  const now = Date.now();
  while (calls.length && now - calls[0] > 60_000) calls.shift();
  return calls.length;
}

export function dexscreenerPausedMs(): number {
  return Math.max(0, bucket("dexscreener").pausedUntil - Date.now());
}

export function limiterSnapshot(): Record<string, { queued: number; pausedMs: number; tokens: number }> {
  const out: Record<string, { queued: number; pausedMs: number; tokens: number }> = {};
  for (const [source, b] of buckets()) {
    out[source] = {
      queued: b.queue.length,
      pausedMs: Math.max(0, b.pausedUntil - Date.now()),
      tokens: Number(b.tokens.toFixed(2)),
    };
  }
  return out;
}
