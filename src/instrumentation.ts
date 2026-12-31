export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("./lib/db");
    await getDb().catch(() => undefined);
    const { acquirePaperLease } = await import("./lib/paper/lease");
    await acquirePaperLease().catch(() => undefined);
    const { ensurePaperReset } = await import("./lib/paper/reset");
    await ensurePaperReset().catch(() => undefined);
    const { startFeedLoop } = await import("./lib/feed");
    startFeedLoop();
  }
}
