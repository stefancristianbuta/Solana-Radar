import { NextResponse } from "next/server";
import { requestPaperControl, type PaperControlAction } from "@/lib/paper/control";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: PaperControlAction };
  const action = body.action;
  if (action !== "pause" && action !== "stop" && action !== "resume") {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
  const result = await requestPaperControl(action, "web");
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 429 });
  return NextResponse.json({ ok: true, pending: true }, { headers: { "Cache-Control": "no-store" } });
}
