import { NextResponse } from "next/server";
import { getTrackRecord } from "@/lib/history";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const payload = await timed("api.track", async () => getTrackRecord(100), (v) => v.coins.length);
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
