import { NextResponse } from "next/server";
import { extractMint, scanMint } from "@/lib/scan";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; body: unknown; status: number }>();

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return req.headers.get("x-real-ip") || "unknown";
}

function allowed(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) {
    const first = hits.keys().next().value;
    if (first) hits.delete(first);
  }
  return true;
}

export async function GET(req: Request) {
  const ip = clientIp(req);
  if (!allowed(ip)) {
    return NextResponse.json({ error: "Too many scans. Try again in a minute." }, { status: 429 });
  }
  const ca = new URL(req.url).searchParams.get("ca") || "";
  const mint = extractMint(ca);
  if (!mint) {
    return NextResponse.json({ error: "Paste a Solana mint or a DexScreener, pump.fun, GeckoTerminal, Birdeye, or Solscan URL." }, { status: 400 });
  }
  const cached = cache.get(mint);
  if (cached && Date.now() - cached.at < 60_000) {
    return NextResponse.json(cached.body, { status: cached.status, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const result = await timed("api.scan", async () => scanMint(mint));
    if ("error" in result) {
      const body = { error: result.error, mint };
      cache.set(mint, { at: Date.now(), body, status: result.status });
      return NextResponse.json(body, { status: result.status, headers: { "Cache-Control": "no-store" } });
    }
    cache.set(mint, { at: Date.now(), body: result, status: 200 });
    if (cache.size > 80) {
      const first = cache.keys().next().value;
      if (first) cache.delete(first);
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Scan failed" },
      { status: 502 },
    );
  }
}
