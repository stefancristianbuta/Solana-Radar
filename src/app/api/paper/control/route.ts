import { NextResponse } from "next/server";
import { applyPaperControl, normalizePaperAction, paperControlRateLimited, readPaperControl } from "@/lib/paper/control";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return req.headers.get("x-real-ip") || "unknown";
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  if (paperControlRateLimited(ip)) {
    return NextResponse.json({ error: "Too many control requests. Try again in a minute." }, { status: 429 });
  }
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const action = normalizePaperAction(body.action);
  if (!action) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  const current = await readPaperControl();
  if (action === "start" && current.envDisabled) {
    return NextResponse.json({ error: "PAPER_TRADING_ENABLED is off.", control: current }, { status: 409 });
  }
  const control = await applyPaperControl(action, "web", "web");
  return NextResponse.json({ ok: true, control }, { headers: { "Cache-Control": "no-store" } });
}
