import { NextResponse } from "next/server";
import { startFeedLoop } from "@/lib/feed";
import { getPaperReport, paperTradesCsv } from "@/lib/paper/report";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  startFeedLoop();
  const url = new URL(req.url);
  const format = url.searchParams.get("format");
  const limit = Number(url.searchParams.get("limit") || (format === "csv" ? 1000 : 80));
  const payload = await timed("api.paper", async () => getPaperReport(limit), (value) => value.trades.length);
  if (format === "csv") {
    return new NextResponse(paperTradesCsv(payload.trades), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=paper-trades.csv",
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
