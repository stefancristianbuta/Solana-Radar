"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { TokenLogo } from "@/components/TokenLogo";
import { formatViennaDateTime } from "@/lib/format";
import type { PaperClosedView, PaperPayload, PaperPositionView, PaperStrategyView } from "@/lib/paper/report";

function sol(n: number | null | undefined, digits = 3): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

function signedSol(n: number | null | undefined, digits = 3): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}`;
}

function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}

function tone(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n === 0) return "text-white/80";
  return n < 0 ? "text-rose" : "text-mint";
}

function held(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

function px(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1) return `$${n.toFixed(4)}`;
  const exp = Math.floor(Math.log10(Math.abs(n) || 1));
  const decimals = Math.min(10, Math.max(4, -exp + 3));
  return `$${n.toFixed(decimals).replace(/0+$/, "").replace(/\.$/, "")}`;
}

function mcap(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${Math.round(n)}`;
}

function usd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function exitTag(reason: string | null): string {
  switch (reason) {
    case "stop_loss":
      return "SL";
    case "ladder_2x":
      return "TP 2x";
    case "ladder_4x":
      return "TP 4x";
    case "ladder_8x":
      return "TP 8x";
    case "trailing_stop":
      return "Trail";
    case "time_stop":
      return "Time";
    case "liquidity_drain":
      return "Drain";
    case "flash_crash":
      return "Flash";
    case "fast_liquidity_drain":
      return "Fast liq";
    case "rug":
      return "Rug";
    case "stale_haircut":
      return "Stale";
    case "absurd_price":
      return "Bad px";
    case "stop_total":
      return "Stop";
    case "data_error":
      return "Data";
    default:
      return reason ? reason.replaceAll("_", " ") : "—";
  }
}

function isRunning(mode: string | undefined, envDisabled?: boolean): boolean {
  return !envDisabled && mode === "active";
}

