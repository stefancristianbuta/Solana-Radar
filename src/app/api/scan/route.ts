import { NextResponse } from "next/server";
import { getCachedToken, startFeedLoop } from "@/lib/feed";
import { evaluateQuality } from "@/lib/quality";
import { telegramEligible } from "@/lib/rug";
import { isEarlyCoin } from "@/lib/history";
import { extractMint, resolveMint, scanMint, type ScanResult } from "@/lib/scan";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const g = globalThis as typeof globalThis & {
  __radarScanHits?: Map<string, number[]>;
  __radarScanCache?: Map<string, { at: number; body: unknown; status: number }>;
};

function hits(): Map<string, number[]> {
  if (!g.__radarScanHits) g.__radarScanHits = new Map();
  return g.__radarScanHits;
}

function cache(): Map<string, { at: number; body: unknown; status: number }> {
  if (!g.__radarScanCache) g.__radarScanCache = new Map();
  return g.__radarScanCache;
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return req.headers.get("x-real-ip") || "unknown";
}

function allowed(ip: string): boolean {
  const now = Date.now();
  const recent = (hits().get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) {
    hits().set(ip, recent);
    return false;
  }
  recent.push(now);
  hits().set(ip, recent);
  if (hits().size > 500) {
    const first = hits().keys().next().value;
    if (first) hits().delete(first);
  }
  return true;
}

export async function GET(req: Request) {
  const ip = clientIp(req);
  if (!allowed(ip)) {
    return NextResponse.json({ error: "Too many scans. Try again in a minute." }, { status: 429 });
  }
  const ca = new URL(req.url).searchParams.get("ca") || "";
  startFeedLoop();
  const rawKey = `raw:${ca.trim()}`;
  const rawHit = cache().get(rawKey);
  if (rawHit && Date.now() - rawHit.at < 60_000) {
    return NextResponse.json(rawHit.body, { status: rawHit.status, headers: { "Cache-Control": "no-store", "X-Scan-Cache": "hit" } });
  }
  const candidate = extractMint(ca);
  if (candidate) {
    const cachedCandidate = cache().get(candidate);
    if (cachedCandidate && Date.now() - cachedCandidate.at < 60_000) {
      return NextResponse.json(cachedCandidate.body, { status: cachedCandidate.status, headers: { "Cache-Control": "no-store", "X-Scan-Cache": "hit" } });
    }
    const feedCandidate = getCachedToken(candidate);
    if (feedCandidate?.token?.safety?.sources?.includes("rugcheck")) {
      const token = feedCandidate.token;
      const decision = evaluateQuality(token, { stay: false });
      const body: ScanResult = {
        mint: candidate,
        token,
        chartUrl: feedCandidate.chartUrl,
        filterReasons: decision.reasons,
        wouldAlert:
          telegramEligible(token) &&
          isEarlyCoin(token) &&
          (token.ageMs == null || token.ageMs <= Number(process.env.TELEGRAM_MAX_AGE_H || 6) * 3_600_000),
        early: isEarlyCoin(token) && (token.ageMs == null || token.ageMs <= 2 * 3_600_000),
        late: !isEarlyCoin(token),
      };
      cache().set(candidate, { at: Date.now(), body, status: 200 });
      cache().set(rawKey, { at: Date.now(), body, status: 200 });
      return NextResponse.json(body, { headers: { "Cache-Control": "no-store", "X-Scan-Cache": "feed" } });
    }
  }
  const mint = await resolveMint(ca);
  if (!mint) {
    return NextResponse.json({ error: "Paste a Solana mint or a DexScreener, pump.fun, GeckoTerminal, Birdeye, or Solscan URL." }, { status: 400 });
  }
  const cached = cache().get(mint);
  if (cached && Date.now() - cached.at < 60_000) {
    cache().set(rawKey, cached);
    return NextResponse.json(cached.body, { status: cached.status, headers: { "Cache-Control": "no-store", "X-Scan-Cache": "hit" } });
  }
  const feedHit = getCachedToken(mint);
  if (feedHit?.token?.safety?.sources?.includes("rugcheck")) {
    const token = feedHit.token;
    const decision = evaluateQuality(token, { stay: false });
    const body: ScanResult = {
      mint,
      token,
      chartUrl: feedHit.chartUrl,
      filterReasons: decision.reasons,
      wouldAlert:
        telegramEligible(token) &&
        isEarlyCoin(token) &&
        (token.ageMs == null || token.ageMs <= Number(process.env.TELEGRAM_MAX_AGE_H || 6) * 3_600_000),
      early: isEarlyCoin(token) && (token.ageMs == null || token.ageMs <= 2 * 3_600_000),
      late: !isEarlyCoin(token),
    };
    cache().set(mint, { at: Date.now(), body, status: 200 });
    cache().set(rawKey, { at: Date.now(), body, status: 200 });
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store", "X-Scan-Cache": "feed" } });
  }
  try {
    const result = await timed("api.scan", async () => scanMint(mint));
    if ("error" in result) {
      const body = { error: result.error, mint };
      if (result.status !== 504) cache().set(mint, { at: Date.now(), body, status: result.status });
      return NextResponse.json(body, { status: result.status, headers: { "Cache-Control": "no-store" } });
    }
    const ttlAt = result.pending?.length ? Date.now() - 52_000 : Date.now();
    cache().set(mint, { at: ttlAt, body: result, status: 200 });
    cache().set(rawKey, { at: ttlAt, body: result, status: 200 });
    if (cache().size > 80) {
      const first = cache().keys().next().value;
      if (first) cache().delete(first);
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store", "X-Scan-Cache": "miss" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Scan failed" },
      { status: 502 },
    );
  }
}
