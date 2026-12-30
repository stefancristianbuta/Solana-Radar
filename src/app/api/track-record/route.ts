import { NextResponse } from "next/server";
import { getTrackRecord, trackRecordCsv } from "@/lib/history";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const format = url.searchParams.get("format");
  const since = url.searchParams.get("since");
  const offset = Number(url.searchParams.get("offset") || 0);
  const defaultLimit = format === "csv" ? 1000 : 100;
  const limit = Number(url.searchParams.get("limit") || defaultLimit);

  const payload = await timed(
    "api.track",
    async () => getTrackRecord({ limit, offset, since }),
    (v) => v.coins.length,
  );

  if (format === "csv") {
    return new NextResponse(trackRecordCsv(payload.coins), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=track-record.csv",
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
