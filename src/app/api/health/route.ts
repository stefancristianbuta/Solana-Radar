import { NextResponse } from "next/server";
import { buildHealth } from "@/lib/health";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const payload = await timed("api.health", async () => buildHealth());
  const http = payload.status === "unhealthy" ? 503 : 200;
  return NextResponse.json(payload, {
    status: http,
    headers: { "Cache-Control": "no-store" },
  });
}
