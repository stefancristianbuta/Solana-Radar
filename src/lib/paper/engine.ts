import { getDb, kvGet, kvSet } from "../db";
import { deliverTelegram, escapeHtml, telegramKeyboard } from "../telegram";
import { log } from "../telemetry/log";
import { recordFailure, recordSuccess } from "../telemetry/registry";
import type { RadarToken } from "../types";
import { paperConfig, paperConfigFingerprint, viennaSessionKey } from "./config";
import { getExecutor } from "./executor";
import { absurdPaperMultiple, fillPaperLiquidity, rugCollapsed, sanePaperPrice, solUsdPrice } from "./prices";
import { fetchPositionQuotes, type PositionQuoteFetch } from "./quotes";
import {
  clearProtectiveBuffer,
  copyWithSafetyCache,
  noteProtectiveSample,
  preEntryAntiRugCheck,
  protectiveExitReason,
} from "./antirug";
import { deskUnavailableFields, holdMsFor, positionSolFor, rankCandidate, STRATEGIES, strategyRejectReason } from "./strategies";
import {
  beginPaperTick,
  finishPaperTick,
  loadPaperTelemetry,
  noteAbsurd,
  noteCandidate,
  noteDbWriteError,
  noteEntry,
  noteExit,
  notePaperError,
  noteInsiderGraph,
  noteRejection,
  noteStaleReject,
  noteUnavailable,
  setBookLastEntry,
  noteStaleWriteOff,
  noteConfirmedRug,
  noteTelegram as noteTelegramStat,
  savePaperTelemetry,
  type PositionQuote,
} from "./telemetry";

interface AccountRow {
  strategy: string;
  cash_sol: number;
  starting_sol: number;
}

interface PositionRow {
  id: string;
  strategy: string;
  mint: string;
  symbol: string | null;
  logo_url: string | null;
  opened_at: string;
  entry_price_usd: number;
  entry_liq: number | null;
  qty_tokens: number;
  cost_sol: number;
  remaining_qty: number;
  peak_price_usd: number | null;
  took_profit: number;
  last_price_usd: number | null;
  last_liq: number | null;
  last_mark_at: string | null;
  status: string;
  peak_liq: number | null;
  ladder_step: number | null;
  entry_age_ms: number | null;
  creator: string | null;
  strategy_version: string | null;
}

export interface PaperRuntime {
  enabled: boolean;
  openPositions: number;
  trades: number;
  lastTickAt: string | null;
  lastError: string | null;
}

const g = globalThis as typeof globalThis & {
  __radarPaperTick?: boolean;
  __radarPaperReprice?: boolean;
  __radarPaperRepriceAt?: number;
  __radarPaperLoops?: boolean;
  __radarPaperRepriceStartedAt?: number;
  __radarPaperRuntime?: PaperRuntime;
  __radarPaperNotes?: { text: string; mint?: string }[];
};

export function paperRuntime(): PaperRuntime {
  if (!g.__radarPaperRuntime) {
    g.__radarPaperRuntime = {
      enabled: paperConfig().enabled,
      openPositions: 0,
      trades: 0,
      lastTickAt: null,
      lastError: null,
    };
  }
  g.__radarPaperRuntime.enabled = paperConfig().enabled;
  return g.__radarPaperRuntime;
}

