import { kvGet, kvSet } from "./db";
import { extractMint, scanMint, scanSummary } from "./scan";
import { telegramKeyboard } from "./telegram";
import { log } from "./telemetry/log";

const state = globalThis as typeof globalThis & { __radarTgScan?: boolean };

function enabled(): boolean {
  const raw = process.env.TELEGRAM_SCAN_ENABLED;
  if (raw == null || raw === "") return true;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

async function reply(chat: string, text: string, mint?: string): Promise<void> {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  if (!bot) return;
  await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chat,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: mint ? telegramKeyboard(mint) : undefined,
    }),
    signal: AbortSignal.timeout(8_000),
  });
}

async function pollOnce(): Promise<void> {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat || !enabled()) return;
  const offsetRaw = await kvGet("telegram_scan_offset");
  const offset = offsetRaw ? Number(offsetRaw) : 0;
  const url = `https://api.telegram.org/bot${bot}/getUpdates?timeout=0&offset=${Number.isFinite(offset) ? offset : 0}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) return;
  const body = (await res.json()) as {
    ok?: boolean;
    result?: { update_id: number; message?: { chat?: { id?: number | string }; text?: string } }[];
  };
  let next = offset;
  for (const update of body.result ?? []) {
    next = Math.max(next, update.update_id + 1);
    const message = update.message;
    if (!message?.text) continue;
    if (String(message.chat?.id ?? "") !== String(chat)) continue;
    const text = message.text.trim();
    const scanArg = text.match(/^\/scan(?:@\w+)?\s+(.+)$/i)?.[1] ?? text;
    const mint = extractMint(scanArg);
    if (!mint) continue;
    const result = await scanMint(mint);
    if ("error" in result) {
      await reply(chat, `Scan failed: ${result.error}`);
      continue;
    }
    await reply(chat, scanSummary(result), mint);
  }
  if (next !== offset) await kvSet("telegram_scan_offset", String(next));
}

export function startTelegramScanPoller(): void {
  if (state.__radarTgScan) return;
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID || !enabled()) return;
  state.__radarTgScan = true;
  const tick = () => {
    void pollOnce().catch((err) => log("warn", "telegram", "scan_poll_failed", { error: err instanceof Error ? err.message : String(err) }));
  };
  tick();
  setInterval(tick, 8_000);
}
