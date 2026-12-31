import type { ModuleId } from "./types";
import { noteDexCall, noteRateLimit, parseRetryAfter, schedule } from "./limiter";
import { recordFailure, recordSuccess } from "./telemetry/registry";

const UA = "SolanaRadar/1.0 (+https://github.com/stefancristianbuta/Solana-Radar)";

export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url.split("?")[0] ?? url;
  }
}

export class HttpError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function withRetry<T>(module: ModuleId, run: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await run();
    } catch (err) {
      lastErr = err;
      const limited = err instanceof HttpError && err.status === 429;
      if (limited) noteRateLimit(module, err.retryAfterMs);
      const maxAttempts = module === "geckoterminal" ? 1 : 3;
      if (!limited || attempt >= maxAttempts - 1) break;
      const wait = Math.max(err.retryAfterMs ?? 0, 800 * 2 ** attempt) + Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

export async function fetchJson<T>(
  module: ModuleId,
  url: string,
  opts: {
    timeoutMs?: number;
    headers?: Record<string, string>;
    method?: string;
    body?: string;
    items?: (value: T) => number;
    priority?: number;
    quietAbort?: boolean;
  } = {},
): Promise<T> {
  return schedule(module, { key: `${opts.method ?? "GET"}:${url}`, priority: opts.priority ?? 5 }, () =>
    withRetry(module, async () => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
      try {
        if (module === "dexscreener") noteDexCall();
        const res = await fetch(url, {
          method: opts.method ?? "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": UA,
            ...(opts.headers ?? {}),
          },
          body: opts.body,
          signal: ctrl.signal,
          cache: "no-store",
        });
        if (res.status === 429) {
          throw new HttpError(429, `429 rate limit from ${module}`, parseRetryAfter(res.headers.get("retry-after")));
        }
        if (!res.ok) {
          throw new HttpError(res.status, `${module} HTTP ${res.status} for ${redactUrl(url)}`);
        }
        const value = (await res.json()) as T;
        recordSuccess(module, {
          latencyMs: Date.now() - t0,
          items: opts.items ? opts.items(value) : undefined,
        });
        return value;
      } catch (err) {
        const rateLimited =
          (err instanceof HttpError && err.status === 429) ||
          (err instanceof Error && /429|rate.?limit/i.test(err.message));
        const aborted = err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message));
        if (!(opts.quietAbort && aborted)) {
          recordFailure(module, err, { latencyMs: Date.now() - t0, rateLimited });
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

export async function fetchBuffer(
  module: ModuleId,
  url: string,
  timeoutMs = 10_000,
): Promise<{ buf: Buffer; contentType: string }> {
  return schedule(module, { key: `BUF:${url}`, priority: 2 }, () =>
    withRetry(module, async () => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": UA, Accept: "image/*,*/*" },
          signal: ctrl.signal,
          cache: "no-store",
          redirect: "follow",
        });
        if (res.status === 429) {
          throw new HttpError(429, `429 rate limit from ${module}`, parseRetryAfter(res.headers.get("retry-after")));
        }
        if (!res.ok) throw new HttpError(res.status, `${module} HTTP ${res.status}`);
        const contentType = res.headers.get("content-type") || "image/png";
        const arr = Buffer.from(await res.arrayBuffer());
        if (arr.length < 32 || arr.length > 1_500_000) {
          throw new Error(`logo payload size ${arr.length}`);
        }
        recordSuccess(module, { latencyMs: Date.now() - t0, items: 1 });
        return { buf: arr, contentType };
      } catch (err) {
        const rateLimited = err instanceof HttpError && err.status === 429;
        recordFailure(module, err, { latencyMs: Date.now() - t0, rateLimited });
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

export function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