function id(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function paperDb() {
  const db = await getDb();
  const wrap = (session: { all: typeof db.all; run: typeof db.run }) => ({
    all: session.all.bind(session),
    run: async (sql: string, params?: (string | number | null)[]) => {
      try {
        await session.run(sql, params);
      } catch (err) {
        noteDbWriteError(err);
        throw err;
      }
    },
  });
  return {
    ...wrap(db),
    transaction: async <T>(work: (tx: ReturnType<typeof wrap>) => Promise<T>): Promise<T> => {
      try {
        return await db.transaction((session) => work(wrap(session)));
      } catch (err) {
        noteDbWriteError(err);
        throw err;
      }
    },
  };
}

export async function ensureAccounts(): Promise<void> {
  const db = await paperDb();
  const cfg = paperConfig();
  const now = new Date().toISOString();
  for (const strategy of STRATEGIES) {
    const rows = await db.all<AccountRow>("SELECT strategy, cash_sol, starting_sol FROM paper_accounts WHERE strategy = $1", [strategy.id]);
    if (!rows.length) {
      await db.run(
        "INSERT INTO paper_accounts (strategy, cash_sol, starting_sol, updated_at) VALUES ($1, $2, $3, $4)",
        [strategy.id, cfg.startingSol, cfg.startingSol, now],
      );
    }
  }
}

async function noteTelegram(text: string, mint?: string): Promise<void> {
  if (!g.__radarPaperNotes) g.__radarPaperNotes = [];
  if (g.__radarPaperNotes.length >= 40) return;
  g.__radarPaperNotes.push({ text, mint });
}

async function flushPaperTelegram(): Promise<void> {
  const notes = g.__radarPaperNotes ?? [];
  g.__radarPaperNotes = [];
  if (!notes.length) return;
  const { holdsPaperLease } = await import("./lease");
  if (!(await holdsPaperLease())) return;
  const cfg = paperConfig();
  if (!cfg.telegramEnabled) return;
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return;
  const hourKey = `paper_tg_${new Date().toISOString().slice(0, 13)}`;
  const sent = Number((await kvGet(hourKey)) || 0);
  if (sent >= cfg.telegramMaxPerHour) return;
  const only = notes.length === 1 ? notes[0] : null;
  const text = only
    ? only.text
    : [`<b>PAPER</b> · ${notes.length} fills`, ...notes.map((note) => note.text.replace(/^<b>PAPER<\/b> · /, ""))].join("\n\n").slice(0, 3500);
  try {
    await deliverTelegram(
      {
        text,
        replyMarkup: only?.mint ? telegramKeyboard(only.mint) : { inline_keyboard: [] },
      },
      chat,
      bot,
    );
    noteTelegramStat(true);
  } catch (err) {
    noteTelegramStat(false, err);
    throw err;
  }
  await kvSet(hourKey, String(sent + 1));
}

async function recordTrade(row: {
  strategy: string;
  mint: string;
  symbol: string | null;
  logo: string | null;
  side: "buy" | "sell";
  reason: string;
  priceUsd: number | null;
  solAmount: number;
  tokenAmount: number;
  feeSol: number;
  slippageBps: number;
  pnlSol: number | null;
  strategyVersion: string | null;
}, dbOverride?: Pick<Awaited<ReturnType<typeof paperDb>>, "all" | "run">): Promise<void> {
  const db = dbOverride ?? await paperDb();
  await db.run(
    `INSERT INTO paper_trades (
      id, strategy, mint, symbol, logo_url, side, reason, price_usd, sol_amount, token_amount, fee_sol, slippage_bps, pnl_sol, created_at, strategy_version
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      id("tr"),
      row.strategy,
      row.mint,
      row.symbol,
      row.logo,
      row.side,
      row.reason,
      row.priceUsd,
      row.solAmount,
      row.tokenAmount,
      row.feeSol,
      row.slippageBps,
      row.pnlSol,
      new Date().toISOString(),
      row.strategyVersion,
    ],
  );
}

const RUG_EXIT_REASONS = new Set(["rug", "flash_crash", "fast_liquidity_drain"]);

async function paperStrategyVersion(): Promise<string> {
  const version = `paper_v2:${paperConfigFingerprint(paperConfig())}`;
  const existing = await kvGet("paper_strategy_version");
  if (existing !== version) await kvSet("paper_strategy_version", version);
  const { setPaperStrategyVersion } = await import("./telemetry");
  setPaperStrategyVersion(version);
  return version;
}

export async function readPaperStrategyVersion(): Promise<string | null> {
  return (await kvGet("paper_strategy_version")) || null;
}

async function sellPosition(
  position: PositionRow,
  qty: number,
  priceUsd: number,
  liquidityUsd: number,
  solUsd: number,
  reason: string,
  close: boolean,
): Promise<number> {
  const cfg = paperConfig();
  const db = await paperDb();
  const fill = getExecutor().fill({
    side: "sell",
    mint: position.mint,
    priceUsd,
    liquidityUsd,
    tokenAmount: qty,
    solUsd,
    feeBpsOverride: cfg.feeBpsOverride,
    entryDelayBps: 0,
  });
  const costPortion = position.qty_tokens > 0 ? position.cost_sol * (qty / position.qty_tokens) : 0;
  const pnl = fill.solAmount - costPortion;
  const remaining = Math.max(0, position.remaining_qty - qty);
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run("UPDATE paper_accounts SET cash_sol = cash_sol + $2, updated_at = $3 WHERE strategy = $1", [
      position.strategy,
      fill.solAmount,
      now,
    ]);
    const updated = await tx.all<{ id: string }>(
      `UPDATE paper_positions SET remaining_qty = $2, last_price_usd = $3, last_liq = $4, last_mark_at = $5,
        status = $6, closed_at = $7, exit_reason = $8, pnl_sol = COALESCE(pnl_sol, 0) + $9, took_profit = $10
       WHERE id = $1 AND status = 'open' AND remaining_qty >= $11
       RETURNING id`,
      [
        position.id,
        remaining,
        priceUsd,
        liquidityUsd,
        now,
        close || remaining <= 0 ? "closed" : "open",
        close || remaining <= 0 ? now : null,
        close || remaining <= 0 ? reason : null,
        pnl,
        position.took_profit,
        qty,
      ],
    );
    if (!updated.length) throw new Error("paper_position_already_updated");
    await recordTrade({
      strategy: position.strategy,
      mint: position.mint,
      symbol: position.symbol,
      logo: position.logo_url,
      side: "sell",
      reason,
      priceUsd: fill.priceUsd,
      solAmount: fill.solAmount,
      tokenAmount: qty,
      feeSol: fill.feeSol,
      slippageBps: fill.slippageBps,
      pnlSol: pnl,
      strategyVersion: position.strategy_version,
    }, tx);
    if ((close || remaining <= 0) && position.creator && RUG_EXIT_REASONS.has(reason)) {
      await tx.run(
        "INSERT INTO paper_burned_devs (wallet, mint, burned_at, reason) VALUES ($1, $2, $3, $4) ON CONFLICT (wallet) DO NOTHING",
        [position.creator, position.mint, now, reason],
      );
    }
  });
  position.remaining_qty = remaining;
  noteExit(position.strategy, reason);
  if (close || remaining <= 0) clearProtectiveBuffer(position.id);
  if ((close || remaining <= 0) && position.creator && RUG_EXIT_REASONS.has(reason)) {
    await db.run(
      "INSERT INTO paper_burned_devs (wallet, mint, burned_at, reason) VALUES ($1, $2, $3, $4) ON CONFLICT (wallet) DO NOTHING",
      [position.creator, position.mint, new Date().toISOString(), reason],
    );
  }
  const label = STRATEGIES.find((item) => item.id === position.strategy)?.label ?? position.strategy;
  await noteTelegram(
    [
      `<b>PAPER</b> · ${escapeHtml(label)} sell`,
      `<b>${escapeHtml(position.symbol || "UNKNOWN")}</b> · ${escapeHtml(reason)}`,
      `PnL <b>${pnl >= 0 ? "+" : ""}${pnl.toFixed(3)} SOL</b>`,
      `<code>${escapeHtml(position.mint)}</code>`,
    ].join("\n"),
    position.mint,
  ).catch(() => undefined);
  return pnl;
}

async function exitZero(position: PositionRow, solUsd: number, reason: string): Promise<void> {
  await sellPosition(position, position.remaining_qty, 0, 1, solUsd, reason, true);
}

const quoteFails = new Map<string, { n: number; since: number }>();

function noteQuoteFail(mint: string): { n: number; since: number } {
  const prev = quoteFails.get(mint) ?? { n: 0, since: Date.now() };
  const next = { n: prev.n + 1, since: prev.since };
  quoteFails.set(mint, next);
  if (quoteFails.size > 80) {
    const first = quoteFails.keys().next().value;
    if (first) quoteFails.delete(first);
  }
  return next;
}

async function manageOpen(
  positions: PositionRow[],
  live: Map<string, RadarToken>,
  solUsd: number,
  fetched: Map<string, PositionQuoteFetch>,
): Promise<void> {
  const cfg = paperConfig();
  const db = await paperDb();
  for (const position of positions) {
    if (position.status !== "open" || position.remaining_qty <= 0) continue;
    const token = live.get(position.mint);
    const quote = fetched.get(position.mint);
    const fresh = Boolean(quote && !quote.poolGone && quote.priceUsd) || Boolean(token);
    const liq = fillPaperLiquidity(quote?.liquidityUsd, token?.liquidityUsd, position.last_liq);
    const rawPrice = quote?.priceUsd ?? token?.priceUsd ?? null;
    if (quote?.poolGone && !token) {
      noteConfirmedRug();
      await exitZero(position, solUsd, "rug");
      continue;
    }
    if (fresh && liq != null && liq < 500) {
      noteConfirmedRug();
      await exitZero(position, solUsd, "rug");
      continue;
    }
    if (token && rugCollapsed(token, position.entry_liq) && token.liquidityUsd != null) {
      noteConfirmedRug();
      await exitZero(position, solUsd, "rug");
      continue;
    }
    const price = sanePaperPrice(rawPrice, liq, position.entry_price_usd);
    if (price == null) {
      const absurd = rawPrice != null && absurdPaperMultiple(rawPrice, position.entry_price_usd);
      if (absurd || (fresh && rawPrice != null && liq != null && liq < 500)) {
        noteAbsurd();
        await exitZero(position, solUsd, "absurd_price");
        continue;
      }
      noteStaleReject();
      const fails = noteQuoteFail(position.mint);
      const last = position.last_price_usd;
      if (
        last != null &&
        last > 0 &&
        fails.n >= cfg.quoteFailLimit &&
        Date.now() - fails.since >= cfg.quoteFailExitMs
      ) {
        const haircut = last * (1 - cfg.staleHaircutPct / 100);
        noteStaleWriteOff();
        await sellPosition(position, position.remaining_qty, haircut, position.last_liq ?? 500, solUsd, "stale_haircut", true);
        quoteFails.delete(position.mint);
      }
      continue;
    }
    quoteFails.delete(position.mint);
    const peak = Math.max(position.peak_price_usd ?? position.entry_price_usd, price);
    const peakLiq = Math.max(position.peak_liq ?? position.entry_liq ?? 0, liq ?? 0);
    const now = new Date().toISOString();
    await db.run(
      "UPDATE paper_positions SET last_price_usd = $2, last_liq = $3, last_mark_at = $4, peak_price_usd = $5, peak_liq = $6 WHERE id = $1",
      [position.id, price, liq, now, peak, peakLiq],
    );
    position.peak_price_usd = peak;
    position.peak_liq = peakLiq;
    position.last_price_usd = price;

    if (position.strategy !== "baseline") {
      noteProtectiveSample(position.id, price, liq);
      const fast = protectiveExitReason(position.id);
      if (fast) {
        await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, fast, true);
        continue;
      }
    }

    if (peakLiq > 0 && (liq ?? 0) <= peakLiq * (1 - cfg.drainPct / 100)) {
      await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "liquidity_drain", true);
      continue;
    }
    const desk = position.strategy === "desk";
    const stopPct = desk ? cfg.deskStopLossPct : cfg.stopLossPct;
    if (price <= position.entry_price_usd * (1 - stopPct / 100)) {
      await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "stop_loss", true);
      await kvSet(`paper_sl_until:${position.strategy}`, new Date(Date.now() + cfg.slCooldownMs).toISOString());
      continue;
    }

    if (desk) {
      const multiple = price / position.entry_price_usd;
      if (!position.took_profit && multiple >= 2) {
        await sellPosition(position, position.remaining_qty * 0.5, price, liq ?? 500, solUsd, "ladder_2x", false);
        await db.run("UPDATE paper_positions SET took_profit = 1, ladder_step = 1 WHERE id = $1", [position.id]);
        position.took_profit = 1;
        continue;
      }
      if (position.took_profit && price <= peak * (1 - cfg.deskTrailPct / 100)) {
        await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "trailing_stop", true);
        continue;
      }
      if (Date.now() - Date.parse(position.opened_at) >= cfg.deskHoldMs) {
        await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "time_stop", true);
      }
      continue;
    }

    const step = Number(position.ladder_step ?? 0);
    const multiple = price / position.entry_price_usd;
    if (step < 1 && multiple >= cfg.takeProfitMultiple) {
      const markSol = solUsd > 0 ? (position.remaining_qty * price) / solUsd : 0;
      const qty = markSol > 0 ? Math.min(position.remaining_qty, position.remaining_qty * (position.cost_sol / markSol)) : position.remaining_qty * 0.5;
      await sellPosition(position, Math.max(qty, position.remaining_qty * 0.05), price, liq ?? 500, solUsd, "ladder_2x", position.remaining_qty - qty <= 0);
      await db.run("UPDATE paper_positions SET ladder_step = 1, took_profit = 1 WHERE id = $1", [position.id]);
      position.ladder_step = 1;
      continue;
    }
    if (step === 1 && multiple >= cfg.ladder4x) {
      const qty = position.remaining_qty * 0.5;
      await sellPosition(position, qty, price, liq ?? 500, solUsd, "ladder_4x", false);
      await db.run("UPDATE paper_positions SET ladder_step = 2 WHERE id = $1", [position.id]);
      position.ladder_step = 2;
      continue;
    }
    if (step === 2 && multiple >= cfg.ladder8x) {
      const qty = position.remaining_qty * 0.5;
      await sellPosition(position, qty, price, liq ?? 500, solUsd, "ladder_8x", false);
      await db.run("UPDATE paper_positions SET ladder_step = 3 WHERE id = $1", [position.id]);
      position.ladder_step = 3;
      continue;
    }
    if (step >= 1 && price <= peak * (1 - cfg.trailPct / 100)) {
      await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "trailing_stop", true);
      continue;
    }
    const heldMs = Date.now() - Date.parse(position.opened_at);
    if (heldMs >= holdMsFor(position.strategy, position.entry_age_ms, cfg)) {
      await sellPosition(position, position.remaining_qty, price, liq ?? 500, solUsd, "time_stop", true);
    }
  }
}

async function bookEquity(strategy: string, cash: number, solUsd: number): Promise<number> {
  const db = await paperDb();
  const open = await db.all<{ remaining_qty: number; last_price_usd: number | null }>(
    "SELECT remaining_qty, last_price_usd FROM paper_positions WHERE strategy = $1 AND status = 'open'",
    [strategy],
  );
  const marked = open.reduce((sum, row) => sum + (solUsd > 0 ? (Number(row.remaining_qty) * Number(row.last_price_usd || 0)) / solUsd : 0), 0);
  return cash + marked;
}

async function dailyBrake(strategy: string, equity: number, session: string, drawdownPct: number): Promise<boolean> {
  const key = `paper_session:${strategy}`;
  const raw = await kvGet(key);
  let anchor = equity;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { key: string; equity: number };
      if (parsed.key === session && Number.isFinite(parsed.equity)) anchor = parsed.equity;
      else await kvSet(key, JSON.stringify({ key: session, equity }));
    } catch {
      await kvSet(key, JSON.stringify({ key: session, equity }));
    }
  } else {
    await kvSet(key, JSON.stringify({ key: session, equity }));
  }
  return anchor > 0 && equity <= anchor * (1 - drawdownPct / 100);
}

async function maybeBuy(tokens: RadarToken[], solUsd: number): Promise<void> {
  const cfg = paperConfig();
  const db = await paperDb();
  const now = Date.now();
  const burned = new Set((await db.all<{ wallet: string }>("SELECT wallet FROM paper_burned_devs")).map((row) => row.wallet));
  const strategyVersion = await paperStrategyVersion();
  const session = viennaSessionKey();
  for (const strategy of STRATEGIES) {
    const account = (await db.all<AccountRow>("SELECT strategy, cash_sol, starting_sol FROM paper_accounts WHERE strategy = $1", [strategy.id]))[0];
    const equity = await bookEquity(strategy.id, account?.cash_sol ?? 0, solUsd);
    const size = positionSolFor(strategy.id, cfg, equity);
    const open = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM paper_positions WHERE strategy = $1 AND status = 'open'", [strategy.id]);
    const cap = strategy.id === "baseline" ? cfg.baselineMaxOpen : strategy.id === "desk" ? cfg.deskMaxOpen : cfg.maxOpen;
    let slots = cap - Number(open[0]?.n ?? 0);
    if (strategy.id !== "baseline") slots = Math.min(Math.max(slots, 0), 1);
    const lastBuy = await kvGet(`paper_last_buy:${strategy.id}`);
    const slUntil = await kvGet(`paper_sl_until:${strategy.id}`);
    const slCooling = Boolean(slUntil && Date.parse(slUntil) > now);
    const braked = await dailyBrake(strategy.id, equity, session, cfg.dailyDrawdownPct);
    const cooling = slCooling || braked || (strategy.id !== "baseline" && Boolean(lastBuy && now - Date.parse(lastBuy) < cfg.cooldownMs));
    const seen = new Set(
      (await db.all<{ mint: string }>("SELECT mint FROM paper_positions WHERE strategy = $1", [strategy.id])).map((row) => row.mint),
    );
    const eligible: RadarToken[] = [];
    for (const token of tokens) {
      noteCandidate(strategy.id);
      if (seen.has(token.address)) {
        noteRejection(strategy.id, "already_traded");
        continue;
      }
      const checked = strategy.id === "baseline" ? token : copyWithSafetyCache(token);
      noteInsiderGraph(strategy.id, checked.safety.graphInsidersDetected);
      const reason = strategyRejectReason(strategy.id, token, cfg, burned);
      if (strategy.id === "desk") {
        for (const field of deskUnavailableFields(checked)) noteUnavailable(strategy.id, field);
      }
      if (reason) {
        noteRejection(strategy.id, reason);
        continue;
      }
      eligible.push(token);
    }
    eligible.sort((a, b) => rankCandidate(b) - rankCandidate(a));
    if (!account || account.cash_sol < size) {
      for (let i = 0; i < eligible.length; i++) noteRejection(strategy.id, "insufficient_cash");
      continue;
    }
    if (slots <= 0) {
      for (let i = 0; i < eligible.length; i++) noteRejection(strategy.id, "max_positions");
      continue;
    }
    if (cooling) {
      const reason = braked ? "daily_drawdown" : "cooldown";
      for (let i = 0; i < eligible.length; i++) noteRejection(strategy.id, reason);
      continue;
    }
    const candidates = eligible.slice(0, slots);
    for (let i = slots; i < eligible.length; i++) noteRejection(strategy.id, "max_positions");
    for (const candidate of candidates) {
    const cashNow = (await db.all<AccountRow>("SELECT strategy, cash_sol, starting_sol FROM paper_accounts WHERE strategy = $1", [strategy.id]))[0];
    if (!cashNow || cashNow.cash_sol < size) break;
    if (candidate.priceUsd == null) continue;
    let fillToken = candidate;
    if (strategy.id !== "baseline") {
      const fresh = await preEntryAntiRugCheck(candidate, strategy.id, burned);
      noteInsiderGraph(strategy.id, fresh.view.safety.graphInsidersDetected);
      if (fresh.reason) {
        noteRejection(strategy.id, fresh.reason);
        continue;
      }
      fillToken = fresh.view;
    }
    const price = sanePaperPrice(fillToken.priceUsd, fillToken.liquidityUsd);
    if (price == null) continue;
    const fill = getExecutor().fill({
      side: "buy",
      mint: candidate.address,
      priceUsd: price,
      liquidityUsd: fillToken.liquidityUsd ?? 500,
      solAmount: size,
      solUsd,
      feeBpsOverride: cfg.feeBpsOverride,
      entryDelayBps: cfg.entryDelayBps,
    });
    if (fill.tokenAmount <= 0) continue;
    const opened = new Date().toISOString();
    await db.transaction(async (tx) => {
      const debited = await tx.all<{ strategy: string }>(
        "UPDATE paper_accounts SET cash_sol = cash_sol - $2, updated_at = $3 WHERE strategy = $1 AND cash_sol >= $2 RETURNING strategy",
        [strategy.id, size, opened],
      );
      if (!debited.length) throw new Error("paper_insufficient_cash");
      await tx.run(
        `INSERT INTO paper_positions (
          id, strategy, mint, symbol, logo_url, opened_at, entry_price_usd, entry_liq, qty_tokens, cost_sol,
          remaining_qty, peak_price_usd, took_profit, last_price_usd, last_liq, last_mark_at, status, pnl_sol,
          peak_liq, ladder_step, entry_age_ms, creator, entry_mcap, strategy_version, graph_insiders_detected
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$13,$14,$15,'open',0,$16,0,$17,$18,$19,$20,$21)`,
        [
          id("pos"),
          strategy.id,
          candidate.address,
          candidate.symbol,
          candidate.logoUrl,
          opened,
          fill.priceUsd,
          fillToken.liquidityUsd,
          fill.tokenAmount,
          size,
          fill.tokenAmount,
          fill.priceUsd,
          price,
          fillToken.liquidityUsd,
          opened,
          fillToken.liquidityUsd,
          candidate.ageMs,
          candidate.creator,
          fillToken.marketCap ?? fillToken.fdv,
          strategyVersion,
          fillToken.safety.graphInsidersDetected,
        ],
      );
      await recordTrade({
        strategy: strategy.id,
        mint: candidate.address,
        symbol: candidate.symbol,
        logo: candidate.logoUrl,
        side: "buy",
        reason: "entry",
        priceUsd: fill.priceUsd,
        solAmount: size,
        tokenAmount: fill.tokenAmount,
        feeSol: fill.feeSol,
        slippageBps: fill.slippageBps,
        pnlSol: null,
        strategyVersion,
      }, tx);
    });
    noteEntry(strategy.id);
    await kvSet(`paper_last_buy:${strategy.id}`, opened);
    await noteTelegram(
      [
        `<b>PAPER</b> · ${escapeHtml(strategy.label)} buy`,
        `<b>${escapeHtml(candidate.symbol)}</b> · score ${candidate.score} · rug ${escapeHtml(candidate.rugRisk)}`,
        `${size} SOL virtual`,
        `<code>${escapeHtml(candidate.address)}</code>`,
      ].join("\n"),
      candidate.address,
    ).catch(() => undefined);
    }
  }
}

async function maybeDailySummary(): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const prev = await kvGet("paper_summary_day");
  if (prev === day) return;
  if (!prev) {
    await kvSet("paper_summary_day", day);
    return;
  }
  const db = await paperDb();
  const lines = ["<b>PAPER</b> · daily summary"];
  for (const strategy of STRATEGIES) {
    const account = (await db.all<AccountRow>("SELECT strategy, cash_sol, starting_sol FROM paper_accounts WHERE strategy = $1", [strategy.id]))[0];
    const closed = await db.all<{ n: number; wins: number; pnl: number }>(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN pnl_sol > 0 THEN 1 ELSE 0 END) AS wins,
              SUM(COALESCE(pnl_sol, 0)) AS pnl
       FROM paper_positions WHERE strategy = $1 AND status = 'closed'`,
      [strategy.id],
    );
    const cash = Number(account?.cash_sol ?? 0);
    const start = Number(account?.starting_sol ?? 0);
    lines.push(
      `${strategy.label}: cash ${cash.toFixed(2)} SOL · closed ${Number(closed[0]?.n ?? 0)} · wins ${Number(closed[0]?.wins ?? 0)} · realized ${Number(closed[0]?.pnl ?? 0).toFixed(3)} SOL · vs start ${(cash - start).toFixed(2)}`,
    );
  }
  await noteTelegram(lines.join("\n")).catch(() => undefined);
  await kvSet("paper_summary_day", day);
}

