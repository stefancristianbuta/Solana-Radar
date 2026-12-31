import { startFeedLoop } from "@/lib/feed";
import { subscribePaperStream } from "@/lib/paper/stream";
import { getPaperLive } from "@/lib/paper/report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  startFeedLoop();
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      unsubscribe = subscribePaperStream({ send });
      void getPaperLive()
        .then((payload) => send(`data: ${JSON.stringify(payload)}\n\n`))
        .catch(() => undefined);
    },
    cancel() {
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}
