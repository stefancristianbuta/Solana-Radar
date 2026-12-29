import { prometheusMetrics, timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const body = await timed("api.metrics", async () => prometheusMetrics());
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
