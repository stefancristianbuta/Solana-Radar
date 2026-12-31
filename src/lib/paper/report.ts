import { getDb } from "../db";
import { paperConfig } from "./config";
import { ensureAccounts, paperRuntime } from "./engine";
import { sanePaperPrice, solUsdPrice } from "./prices";
import { STRATEGIES } from "./strategies";
import { paperWhyNoTrades } from "./telemetry";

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
}

export interface PaperPayload {
  enabled: boolean;
  generatedAt: string;
  solUsd: number | null;
  stopLossPct: number;
  runtime: ReturnType<typeof paperRuntime>;
  strategies: PaperStrategyView[];
  trades: PaperTrade[];
}

function n(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function getPaperReport(limit = 80): Promise<PaperPayload> {
  const cfg = paperConfig();
  await ensureAccounts();
  const db = await getDb();
  const solUsd = await solUsdPrice();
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
    }>("SELECT * FROM paper_positions WHERE strategy = $1 AND status = 'open' ORDER BY opened_at DESC", [strategy.id]);
    const closedRows = await db.all<{ pnl_sol: number | null }>(
      "SELECT pnl_sol FROM paper_positions WHERE strategy = $1 AND status = 'closed'",
      [strategy.id],
    );
    const pnls = closedRows.map((row) => n(row.pnl_sol)).sort((a, b) => a - b);
    const wins = pnls.filter((pnl) => pnl > 0);
    const losses = pnls.filter((pnl) => pnl < 0);
    const grossWin = wins.reduce((sum, pnl) => sum + pnl, 0);
    const grossLoss = Math.abs(losses.reduce((sum, pnl) => sum + pnl, 0));
    const closedN = pnls.length;
    const median = closedN ? (closedN % 2 ? pnls[(closedN - 1) / 2] : (pnls[closedN / 2 - 1] + pnls[closedN / 2]) / 2) : null;
    const open: PaperPositionView[] = openRows.map((row) => {
      const price = sanePaperPrice(n(row.last_price_usd), n(row.last_liq), n(row.entry_price_usd));
      const markSol = price != null && solUsd ? (n(row.remaining_qty) * price) / solUsd : 0;
      const costLeft = n(row.qty_tokens) > 0 ? n(row.cost_sol) * (n(row.remaining_qty) / n(row.qty_tokens)) : 0;
      return {
        id: row.id,
        strategy: row.strategy,
        mint: row.mint,
        symbol: row.symbol,
        logoUrl: row.logo_url,
        openedAt: row.opened_at,
        entryPriceUsd: n(row.entry_price_usd),
        lastPriceUsd: price,
        remainingQty: n(row.remaining_qty),
        costSol: costLeft,
        markSol,
        unrealizedSol: markSol != null ? markSol - costLeft : null,
        tookProfit: Number(row.took_profit) === 1,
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
  }));

  return {
    enabled: cfg.enabled,
    generatedAt: new Date().toISOString(),
    solUsd,
    stopLossPct: cfg.stopLossPct,
    runtime: paperRuntime(),
    strategies,
    trades,
  };
}

export function paperTradesCsv(trades: PaperTrade[]): string {
  const header = "createdAt,strategy,side,reason,symbol,mint,priceUsd,solAmount,tokenAmount,feeSol,slippageBps,pnlSol";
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
    ].join(","),
  );
  return [header, ...lines].join("\n");
}
