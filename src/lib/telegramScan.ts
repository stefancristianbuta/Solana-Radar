import { kvGet, kvSet } from "./db";
import { resolveMint, scanMint, scanSummary } from "./scan";
import { telegramKeyboard } from "./telegram";
import { log } from "./telemetry/log";
import { recordFailure, recordSuccess } from "./telemetry/registry";

const state = globalThis as typeof globalThis & {
  __radarTgScan?: boolean;
  __radarTgPoll?: {
    polls: number;
    updates: number;
    errors: number;
    backoffMs: number;
    nextAt: number;
    lastSummaryAt: number;
  };
};

function enabled(): boolean {
  const raw = process.env.TELEGRAM_SCAN_ENABLED;
  if (raw == null || raw === "") return true;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

function pollState() {
  if (!state.__radarTgPoll) {
    state.__radarTgPoll = { polls: 0, updates: 0, errors: 0, backoffMs: 0, nextAt: 0, lastSummaryAt: Date.now() };
  }
  return state.__radarTgPoll;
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

async function clearWebhookIfSet(bot: string): Promise<void> {
  try {
    const infoRes = await fetch(`https://api.telegram.org/bot${bot}/getWebhookInfo`, { signal: AbortSignal.timeout(8_000) });
    const info = (await infoRes.json()) as { result?: { url?: string } };
    if (info.result?.url) {
      await fetch(`https://api.telegram.org/bot${bot}/deleteWebhook`, {
        method: "POST",
        signal: AbortSignal.timeout(8_000),
      });
      log("warn", "telegram.poll", "webhook_cleared_after_409", {});
      return;
    }
    log("warn", "telegram.poll", "conflict_without_webhook", {
      hint: "Another getUpdates poller may be running",
    });
  } catch (err) {
    log("warn", "telegram.poll", "webhook_check_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

function noteBackoff(status: number): void {
  const s = pollState();
  s.errors += 1;
  s.backoffMs = Math.min(60_000, s.backoffMs ? s.backoffMs * 2 : 8_000);
  s.nextAt = Date.now() + s.backoffMs;
  log("warn", "telegram.poll", status === 409 ? "poll_conflict" : "poll_http_error", {
    status,
    backoffMs: s.backoffMs,
  });
}

async function pollOnce(): Promise<void> {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return;
  const s = pollState();
  if (Date.now() < s.nextAt) return;
  const t0 = Date.now();
  const offsetRaw = await kvGet("telegram_scan_offset");
  const offset = offsetRaw ? Number(offsetRaw) : 0;
  const url = `https://api.telegram.org/bot${bot}/getUpdates?timeout=0&offset=${Number.isFinite(offset) ? offset : 0}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    noteBackoff(res.status);
    recordFailure("telegram.poll", new Error(`Telegram getUpdates HTTP ${res.status}`), { latencyMs: Date.now() - t0 });
    if (res.status === 409) await clearWebhookIfSet(bot);
    return;
  }
  const body = (await res.json()) as {
    ok?: boolean;
    result?: {
      update_id: number;
      message?: { chat?: { id?: number | string }; text?: string };
      callback_query?: { id: string; data?: string; message?: { chat?: { id?: number | string } } };
    }[];
  };
  let next = offset;
  let handled = 0;
  for (const update of body.result ?? []) {
    next = Math.max(next, update.update_id + 1);
    const callback = update.callback_query;
    if (callback?.data?.startsWith("pc:")) {
      if (String(callback.message?.chat?.id ?? "") !== String(chat)) continue;
      const { resolvePaperPending } = await import("./paper/control");
      const accept = callback.data.startsWith("pc:ok:");
      const id = callback.data.split(":")[2] || "";
      const textOut = await resolvePaperPending(id, accept, "telegram");
      await fetch(`https://api.telegram.org/bot${bot}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: callback.id, text: textOut }),
        signal: AbortSignal.timeout(8_000),
      });
      await reply(chat, textOut);
      handled += 1;
      continue;
    }
    const message = update.message;
    if (!message?.text) continue;
    if (String(message.chat?.id ?? "") !== String(chat)) continue;
    const text = message.text.trim();
    const command = text.match(/^\/(pause|stop|resume|paper)(?:@\w+)?$/i)?.[1]?.toLowerCase();
    if (command) {
      const control = await import("./paper/control");
      if (command === "paper") await reply(chat, await control.paperStatusSummary());
      else {
        await control.applyPaperControl(command as "pause" | "stop" | "resume", "telegram", "telegram");
        await reply(chat, await control.paperStatusSummary());
      }
      handled += 1;
      continue;
    }
    if (!enabled()) continue;
    const scanArg = text.match(/^\/scan(?:@\w+)?\s+(.+)$/i)?.[1] ?? text;
    const mint = await resolveMint(scanArg);
    if (!mint) continue;
    handled += 1;
    const result = await scanMint(mint);
    if ("error" in result) {
      await reply(chat, `Scan failed: ${result.error}`);
      continue;
    }
    await reply(chat, scanSummary(result), mint);
  }
  if (next !== offset) await kvSet("telegram_scan_offset", String(next));
  s.polls += 1;
  s.updates += handled;
  s.backoffMs = 0;
  s.nextAt = 0;
  recordSuccess("telegram.poll", { latencyMs: Date.now() - t0, items: handled });
  if (Date.now() - s.lastSummaryAt >= 60_000) {
    log("info", "telegram.poll", "poll_summary", { polls: s.polls, updates: s.updates, errors: s.errors });
    s.lastSummaryAt = Date.now();
  }
}

export function startTelegramScanPoller(): void {
  if (state.__radarTgScan) return;
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  state.__radarTgScan = true;
  log("info", "telegram.poll", "scan_poller_started", { intervalMs: 8_000 });
  const tick = () => {
    void pollOnce().catch((err) => {
      noteBackoff(0);
      recordFailure("telegram.poll", err);
      log("warn", "telegram.poll", "scan_poll_failed", { error: err instanceof Error ? err.message : String(err) });
    });
  };
  tick();
  setInterval(tick, 8_000);
}