export async function tickPaper(tokens: RadarToken[], quoteAt?: string | null): Promise<void> {
  const cfg = paperConfig();
  const runtime = paperRuntime();
  if (!cfg.enabled) {
    runtime.enabled = false;
    return;
  }
  const { heartbeatPaperLease } = await import("./lease");
  if (!(await heartbeatPaperLease())) return;
  if (g.__radarPaperTick) return;
  g.__radarPaperTick = true;
  const t0 = Date.now();
  try {
    const { ensurePaperReset, consumePendingManualReset } = await import("./reset");
    await ensurePaperReset();
    await consumePendingManualReset();
    await loadPaperTelemetry();
    const { reconcilePaperTelemetryFromDb } = await import("./telemetry");
    await reconcilePaperTelemetryFromDb();
    beginPaperTick();
    await ensureAccounts();
    await paperStrategyVersion();
    const solUsd = await solUsdPrice();
    if (solUsd == null) throw new Error("SOL price unavailable");
    const db = await paperDb();
    await repairStaleZeroCloses();
    const open = await db.all<PositionRow>("SELECT * FROM paper_positions WHERE status = 'open'");
    const live = new Map(tokens.map((token) => [token.address, token]));
    const repriceAge = Date.now() - (g.__radarPaperRepriceAt ?? 0);
    if (repriceAge > 5_000) {
      const fetched = await fetchPositionQuotes(
        open.map((row) => row.mint),
        { fresh: true },
      );
      await manageOpen(open, live, solUsd, fetched.quotes);
    }
    const { paperEntriesAllowed } = await import("./control");
    if (await paperEntriesAllowed()) await maybeBuy(tokens, solUsd);
    await markDrawdowns(solUsd);
    await maybeDailySummary();
    const counts = await db.all<{ open_n: number; trade_n: number }>(
      "SELECT (SELECT COUNT(*) FROM paper_positions WHERE status = 'open') AS open_n, (SELECT COUNT(*) FROM paper_trades) AS trade_n",
    );
    runtime.openPositions = Number(counts[0]?.open_n ?? 0);
    runtime.trades = Number(counts[0]?.trade_n ?? 0);
    runtime.lastTickAt = new Date().toISOString();
    runtime.lastError = null;
    const stillOpen = await db.all<PositionRow>("SELECT * FROM paper_positions WHERE status = 'open'");
    const quotes: PositionQuote[] = stillOpen.map((row) => {
      const markedAt = row.last_mark_at ? Date.parse(row.last_mark_at) : NaN;
      const quoteAgeMs = Number.isFinite(markedAt) ? Date.now() - markedAt : null;
      const stale = quoteAgeMs == null || quoteAgeMs > cfg.staleMs;
      return {
        strategy: row.strategy,
        mint: row.mint,
        symbol: row.symbol,
        quoteAgeMs,
        source: "last_mark",
        stale,
      };
    });
    void quoteAt;
    const lastEntries = await db.all<{ strategy: string; opened_at: string }>(
      "SELECT strategy, MAX(opened_at) AS opened_at FROM paper_positions GROUP BY strategy",
    );
    for (const row of lastEntries) setBookLastEntry(row.strategy, row.opened_at);
    finishPaperTick(Date.now() - t0, quotes);
    await savePaperTelemetry();
    recordSuccess("paper", { latencyMs: Date.now() - t0, items: runtime.openPositions });
  } catch (err) {
    notePaperError(err);
    runtime.lastError = err instanceof Error ? err.message : String(err);
    recordFailure("paper", err, { latencyMs: Date.now() - t0 });
    log("warn", "paper", "tick_failed", { error: runtime.lastError });
  } finally {
    await flushPaperTelegram().catch((err) => notePaperError(err));
    g.__radarPaperTick = false;
  }
}

