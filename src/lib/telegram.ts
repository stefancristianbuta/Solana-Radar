import { buyLinks } from "./links";
import { usd } from "./format";
import { recordFailure, recordSuccess } from "./telemetry/registry";
import type { RadarToken } from "./types";

export type TelegramButton =
  | { text: string; url: string }
  | { text: string; copy_text: { text: string } };

export interface TelegramAlert {
  text: string;
  replyMarkup: { inline_keyboard: TelegramButton[][] };
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function appBaseUrl(): string | null {
  const raw = process.env.PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/$/, "");
}

export function telegramKeyboard(mint: string, includeCopy = true): { inline_keyboard: TelegramButton[][] } {
  const links = Object.fromEntries(buyLinks(mint).map((link) => [link.label, link.href]));
  const rows: TelegramButton[][] = [];
  if (includeCopy) {
    rows.push([{ text: "📋 Copy CA", copy_text: { text: mint.slice(0, 256) } }]);
  }
  rows.push([
    { text: "DexScreener", url: `https://dexscreener.com/solana/${mint}` },
    { text: "Jupiter", url: links.Jupiter },
  ]);
  rows.push([
    { text: "Axiom", url: links.Axiom },
    { text: "Photon", url: links.Photon },
  ]);
  const last: TelegramButton[] = [{ text: "GMGN", url: links.GMGN }];
  const base = appBaseUrl();
  if (base) last.push({ text: "Radar", url: `${base}/token/${mint}` });
  rows.push(last);
  return { inline_keyboard: rows };
}

function mintLine(mint: string): string {
  return `<code>${escapeHtml(mint)}</code>`;
}

export function formatNewCoinAlert(token: RadarToken): TelegramAlert {
  const symbol = escapeHtml(token.symbol || "UNKNOWN");
  const name = escapeHtml(token.name || token.symbol || "Unknown");
  const mc = usd(token.marketCap ?? token.fdv);
  const liq = usd(token.liquidityUsd);
  const reasons = (token.rugReasons ?? []).slice(0, 3).map((reason) => escapeHtml(reason));
  const text = [
    `<b>${symbol}</b> · new on radar`,
    `${name}`,
    `Organic <b>${token.score}</b> · Rug <b>${escapeHtml(token.rugRisk || "med")}</b>`,
    reasons.length ? `Rug notes: ${reasons.join(" · ")}` : "Rug notes: none",
    `MC <b>${escapeHtml(mc)}</b> · Liq <b>${escapeHtml(liq)}</b>`,
    mintLine(token.address),
  ].join("\n");
  return { text, replyMarkup: telegramKeyboard(token.address) };
}

export function formatExitAlert(input: {
  symbol: string;
  mint: string;
  peakMultiple: number;
  currentMultiple: number;
  dropFromPeakPct: number;
}): TelegramAlert {
  const symbol = escapeHtml(input.symbol || "UNKNOWN");
  const text = [
    `<b>${symbol}</b> · peaked and fading`,
    `Peak <b>${input.peakMultiple.toFixed(1)}x</b> · now <b>${input.currentMultiple.toFixed(1)}x</b>`,
    `Down <b>${Math.round(input.dropFromPeakPct)}%</b> from peak`,
    mintLine(input.mint),
  ].join("\n");
  return { text, replyMarkup: telegramKeyboard(input.mint) };
}

export function formatMoveAlert(input: {
  symbol: string;
  mint: string;
  move: number;
  peakMultiple: number | null;
  currentMcap: number | null;
}): TelegramAlert {
  const symbol = escapeHtml(input.symbol || "UNKNOWN");
  const peak = input.peakMultiple != null ? `${input.peakMultiple.toFixed(1)}x` : "—";
  const text = [
    `<b>${symbol}</b> · <b>${input.move.toFixed(1)}x</b> from detection`,
    `Peak ${escapeHtml(peak)} · now <b>${escapeHtml(usd(input.currentMcap))}</b>`,
    mintLine(input.mint),
  ].join("\n");
  return { text, replyMarkup: telegramKeyboard(input.mint) };
}

async function postTelegram(bot: string, payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; description: string }> {
  const res = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8_000),
  });
  let description = "";
  try {
    const body = (await res.json()) as { ok?: boolean; description?: string };
    description = body.description ?? "";
    return { ok: Boolean(res.ok && body.ok !== false), status: res.status, description };
  } catch {
    return { ok: res.ok, status: res.status, description: description || `HTTP ${res.status}` };
  }
}

export async function deliverTelegram(alert: TelegramAlert, chat: string, bot: string): Promise<void> {
  const t0 = Date.now();
  const base = {
    chat_id: chat,
    text: alert.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  try {
    let result: { ok: boolean; status: number; description: string };
    try {
      result = await postTelegram(bot, { ...base, reply_markup: alert.replyMarkup });
    } catch (err) {
      const transient = err instanceof Error && /abort|network|fetch|timeout|ECONNRESET|ETIMEDOUT/i.test(err.message);
      if (!transient) throw err;
      result = await postTelegram(bot, { ...base, reply_markup: alert.replyMarkup });
    }
    if (!result.ok && result.status === 400) {
      const mint = alert.replyMarkup.inline_keyboard
        .flat()
        .find((btn): btn is { text: string; copy_text: { text: string } } => "copy_text" in btn)?.copy_text.text;
      if (mint) {
        result = await postTelegram(bot, { ...base, reply_markup: telegramKeyboard(mint, false) });
      }
    }
    if (!result.ok) {
      throw new Error(`telegram HTTP ${result.status}${result.description ? `: ${result.description}` : ""}`);
    }
    recordSuccess("telegram", { latencyMs: Date.now() - t0, items: 1 });
  } catch (err) {
    recordFailure("telegram", err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}
