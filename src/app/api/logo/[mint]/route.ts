import { resolveLogoBytes } from "@/lib/logos";
import { timed } from "@/lib/telemetry/registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  const logo = await timed("api.logo", async () => resolveLogoBytes(mint), () => 1);
  return new Response(new Uint8Array(logo.buf), {
    headers: {
      "Content-Type": logo.contentType,
      "Cache-Control": logo.placeholder
        ? "public, max-age=120"
        : "public, max-age=86400, stale-while-revalidate=604800, immutable",
    },
  });
}