async function markDrawdowns(solUsd: number): Promise<void> {
  const db = await paperDb();
  for (const strategy of STRATEGIES) {
    const account = (
      await db.all<{ cash_sol: number; peak_equity: number | null; max_drawdown: number | null }>(
        "SELECT cash_sol, peak_equity, max_drawdown FROM paper_accounts WHERE strategy = $1",
        [strategy.id],
      )
    )[0];
    if (!account) continue;
    const open = await db.all<{ remaining_qty: number; last_price_usd: number | null }>(
      "SELECT remaining_qty, last_price_usd FROM paper_positions WHERE strategy = $1 AND status = 'open'",
      [strategy.id],
    );
    const marked = open.reduce((sum, row) => sum + (solUsd > 0 ? (Number(row.remaining_qty) * Number(row.last_price_usd || 0)) / solUsd : 0), 0);
    const equity = Number(account.cash_sol) + marked;
    const peak = Math.max(Number(account.peak_equity ?? equity), equity);
    const drawdown = peak > 0 ? (peak - equity) / peak : 0;
    const maxDrawdown = Math.max(Number(account.max_drawdown ?? 0), drawdown);
    await db.run("UPDATE paper_accounts SET peak_equity = $2, max_drawdown = $3 WHERE strategy = $1", [strategy.id, peak, maxDrawdown]);
  }
}

