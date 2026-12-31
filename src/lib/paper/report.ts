import { getDb } from "../db";
import { paperConfig } from "./config";
import { ensureAccounts, paperRuntime, readPaperStrategyVersion } from "./engine";
import { sanePaperPrice, solUsdPrice } from "./prices";
import { STRATEGIES } from "./strategies";
import { paperWhyNoTrades, paperTelemetrySnapshot } from "./telemetry";
import { readPaperControl } from "./control";
import { holdMsFor } from "./strategies";
import { getCachedToken } from "../feed";

export interface PaperTrade {
  id: string;
  strategy: string;
  mint: string;
  symbol: string | null;
  logoUrl: string | null;
  side: string;
  reason: string;
  priceUsd: number | null;
  solAmount: number;
  tokenAmount: number;
  feeSol: number;
  slippageBps: number;
  pnlSol: number | null;
  createdAt: string;
  strategyVersion: string | null;
}

export interface PaperPositionView {
  id: string;
  strategy: string;
  mint: string;
  symbol: string | null;
  logoUrl: string | null;
  openedAt: string;
  entryPriceUsd: number;
  lastPriceUsd: number | null;
  remainingQty: number;
  costSol: number;
  markSol: number | null;
  unrealizedSol: number | null;
  tookProfit: boolean;
  book: string;
  heldMs: number;
  entryMcap: number | null;
  currentMcap: number | null;
  sizeSol: number;
  investedSol: number;
  unrealizedPct: number | null;
  realizedSol: number;
  pnlSol: number | null;
  pnlPct: number | null;
  stopPriceUsd: number;
  nextTargetUsd: number | null;
  trailStopUsd: number | null;
  timeStopInMs: number;
  quoteAgeMs: number | null;
  quoteSource: string | null;
  stale: boolean;
}

export interface PaperClosedView {
  id: string;
  strategy: string;
  book: string;
  mint: string;
  symbol: string | null;
  logoUrl: string | null;
  openedAt: string;
  closedAt: string | null;
  entryPriceUsd: number;
  exitPriceUsd: number | null;
  costSol: number;
  pnlSol: number | null;
  pnlPct: number | null;
  exitReason: string | null;
  excludeFromStats: boolean;
}

export interface PaperStrategyView {
  id: string;
  label: string;
  summary: string;
  cashSol: number;
  startingSol: number;
  equitySol: number;
  realizedPnlSol: number;
  unrealizedPnlSol: number;
  winRate: number | null;
  profitFactor: number | null;
  avgTradeSol: number | null;
  medianTradeSol: number | null;
  maxDrawdown: number | null;
  returnPct: number;
  edgeVsBaselinePct: number | null;
  whyNoTrades: string | null;
  closed: number;
  open: PaperPositionView[];
  rejections: Record<string, number>;
  unavailable: Record<string, number>;
  exits: Record<string, number>;
  insiderGraph: { samples: number; max: number; last: number | null };
  statsBefore: { closed: number; realizedPnlSol: number; winRate: number | null };
  statsAfter: { closed: number; realizedPnlSol: number; winRate: number | null };
}

export interface PaperPayload {
  enabled: boolean;
  generatedAt: string;
  solUsd: number | null;
  stopLossPct: number;
  runtime: ReturnType<typeof paperRuntime>;
  strategies: PaperStrategyView[];
  trades: PaperTrade[];
  closed: PaperClosedView[];
  control: Awaited<ReturnType<typeof readPaperControl>>;
  resetAt: string | null;
  repriceMs: number;
  strategyVersion: string | null;
  summary: {
    equitySol: number;
    unrealizedSol: number;
    realizedTodaySol: number;
    realizedAllTimeSol: number;
    openPositions: number;
    winRate: number | null;
  };
}

