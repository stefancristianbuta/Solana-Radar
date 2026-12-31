import { NextResponse } from "next/server";
import { resetPaper } from "@/lib/paper/engine";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const expected = process.env.PAPER_RESET_TOKEN;
  if (!expected) {
    return NextResponse.json({ error: "Set PAPER_RESET_TOKEN before resetting paper balances." }, { status: 403 });
  }
  const url = new URL(req.url);
  const given = req.headers.get("x-paper-reset") || url.searchParams.get("token") || "";
  if (given !== expected) {
    return NextResponse.json({ error: "Reset token rejected." }, { status: 403 });
  }
  await resetPaper();
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
