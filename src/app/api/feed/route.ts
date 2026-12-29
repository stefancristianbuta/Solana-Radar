import { NextResponse } from "next/server";
import { getFeed } from "@/lib/feed";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const payload = await timed("api.feed", async () => getFeed(), (v) => v.tokens.length);
  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, max-age=5, stale-while-revalidate=20" },
  });
}