async function repairStaleZeroCloses(): Promise<void> {
  if ((await kvGet("paper_stale_repair_v1")) === "done") return;
  const db = await paperDb();
  const rows = await db.all<{ id: string; strategy: string; mint: string; pnl_sol: number | null; cost_sol: number }>(
    "SELECT id, strategy, mint, pnl_sol, cost_sol FROM paper_positions WHERE status = 'closed' AND exit_reason = 'stale'",
  );
  for (const row of rows) {
    const loss = Number(row.pnl_sol ?? 0);
    if (loss < 0) {
      await db.run("UPDATE paper_accounts SET cash_sol = cash_sol + $2, updated_at = $3 WHERE strategy = $1", [
        row.strategy,
        -loss,
        new Date().toISOString(),
      ]);
    }
    await db.run("UPDATE paper_positions SET exit_reason = 'data_error', exclude_from_stats = 1, pnl_sol = 0 WHERE id = $1", [row.id]);
    await db.run("UPDATE paper_trades SET reason = 'data_error', pnl_sol = 0 WHERE reason = 'stale' AND mint = $1", [row.mint]);
  }
  await kvSet("paper_stale_repair_v1", "done");
}

export async function closeAllPaperPositions(live?: Map<string, RadarToken>, solUsdHint?: number): Promise<void> {
  const db = await paperDb();
  const solUsd = solUsdHint ?? (await solUsdPrice());
  if (solUsd == null) throw new Error("SOL price unavailable");
  const open = await db.all<PositionRow>("SELECT * FROM paper_positions WHERE status = 'open'");
  for (const position of open) {
    const token = live?.get(position.mint);
    if (token && rugCollapsed(token, position.entry_liq)) {
      await exitZero(position, solUsd, "rug");
      continue;
    }
    const price = sanePaperPrice(token?.priceUsd ?? position.last_price_usd, token?.liquidityUsd ?? position.last_liq, position.entry_price_usd);
    if (price == null) {
      await exitZero(position, solUsd, "stop_total");
      continue;
    }
    await sellPosition(position, position.remaining_qty, price, token?.liquidityUsd ?? position.last_liq ?? 500, solUsd, "stop_total", true);
  }
}

