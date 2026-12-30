import { NextResponse } from "next/server";
import { getCachedToken, getTokenDetail } from "@/lib/feed";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ address: string }> }) {
  const { address } = await ctx.params;
  if (!address || address.length < 32) {
    return NextResponse.json({ error: "Invalid mint" }, { status: 400 });
  }
  const quick = new URL(req.url).searchParams.get("quick") === "1";
  if (quick) {
    const cached = getCachedToken(address);
    if (cached) return NextResponse.json(cached, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    const cached = getCachedToken(address);
    const detail = timed("api.token", async () => getTokenDetail(address), (v) => (v ? 1 : 0));
    const payload = cached
      ? await Promise.race([
          detail,
          new Promise<typeof cached>((resolve) => setTimeout(() => resolve(cached), 8_000)),
        ])
      : await detail;
    if (!payload) return NextResponse.json({ error: "Token not found" }, { status: 404 });
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Token lookup failed" },
      { status: 502 },
    );
  }
}