function n(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function getPaperReport(limit = 80): Promise<PaperPayload> {
  const cfg = paperConfig();
  const { ensurePaperReset, paperResetAt } = await import("./reset");
  await ensurePaperReset();
  await ensureAccounts();
  const db = await getDb();
  const solUsd = await solUsdPrice();
  const telemetry = paperTelemetrySnapshot();
  const strategies: PaperStrategyView[] = [];
  for (const strategy of STRATEGIES) {
    const account = (
      await db.all<{ cash_sol: number; starting_sol: number; max_drawdown: number | null }>(
        "SELECT cash_sol, starting_sol, max_drawdown FROM paper_accounts WHERE strategy = $1",
        [strategy.id],
      )
    )[0];
    const openRows = await db.all<{
      id: string;
      strategy: string;
      mint: string;
      symbol: string | null;
      logo_url: string | null;
      opened_at: string;
      entry_price_usd: number;
      last_price_usd: number | null;
      last_liq: number | null;
      remaining_qty: number;
      qty_tokens: number;
      cost_sol: number;
      took_profit: number;
      pnl_sol: number | null;
      peak_price_usd: number | null;
      ladder_step: number | null;
      entry_age_ms: number | null;
      entry_mcap: number | null;
      last_mark_at: string | null;
    }>("SELECT * FROM paper_positions WHERE strategy = $1 AND status = 'open' ORDER BY opened_at DESC", [strategy.id]);
    const closedRows = await db.all<{ pnl_sol: number | null; strategy_version: string | null }>(
      "SELECT pnl_sol, strategy_version FROM paper_positions WHERE strategy = $1 AND status = 'closed' AND COALESCE(exclude_from_stats, 0) = 0",
      [strategy.id],
    );
    const pnls = closedRows.map((row) => n(row.pnl_sol)).sort((a, b) => a - b);
    const splitStats = (rows: { pnl_sol: number | null }[]) => {
      const values = rows.map((row) => n(row.pnl_sol));
      const wins = values.filter((pnl) => pnl > 0).length;
      return {
        closed: values.length,
        realizedPnlSol: values.reduce((sum, pnl) => sum + pnl, 0),
        winRate: values.length ? wins / values.length : null,
      };
    };
    const statsBefore = splitStats(closedRows.filter((row) => !row.strategy_version));
    const statsAfter = splitStats(closedRows.filter((row) => Boolean(row.strategy_version)));
    const wins = pnls.filter((pnl) => pnl > 0);
    const losses = pnls.filter((pnl) => pnl < 0);
    const grossWin = wins.reduce((sum, pnl) => sum + pnl, 0);
    const grossLoss = Math.abs(losses.reduce((sum, pnl) => sum + pnl, 0));
    const closedN = pnls.length;
    const median = closedN ? (closedN % 2 ? pnls[(closedN - 1) / 2] : (pnls[closedN / 2 - 1] + pnls[closedN / 2]) / 2) : null;
    const quotes = new Map(telemetry.positions.map((quote) => [`${quote.strategy}:${quote.mint}`, quote]));
    const bookTel = telemetry.books[strategy.id];
    const open: PaperPositionView[] = openRows.map((row) => {
      const price = sanePaperPrice(n(row.last_price_usd), n(row.last_liq), n(row.entry_price_usd));
      const markSol = price != null && solUsd ? (n(row.remaining_qty) * price) / solUsd : 0;
      const costLeft = n(row.qty_tokens) > 0 ? n(row.cost_sol) * (n(row.remaining_qty) / n(row.qty_tokens)) : 0;
      const live = getCachedToken(row.mint)?.token;
      const entry = n(row.entry_price_usd);
      const desk = row.strategy === "desk";
      const stopPct = desk ? cfg.deskStopLossPct : cfg.stopLossPct;
      const trailPct = desk ? cfg.deskTrailPct : cfg.trailPct;
      const step = Number(row.ladder_step ?? 0);
      const tookProfit = Number(row.took_profit) === 1;
      const nextMultiple = desk ? (tookProfit ? null : 2) : step < 1 ? cfg.takeProfitMultiple : step === 1 ? cfg.ladder4x : step === 2 ? cfg.ladder8x : null;
      const peak = n(row.peak_price_usd) || entry;
      const heldMs = Math.max(0, Date.now() - Date.parse(row.opened_at));
      const quote = quotes.get(`${row.strategy}:${row.mint}`);
      const quoteAgeMs = quote?.quoteAgeMs ?? (row.last_mark_at ? Date.now() - Date.parse(row.last_mark_at) : null);
      const unrealizedSol = markSol - costLeft;
      return {
        id: row.id,
        strategy: row.strategy,
        book: strategy.label,
        mint: row.mint,
        symbol: row.symbol,
        logoUrl: row.logo_url,
        openedAt: row.opened_at,
        heldMs,
        entryPriceUsd: entry,
        entryMcap: row.entry_mcap == null ? null : n(row.entry_mcap),
        lastPriceUsd: price,
        currentMcap: live?.marketCap ?? live?.fdv ?? null,
        remainingQty: n(row.remaining_qty),
        costSol: costLeft,
        sizeSol: costLeft,
        investedSol: n(row.cost_sol),
        markSol,
        unrealizedSol,
        unrealizedPct: costLeft > 0 ? (unrealizedSol / costLeft) * 100 : null,
        realizedSol: n(row.pnl_sol),
        pnlSol: n(row.pnl_sol) + unrealizedSol,
        pnlPct: n(row.cost_sol) > 0 ? ((n(row.pnl_sol) + unrealizedSol) / n(row.cost_sol)) * 100 : null,
        tookProfit,
        stopPriceUsd: entry * (1 - stopPct / 100),
        nextTargetUsd: nextMultiple == null ? null : entry * nextMultiple,
        trailStopUsd: tookProfit ? peak * (1 - trailPct / 100) : null,
        timeStopInMs: Math.max(0, holdMsFor(row.strategy, row.entry_age_ms == null ? null : n(row.entry_age_ms), cfg) - heldMs),
        quoteAgeMs,
        quoteSource: quote?.source ?? (row.last_mark_at ? "last_mark" : null),
        stale: quote?.stale ?? (quoteAgeMs == null || quoteAgeMs > cfg.staleMs),
      };
    });
    const unrealized = open.reduce((sum, row) => sum + (row.unrealizedSol ?? 0), 0);
    const markValue = open.reduce((sum, row) => sum + (row.markSol ?? 0), 0);
    const cash = n(account?.cash_sol ?? cfg.startingSol);
    const starting = n(account?.starting_sol ?? cfg.startingSol);
    const equity = cash + markValue;
    strategies.push({
      id: strategy.id,
      label: strategy.label,
      summary: strategy.summary,
      cashSol: cash,
      startingSol: starting,
      equitySol: equity,
      realizedPnlSol: pnls.reduce((sum, pnl) => sum + pnl, 0),
      unrealizedPnlSol: unrealized,
      winRate: closedN ? wins.length / closedN : null,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : null,
      avgTradeSol: closedN ? pnls.reduce((sum, pnl) => sum + pnl, 0) / closedN : null,
      medianTradeSol: median,
      maxDrawdown: account?.max_drawdown == null ? null : n(account.max_drawdown),
      returnPct: starting > 0 ? ((equity - starting) / starting) * 100 : 0,
      edgeVsBaselinePct: null,
      whyNoTrades: paperWhyNoTrades(strategy.id),
      closed: closedN,
      open,
      rejections: bookTel?.lastTick.rejections ?? {},
      unavailable: bookTel?.lastTick.unavailable ?? {},
      exits: bookTel?.lastTick.exits ?? {},
      insiderGraph: bookTel?.lastTick.insiderGraph ?? { samples: 0, max: 0, last: null },
      statsBefore,
      statsAfter,
    });
  }
  const baselineReturn = strategies.find((row) => row.id === "baseline")?.returnPct ?? 0;
  for (const strategy of strategies) {
    strategy.edgeVsBaselinePct = strategy.id === "baseline" ? 0 : strategy.returnPct - baselineReturn;
  }
  const trades = (
    await db.all<{
      id: string;
      strategy: string;
      mint: string;
      symbol: string | null;
      logo_url: string | null;
      side: string;
      reason: string;
      price_usd: number | null;
      sol_amount: number;
      token_amount: number;
      fee_sol: number;
      slippage_bps: number;
      pnl_sol: number | null;
      created_at: string;
      strategy_version: string | null;
    }>("SELECT * FROM paper_trades ORDER BY created_at DESC LIMIT $1", [Math.min(500, Math.max(1, limit))])
  ).map((row) => ({
    id: row.id,
    strategy: row.strategy,
    mint: row.mint,
    symbol: row.symbol,
    logoUrl: row.logo_url,
    side: row.side,
    reason: row.reason,
    priceUsd: row.price_usd == null ? null : n(row.price_usd),
    solAmount: n(row.sol_amount),
    tokenAmount: n(row.token_amount),
    feeSol: n(row.fee_sol),
    slippageBps: n(row.slippage_bps),
    pnlSol: row.pnl_sol == null ? null : n(row.pnl_sol),
    createdAt: row.created_at,
    strategyVersion: row.strategy_version ?? null,
  }));

  const labels = new Map<string, string>(STRATEGIES.map((strategy) => [strategy.id, strategy.label]));
  const closed = (
    await db.all<{
      id: string;
      strategy: string;
      mint: string;
      symbol: string | null;
      logo_url: string | null;
      opened_at: string;
      closed_at: string | null;
      entry_price_usd: number;
      last_price_usd: number | null;
      cost_sol: number;
      pnl_sol: number | null;
      exit_reason: string | null;
      exclude_from_stats: number | null;
    }>(
      "SELECT id, strategy, mint, symbol, logo_url, opened_at, closed_at, entry_price_usd, last_price_usd, cost_sol, pnl_sol, exit_reason, exclude_from_stats FROM paper_positions WHERE status = 'closed' ORDER BY closed_at DESC LIMIT $1",
      [Math.min(200, Math.max(1, limit))],
    )
  ).map((row) => {
    const cost = n(row.cost_sol);
    const pnl = row.pnl_sol == null ? null : n(row.pnl_sol);
    return {
      id: row.id,
      strategy: row.strategy,
      book: labels.get(row.strategy) ?? row.strategy,
      mint: row.mint,
      symbol: row.symbol,
      logoUrl: row.logo_url,
      openedAt: row.opened_at,
      closedAt: row.closed_at,
      entryPriceUsd: n(row.entry_price_usd),
      exitPriceUsd: row.last_price_usd == null ? null : n(row.last_price_usd),
      costSol: cost,
      pnlSol: pnl,
      pnlPct: pnl != null && cost > 0 ? (pnl / cost) * 100 : null,
      exitReason: row.exit_reason,
      excludeFromStats: Number(row.exclude_from_stats ?? 0) === 1,
    };
  });

  const closedAll = strategies.reduce((sum, book) => sum + book.closed, 0);
  const winsAll = strategies.reduce((sum, book) => sum + (book.winRate == null ? 0 : book.winRate * book.closed), 0);
  const viennaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const todayRows = await db.all<{ pnl_sol: number | null; closed_at: string | null }>(
    "SELECT pnl_sol, closed_at FROM paper_positions WHERE status = 'closed' AND closed_at IS NOT NULL AND COALESCE(exclude_from_stats, 0) = 0",
  );
  const realizedToday = todayRows
    .filter((row) => row.closed_at && new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(row.closed_at)) === viennaDay)
    .reduce((sum, row) => sum + n(row.pnl_sol), 0);

  return {
    enabled: cfg.enabled,
    generatedAt: new Date().toISOString(),
    solUsd,
    stopLossPct: cfg.stopLossPct,
    runtime: paperRuntime(),
    strategies,
    trades,
    closed,
    control: await readPaperControl(),
    resetAt: await paperResetAt(),
    repriceMs: paperTelemetrySnapshot().reprice.actualMs,
    strategyVersion: (await readPaperStrategyVersion()) ?? paperTelemetrySnapshot().strategyVersion,
    summary: {
      equitySol: strategies.reduce((sum, book) => sum + book.equitySol, 0),
      unrealizedSol: strategies.reduce((sum, book) => sum + book.unrealizedPnlSol, 0),
      realizedTodaySol: realizedToday,
      realizedAllTimeSol: strategies.reduce((sum, book) => sum + book.realizedPnlSol, 0),
      openPositions: strategies.reduce((sum, book) => sum + book.open.length, 0),
      winRate: closedAll ? winsAll / closedAll : null,
    },
  };
}