export async function repricePaperPositions(): Promise<void> {
  const cfg = paperConfig();
  if (!cfg.enabled) return;
  const { heartbeatPaperLease } = await import("./lease");
  if (!(await heartbeatPaperLease())) return;
  if (g.__radarPaperReprice || g.__radarPaperTick) return;
  g.__radarPaperReprice = true;
  const t0 = Date.now();
  try {
    const { ensurePaperReset, consumePendingManualReset } = await import("./reset");
    await ensurePaperReset();
    await consumePendingManualReset();
    const db = await paperDb();
    const open = await db.all<PositionRow>("SELECT * FROM paper_positions WHERE status = 'open'");
    const { noteReprice } = await import("./telemetry");
    if (!open.length) {
      noteReprice({ intervalMs: 0, latencyMs: 0, rateLimited: false, positions: [] });
      return;
    }
    const solUsd = await solUsdPrice();
    if (solUsd == null) return;
    const { getCachedToken } = await import("../feed");
    const live = new Map<string, RadarToken>();
    const liquidityHints = new Map<string, number | null>();
    for (const row of open) {
      const token = getCachedToken(row.mint)?.token;
      if (token) live.set(row.mint, token);
      liquidityHints.set(row.mint, token?.liquidityUsd ?? row.last_liq ?? null);
    }
    const fetched = await fetchPositionQuotes(
      open.map((row) => row.mint),
      { fresh: true, liquidityHints },
    );
    await manageOpen(open, live, solUsd, fetched.quotes);
    g.__radarPaperRepriceAt = Date.now();
    const stillOpen = await db.all<PositionRow>("SELECT * FROM paper_positions WHERE status = 'open'");
    const quotes: PositionQuote[] = stillOpen.map((row) => {
      const quote = fetched.quotes.get(row.mint);
      const markedAt = row.last_mark_at ? Date.parse(row.last_mark_at) : NaN;
      const quoteAgeMs = Number.isFinite(markedAt) ? Date.now() - markedAt : null;
      return {
        strategy: row.strategy,
        mint: row.mint,
        symbol: row.symbol,
        quoteAgeMs,
        source: quote?.source || "last_mark",
        stale: quoteAgeMs == null || quoteAgeMs > cfg.staleMs,
      };
    });
    noteReprice({
      intervalMs: Date.now() - t0,
      latencyMs: fetched.latencyMs,
      rateLimited: fetched.rateLimited,
      positions: quotes,
    });
    const { publishPaperStream } = await import("./stream");
    const { getPaperLive } = await import("./report");
    publishPaperStream(await getPaperLive());
    await flushPaperTelegram().catch((err) => notePaperError(err));
  } catch (err) {
    notePaperError(err);
  } finally {
    g.__radarPaperReprice = false;
  }
}

