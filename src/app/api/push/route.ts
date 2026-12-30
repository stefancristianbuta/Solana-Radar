import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { ensureVapid, invalidatePushCache } from "@/lib/signals";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const keys = await timed("api.push", async () => ensureVapid());
  return NextResponse.json({ publicKey: keys.publicKey });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { subscription?: unknown; mints?: string[] };
  if (!body.subscription) return NextResponse.json({ error: "missing subscription" }, { status: 400 });
  await timed("api.push", async () => {
    const db = await getDb();
    const sub = body.subscription as { endpoint?: string };
    if (!sub.endpoint) throw new Error("missing endpoint");
    await db.run(
      "INSERT INTO push_subs (endpoint, json, mints) VALUES ($1, $2, $3) ON CONFLICT (endpoint) DO UPDATE SET json = excluded.json, mints = excluded.mints",
      [sub.endpoint, JSON.stringify(body.subscription), JSON.stringify(body.mints ?? [])],
    );
    invalidatePushCache();
  });
  return NextResponse.json({ ok: true });
}