export async function getPaperLive(): Promise<{
  generatedAt: string;
  repriceMs: number;
  targetMs: number;
  equitySol: number;
  open: PaperPositionView[];
  resetAt: string | null;
  control: PaperPayload["control"];
}> {
  const report = await getPaperReport(1);
  return {
    generatedAt: report.generatedAt,
    repriceMs: paperTelemetrySnapshot().reprice.actualMs,
    targetMs: paperTelemetrySnapshot().reprice.targetMs,
    equitySol: report.summary.equitySol,
    open: report.strategies.flatMap((strategy) => strategy.open),
    resetAt: report.resetAt,
    control: report.control,
  };
}

export function paperTradesCsv(trades: PaperTrade[]): string {
  const header = "createdAt,strategy,side,reason,symbol,mint,priceUsd,solAmount,tokenAmount,feeSol,slippageBps,pnlSol,strategyVersion";
  const lines = trades.map((trade) =>
    [
      trade.createdAt,
      trade.strategy,
      trade.side,
      trade.reason,
      JSON.stringify(trade.symbol ?? ""),
      trade.mint,
      trade.priceUsd ?? "",
      trade.solAmount,
      trade.tokenAmount,
      trade.feeSol,
      trade.slippageBps,
      trade.pnlSol ?? "",
      trade.strategyVersion ?? "",
    ].join(","),
  );
  return [header, ...lines].join("\n");
}