export function startPaperLoops(): void {
  if (g.__radarPaperLoops) return;
  g.__radarPaperLoops = true;
  const loop = async () => {
    const started = Date.now();
    const previous = g.__radarPaperRepriceStartedAt ?? 0;
    g.__radarPaperRepriceStartedAt = started;
    const { currentRepriceMs, noteRepriceInterval } = await import("./telemetry");
    if (previous > 0) noteRepriceInterval(started - previous);
    try {
      await repricePaperPositions();
    } catch {
      // Next interval retries.
    }
    const target = currentRepriceMs();
    const wait = Math.max(0, target - (Date.now() - started));
    setTimeout(() => {
      void loop();
    }, wait);
  };
  void loop();
  setInterval(() => {
    void import("./lease")
      .then(async ({ heartbeatPaperLease }) => {
        if (await heartbeatPaperLease()) {
          const { ensurePaperReset, consumePendingManualReset } = await import("./reset");
          await ensurePaperReset();
          await consumePendingManualReset();
        }
      })
      .catch(() => undefined);
  }, 2_000);
}

export async function resetPaper(): Promise<void> {
  const db = await paperDb();
  await db.run("DELETE FROM paper_trades");
  await db.run("DELETE FROM paper_positions");
  await db.run("DELETE FROM paper_accounts");
  await ensureAccounts();
  const runtime = paperRuntime();
  runtime.openPositions = 0;
  runtime.trades = 0;
}