export default function PaperPage() {
  const [data, setData] = useState<PaperPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [book, setBook] = useState("all");
  const [tab, setTab] = useState<"open" | "hist">("open");
  const [openId, setOpenId] = useState<string | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [optimisticMode, setOptimisticMode] = useState<"active" | "stopped" | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/paper", { cache: "no-store" });
        if (!res.ok) throw new Error(`Paper HTTP ${res.status}`);
        const json = (await res.json()) as PaperPayload;
        if (alive) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Failed to load paper book");
      }
    };
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 5_000);
    let poll: ReturnType<typeof setInterval> | null = null;
    const source = new EventSource("/api/paper/stream");
    source.onmessage = (event) => {
      try {
        const live = JSON.parse(event.data) as {
          repriceMs?: number;
          equitySol?: number;
          open?: PaperPositionView[];
          resetAt?: string | null;
        };
        if (!alive || !live.open) return;
        setData((prev) => {
          if (!prev) return prev;
          if (live.resetAt && live.resetAt !== prev.resetAt) {
            void load();
            return prev;
          }
          const byId = new Map(live.open!.map((row) => [row.id, row]));
          return {
            ...prev,
            repriceMs: live.repriceMs ?? prev.repriceMs,
            summary: {
              ...prev.summary,
              equitySol: live.equitySol ?? prev.summary.equitySol,
              openPositions: live.open!.length,
            },
            strategies: prev.strategies.map((strategy) => ({
              ...strategy,
              open: live.open!.filter((row) => row.strategy === strategy.id).map((row) => byId.get(row.id) ?? row),
            })),
          };
        });
      } catch {
        // Ignore a malformed event and keep the last book.
      }
    };
    source.onerror = () => {
      source.close();
      if (!poll) {
        poll = setInterval(() => {
          if (!document.hidden) void load();
        }, 1_000);
      }
    };
    return () => {
      alive = false;
      clearInterval(id);
      if (poll) clearInterval(poll);
      source.close();
    };
  }, []);

  const positions = useMemo(() => {
    const rows = (data?.strategies ?? []).flatMap((strategy) => strategy.open);
    return book === "all" ? rows : rows.filter((row) => row.strategy === book);
  }, [data, book]);

  const history = useMemo(() => {
    const rows = data?.closed ?? [];
    return book === "all" ? rows : rows.filter((row) => row.strategy === book);
  }, [data, book]);

  const toggleControl = async () => {
    if (busy) return;
    const currentlyRunning = isRunning(optimisticMode ?? data?.control.mode, data?.control.envDisabled);
    const action = currentlyRunning ? "stop" : "start";
    const nextMode = action === "stop" ? "stopped" : "active";
    setOptimisticMode(nextMode);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch("/api/paper/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { error?: string; control?: PaperPayload["control"] };
      if (!res.ok || !json.control) throw new Error(json.error || "Request failed");
      setData((prev) => (prev ? { ...prev, control: json.control! } : prev));
      setOptimisticMode(null);
    } catch (err) {
      setOptimisticMode(null);
      setNotice(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const requestReset = async () => {
    if (busy) return;
    if (!confirmReset) {
      setConfirmReset(true);
      setNotice(null);
      window.setTimeout(() => setConfirmReset(false), 5_000);
      return;
    }
    setConfirmReset(false);
    setBusy(true);
    try {
      const res = await fetch("/api/paper/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = (await res.json()) as { error?: string; resetAt?: string | null; pending?: boolean; control?: PaperPayload["control"] };
      if (!res.ok) throw new Error(json.error || "Reset failed");
      const paper = await fetch("/api/paper", { cache: "no-store" });
      if (paper.ok) setData((await paper.json()) as PaperPayload);
      setNotice(json.pending ? "Reset queued" : "Reset complete");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  };

  const control = data?.control;
  const equity = data?.summary.equitySol ?? 0;
  const starting = (data?.strategies ?? []).reduce((sum, row) => sum + row.startingSol, 0);
  const allTimePnl = data ? equity - starting : null;
  const todayPnl = data?.summary.realizedTodaySol ?? null;
  const usdBal = data?.solUsd != null ? equity * data.solUsd : null;
  const running = data ? isRunning(optimisticMode ?? control?.mode, control?.envDisabled) : true;
  const statsBooks = book === "all" ? data?.strategies ?? [] : (data?.strategies ?? []).filter((row) => row.id === book);

  return (
    <main className="safe-bottom safe-top">
      <header className="feed-header sticky top-0 z-30 px-3 pb-2 pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/40">Paper · SOL</div>
            <div className="font-mono text-[26px] font-medium leading-none tabular tracking-tight">
              {data ? sol(equity, 2) : "—"}
            </div>
            <div className="mt-1 font-mono text-[11px] tabular text-white/45">{usd(usdBal)}</div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${running ? "bg-mint/15 text-mint" : "bg-rose/20 text-rose"}`}>
              {running ? "Running" : "Stopped"}
            </span>
            <div className="text-right text-[10px] text-white/40">
              {control?.envDisabled ? "PAPER_TRADING_ENABLED off" : control?.by ? `${control.by}` : "default"}
              {control?.at ? ` · ${formatViennaDateTime(control.at)}` : ""}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className={`min-h-10 rounded-full px-4 text-[12px] font-semibold ${running ? "bg-rose/20 text-rose" : "bg-mint/15 text-mint"}`}
                onClick={() => void toggleControl()}
              >
                {running ? "Stop" : "Start"}
              </button>
              <button
                type="button"
                className={`min-h-10 rounded-full px-4 text-[12px] font-semibold ${confirmReset ? "bg-amber-300/20 text-amber-200" : "bg-white/10 text-white/80"}`}
                onClick={() => void requestReset()}
              >
                {confirmReset ? "Confirm" : "Reset"}
              </button>
            </div>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[12px] tabular">
          <Metric label="Today" value={signedSol(todayPnl, 3)} className={tone(todayPnl)} />
          <Metric label="PnL" value={signedSol(allTimePnl, 3)} className={tone(allTimePnl)} />
          <Metric label="Open" value={data ? String(data.summary.openPositions) : "—"} />
        </div>
        {notice && <p className="mt-1.5 text-[11px] text-amber-200">{notice}</p>}
        {error && <p className="mt-1.5 text-[11px] text-rose">{error}</p>}
        {data?.resetAt && <p className="mt-1 text-[10px] text-white/35">Reset at {formatViennaDateTime(data.resetAt)}</p>}
        {data?.strategyVersion && <p className="mt-0.5 text-[10px] text-white/35">{data.strategyVersion}</p>}
        {data?.repriceMs != null && (
          <p className="mt-0.5 text-[10px] text-white/35">Quote {Math.round(data.repriceMs / 100) / 10}s</p>
        )}
      </header>

      <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto px-3 pb-1">
        <Chip active={book === "all"} label="All" value={allTimePnl != null && starting > 0 ? (allTimePnl / starting) * 100 : null} onClick={() => setBook("all")} />
        {(data?.strategies ?? []).map((strategy) => (
          <Chip
            key={strategy.id}
            active={book === strategy.id}
            label={strategy.label}
            value={strategy.returnPct}
            onClick={() => setBook(strategy.id)}
          />
        ))}
      </div>

      <div className="mt-2 flex border-b border-white/10 px-3">
        <Tab active={tab === "open"} label="Positions" count={positions.length} onClick={() => setTab("open")} />
        <Tab active={tab === "hist"} label="History" count={history.length} onClick={() => setTab("hist")} />
      </div>

      {tab === "open" ? (
        <section>
          {positions.map((position) => (
            <PositionRow
              key={position.id}
              position={position}
              expanded={openId === position.id}
              onToggle={() => setOpenId((current) => (current === position.id ? null : position.id))}
            />
          ))}
          {data && positions.length === 0 && <p className="px-3 py-8 text-center text-xs text-white/35">No open positions.</p>}
        </section>
      ) : (
        <section>
          {history.map((row) => (
            <HistoryRow key={row.id} row={row} />
          ))}
          {data && history.length === 0 && <p className="px-3 py-8 text-center text-xs text-white/35">No closed trades.</p>}
          <div className="px-3 py-2 text-right">
            <a href="/api/paper?format=csv" className="text-[11px] text-mint">
              CSV
            </a>
          </div>
        </section>
      )}

      <section className="mx-3 mt-3 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
        <button
          type="button"
          className="flex min-h-12 w-full items-center justify-between px-3 text-left"
          onClick={() => setStatsOpen((open) => !open)}
        >
          <span className="text-sm font-semibold">Stats</span>
          <span className="text-xs text-white/40">{statsOpen ? "Hide" : "Show"}</span>
        </button>
        {statsOpen && (
          <div className="space-y-3 border-t border-white/10 px-3 py-3">
            {statsBooks.map((strategy) => (
              <BookStats key={strategy.id} strategy={strategy} />
            ))}
            <p className="text-[10px] leading-4 text-white/35">
              Full telemetry is on <Link href="/status" className="text-mint">/status</Link>. Losses are shown in red. Compare each book with Baseline.
            </p>
          </div>
        )}
      </section>
    </main>
  );
}

function Metric({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-white/35">{label}</div>
      <div className={className ?? "text-white"}>{value}</div>
    </div>
  );
}

function Chip({
  active,
  label,
  value,
  onClick,
}: {
  active: boolean;
  label: string;
  value: number | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold ${
        active ? "bg-white text-ink-950" : "bg-white/10 text-white/80"
      }`}
    >
      <span>{label}</span>
      <span className={`font-mono tabular ${active ? toneOnLight(value) : tone(value)}`}>{pct(value, 1)}</span>
    </button>
  );
}

function toneOnLight(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n === 0) return "text-ink-950/70";
  return n < 0 ? "text-rose" : "text-emerald-700";
}

function Tab({ active, label, count, onClick }: { active: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 flex-1 border-b-2 text-sm font-semibold ${active ? "border-mint text-white" : "border-transparent text-white/40"}`}
    >
      {label}
      <span className="ml-1 font-mono text-[11px] tabular text-white/35">{count}</span>
    </button>
  );
}

function PositionRow({
  position,
  expanded,
  onToggle,
}: {
  position: PaperPositionView;
  expanded: boolean;
  onToggle: () => void;
}) {
  const nextTp = position.nextTargetUsd == null ? "trail" : px(position.nextTargetUsd);
  return (
    <div className="border-b border-white/10">
      <button type="button" onClick={onToggle} className="flex min-h-[68px] w-full items-center gap-2.5 px-3 py-2 text-left">
        <TokenLogo mint={position.mint} symbol={position.symbol || "?"} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="truncate text-[15px] font-semibold">{position.symbol || "UNKNOWN"}</div>
            <div className={`font-mono text-[18px] font-semibold tabular ${tone(position.pnlPct)}`}>{pct(position.pnlPct)}</div>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[11px] tabular text-white/50">
            <span>MC {mcap(position.currentMcap)}</span>
            <span>
              {sol(position.investedSol, 2)} → {sol(position.markSol, 3)}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[10px] text-white/35">
            {position.book} · {held(position.heldMs)} · SL {px(position.stopPriceUsd)} · TP {nextTp}
            {position.stale ? " · stale" : ""}
          </div>
        </div>
      </button>
      {expanded && (
        <div className="space-y-2 bg-white/[0.03] px-3 pb-3 pt-1 text-[11px] text-white/60">
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono tabular">
            <span>Entry {px(position.entryPriceUsd)}</span>
            <span>MC {mcap(position.entryMcap)}</span>
            <span>Now {px(position.lastPriceUsd)}</span>
            <span>PnL {signedSol(position.pnlSol)} SOL</span>
            <span>SL {px(position.stopPriceUsd)}</span>
            <span>TP {nextTp}</span>
            <span>Trail {position.trailStopUsd == null ? "—" : px(position.trailStopUsd)}</span>
            <span>Time {held(position.timeStopInMs)}</span>
            <span>Quote {position.quoteAgeMs == null ? "—" : `${Math.round(position.quoteAgeMs / 1000)}s`}</span>
            <span>{position.quoteSource || "—"}</span>
            <span>Book {position.book}</span>
            <span>Realized {signedSol(position.realizedSol)}</span>
          </div>
          <div className="flex gap-2">
            <Link href={`/token/${position.mint}`} className="min-h-10 flex-1 rounded-full bg-white/10 px-3 py-2 text-center text-xs font-semibold text-white">
              Token
            </Link>
            <a
              href={`https://dexscreener.com/solana/${position.mint}`}
              target="_blank"
              rel="noreferrer"
              className="min-h-10 flex-1 rounded-full bg-white/10 px-3 py-2 text-center text-xs font-semibold text-white"
            >
              DexScreener
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function HistoryRow({ row }: { row: PaperClosedView }) {
  return (
    <Link href={`/token/${row.mint}`} className="flex min-h-[60px] items-center gap-2.5 border-b border-white/10 px-3 py-2">
      <TokenLogo mint={row.mint} symbol={row.symbol || "?"} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <div className="truncate text-[14px] font-semibold">{row.symbol || "UNKNOWN"}</div>
          <div className={`font-mono text-[16px] font-semibold tabular ${tone(row.pnlPct)}`}>{pct(row.pnlPct)}</div>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-white/45">
          <span className="truncate">
            {row.book} · {px(row.entryPriceUsd)} → {px(row.exitPriceUsd)}
          </span>
          <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white/70">{exitTag(row.exitReason)}</span>
        </div>
      </div>
    </Link>
  );
}

function BookStats({ strategy }: { strategy: PaperStrategyView }) {
  const rejects = Object.entries(strategy.rejections ?? {}).sort((a, b) => b[1] - a[1]);
  const exits = Object.entries(strategy.exits ?? {}).sort((a, b) => b[1] - a[1]);
  const skipped = Object.entries(strategy.unavailable ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm font-semibold">{strategy.label}</div>
        <div className={`font-mono text-xs tabular ${tone(strategy.returnPct)}`}>
          {sol(strategy.equitySol, 2)} · {pct(strategy.returnPct)}
        </div>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] tabular text-white/60">
        <span>Win {strategy.winRate == null ? "—" : `${Math.round(strategy.winRate * 100)}%`}</span>
        <span className={strategy.profitFactor != null && strategy.profitFactor < 1 ? "text-rose" : undefined}>
          PF {strategy.profitFactor == null ? "—" : strategy.profitFactor.toFixed(2)}
        </span>
        <span className={strategy.maxDrawdown ? "text-rose" : undefined}>
          DD {strategy.maxDrawdown == null ? "—" : `${(strategy.maxDrawdown * 100).toFixed(1)}%`}
        </span>
        <span className={tone(strategy.edgeVsBaselinePct)}>
          vs Base {strategy.id === "baseline" ? "control" : strategy.edgeVsBaselinePct == null ? "—" : `${strategy.edgeVsBaselinePct.toFixed(1)} pt`}
        </span>
      </div>
      {strategy.whyNoTrades && <p className="mt-1 text-[11px] text-amber-200/80">{strategy.whyNoTrades}</p>}
      <p className="mt-1 text-[10px] leading-4 text-white/40">
        Before antirug {strategy.statsBefore?.closed ?? 0} closed · {signedSol(strategy.statsBefore?.realizedPnlSol)} SOL
        {" · "}
        After {strategy.statsAfter?.closed ?? 0} closed · {signedSol(strategy.statsAfter?.realizedPnlSol)} SOL
      </p>
      {rejects.length > 0 && (
        <p className="mt-1 text-[10px] leading-4 text-white/40">
          {rejects.map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`).join(" · ")}
        </p>
      )}
      {exits.length > 0 && (
        <p className="mt-1 text-[10px] leading-4 text-white/40">
          exits {exits.map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`).join(" · ")}
        </p>
      )}
      {skipped.length > 0 && (
        <p className="mt-1 text-[10px] leading-4 text-white/30">
          unavailable_field_ignored {skipped.map(([field, count]) => `${field} ${count}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
