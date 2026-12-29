import { NextResponse } from "next/server";
import { buildHealth } from "@/lib/health";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const payload = await timed("api.status", async () => buildHealth());
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
