import type { ModuleId } from "./types";
import { recordFailure, recordSuccess } from "./telemetry/registry";

const UA = "SolanaRadar/1.0 (+https://github.com/stefancristianbuta/Solana-Radar)";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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
  } = {},
): Promise<T> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12_000);
  try {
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
      throw new HttpError(429, `429 rate limit from ${module}`);
    }
    if (!res.ok) {
      throw new HttpError(res.status, `${module} HTTP ${res.status} for ${url}`);
    }
    const value = (await res.json()) as T;
    recordSuccess(module, {
      latencyMs: Date.now() - t0,
      items: opts.items ? opts.items(value) : undefined,
      cacheHit: false,
    });
    return value;
  } catch (err) {
    const rateLimited =
      (err instanceof HttpError && err.status === 429) ||
      (err instanceof Error && /429|rate.?limit/i.test(err.message));
    recordFailure(module, err, { latencyMs: Date.now() - t0, rateLimited });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBuffer(
  module: ModuleId,
  url: string,
  timeoutMs = 10_000,
): Promise<{ buf: Buffer; contentType: string }> {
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
    if (res.status === 429) throw new HttpError(429, `429 rate limit from ${module}`);
    if (!res.ok) throw new HttpError(res.status, `${module} HTTP ${res.status}`);
    const contentType = res.headers.get("content-type") || "image/png";
    const arr = Buffer.from(await res.arrayBuffer());
    if (arr.length < 32 || arr.length > 2_500_000) {
      throw new Error(`logo payload size ${arr.length}`);
    }
    recordSuccess(module, { latencyMs: Date.now() - t0, items: 1, cacheHit: false });
    return { buf: arr, contentType };
  } catch (err) {
    const rateLimited = err instanceof HttpError && err.status === 429;
    recordFailure(module, err, { latencyMs: Date.now() - t0, rateLimited });
    throw err;
  } finally {
    clearTimeout(timer);
  }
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
