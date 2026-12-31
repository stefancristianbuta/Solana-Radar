import { NextResponse } from "next/server";
import { applyPaperControl, normalizePaperAction, paperControlRateLimited, readPaperControl } from "@/lib/paper/control";
import { paperManualResetCooldownMs, requestManualPaperReset } from "@/lib/paper/reset";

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
  if (action === "reset") {
    const waitMs = await paperManualResetCooldownMs();
    if (waitMs > 0) {
      return NextResponse.json(
        { error: "Reset can run at most once per 60 seconds.", retryAfterMs: waitMs, control: await readPaperControl() },
        { status: 429 },
      );
    }
    const result = await requestManualPaperReset();
    if (!result.ok) {
      return NextResponse.json(
        { error: "Reset can run at most once per 60 seconds.", control: await readPaperControl() },
        { status: 429 },
      );
    }
    return NextResponse.json(
      { ok: true, pending: Boolean(result.pending), resetAt: result.resetAt ?? null, control: await readPaperControl() },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const current = await readPaperControl();
  if (action === "start" && current.envDisabled) {
    return NextResponse.json({ error: "PAPER_TRADING_ENABLED is off.", control: current }, { status: 409 });
  }
  const control = await applyPaperControl(action, "web", "web");
  return NextResponse.json({ ok: true, control }, { headers: { "Cache-Control": "no-store" } });
}
