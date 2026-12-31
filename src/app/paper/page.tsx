"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { TokenLogo } from "@/components/TokenLogo";
import type { PaperPayload, PaperPositionView } from "@/lib/paper/report";

function sol(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(3)} SOL`;
}

function tone(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n === 0) return "text-white";
  return n < 0 ? "text-rose" : "text-mint";
}

function held(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

function px(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1) return `$${n.toFixed(4)}`;
  return `$${n.toExponential(2)}`;
}

export default function PaperPage() {
  const [data, setData] = useState<PaperPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [book, setBook] = useState("all");
  const [notice, setNotice] = useState<string | null>(null);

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
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const positions = useMemo(() => {
    const rows = (data?.strategies ?? []).flatMap((strategy) => strategy.open);
    return book === "all" ? rows : rows.filter((row) => row.strategy === book);
  }, [data, book]);

  const requestControl = async (action: "pause" | "stop" | "resume") => {
    setNotice(null);
    const res = await fetch("/api/paper/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = (await res.json()) as { error?: string };
    setNotice(res.ok ? "Confirmation sent to the owner Telegram chat. Nothing changes until it is confirmed." : json.error || "Request failed");
  };

  const control = data?.control;
  const modeLabel = control?.mode === "paused" ? "Paused" : control?.mode === "stopped" ? "Stopped" : "Active";

  return (
    <main className="safe-bottom safe-top px-4 pt-4">
      <h1 className="text-3xl font-bold">Paper</h1>
      <p className="mt-1 text-sm text-white/50">Virtual SOL only. No wallet, no swaps.</p>
      <p className="mt-2 text-xs text-rose/90">
        Public memecoin studies find most strategies lose after costs. A red number is a loss. Compare every book with Baseline before treating a green result as an edge.
      </p>

      {data?.summary && (
        <section className="mt-3 grid grid-cols-2 gap-2">
          <Stat label="Equity" value={`${data.summary.equitySol.toFixed(2)} SOL`} />
          <Stat label="Open" value={String(data.summary.openPositions)} />
          <Stat label="Unrealized" value={sol(data.summary.unrealizedSol)} toneClass={tone(data.summary.unrealizedSol)} />
          <Stat label="Realized today" value={sol(data.summary.realizedTodaySol)} toneClass={tone(data.summary.realizedTodaySol)} />
          <Stat label="Realized all-time" value={sol(data.summary.realizedAllTimeSol)} toneClass={tone(data.summary.realizedAllTimeSol)} />
          <Stat label="Win rate" value={data.summary.winRate == null ? "—" : `${Math.round(data.summary.winRate * 100)}%`} />
        </section>
      )}

      <section className="glass mt-3 rounded-3xl p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-white/40">Control</div>
            <div className="text-lg font-semibold">{modeLabel}</div>
          </div>
          <div className="text-right text-[11px] text-white/45">
            {control?.envDisabled ? "Env kill switch" : control?.by ? `${control.by}` : "default"}
            {control?.at ? ` · ${new Date(control.at).toLocaleString()}` : ""}
          </div>
        </div>
        <p className="mt-2 text-xs text-white/45">Buttons only ask Telegram. The owner chat must confirm within 2 minutes.</p>
        <div className="mt-3 flex gap-2">
          <button className="rounded-full bg-white/10 px-3 py-2 text-xs font-semibold" onClick={() => void requestControl("pause")}>Pauză</button>
          <button className="rounded-full bg-rose/20 px-3 py-2 text-xs font-semibold text-rose" onClick={() => void requestControl("stop")}>Stop total</button>
          <button className="rounded-full bg-mint/15 px-3 py-2 text-xs font-semibold text-mint" onClick={() => void requestControl("resume")}>Resume</button>
        </div>
        {control?.pending && <p className="mt-2 text-xs text-amber-200">Waiting for Telegram confirmation of {control.pending.action}.</p>}
        {notice && <p className="mt-2 text-xs text-white/60">{notice}</p>}
      </section>

      {error && <p className="mt-2 text-xs text-rose">{error}</p>}

      <section className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Active positions</h2>
          <select value={book} onChange={(e) => setBook(e.target.value)} className="rounded-full bg-white/10 px-3 py-1 text-xs text-white">
            <option value="all">All books</option>
            {(data?.strategies ?? []).map((strategy) => (
              <option key={strategy.id} value={strategy.id}>{strategy.label}</option>
            ))}
          </select>
        </div>
        <div className="mt-2 space-y-2">
          {positions.map((position) => <PositionCard key={position.id} position={position} />)}
          {data && positions.length === 0 && <p className="text-xs text-white/40">No open paper positions.</p>}
        </div>
      </section>

      <div className="mt-4 space-y-3">
        {(data?.strategies ?? []).map((strategy) => (
          <section key={strategy.id} className="glass rounded-3xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{strategy.label}</h2>
                <p className="mt-1 text-xs text-white/45">{strategy.summary}</p>
                {strategy.whyNoTrades && <p className="mt-1 text-xs text-amber-200/80">{strategy.whyNoTrades}</p>}
              </div>
              <div className="text-right">
                <div className={`text-sm font-semibold ${tone(strategy.equitySol - strategy.startingSol)}`}>{strategy.equitySol.toFixed(2)} SOL</div>
                <div className={`text-[11px] ${tone(strategy.returnPct)}`}>{strategy.returnPct.toFixed(1)}%</div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <Stat label="Vs baseline" value={strategy.id === "baseline" ? "control" : strategy.edgeVsBaselinePct == null ? "—" : `${strategy.edgeVsBaselinePct.toFixed(1)} pt`} toneClass={tone(strategy.edgeVsBaselinePct)} />
              <Stat label="Win rate" value={strategy.winRate == null ? "—" : `${Math.round(strategy.winRate * 100)}%`} />
              <Stat label="Profit factor" value={strategy.profitFactor == null ? "—" : strategy.profitFactor.toFixed(2)} toneClass={strategy.profitFactor != null && strategy.profitFactor < 1 ? "text-rose" : undefined} />
              <Stat label="Max drawdown" value={strategy.maxDrawdown == null ? "—" : `${(strategy.maxDrawdown * 100).toFixed(1)}%`} toneClass={strategy.maxDrawdown ? "text-rose" : undefined} />
              <Stat label="Avg trade" value={sol(strategy.avgTradeSol)} toneClass={tone(strategy.avgTradeSol)} />
              <Stat label="Median trade" value={sol(strategy.medianTradeSol)} toneClass={tone(strategy.medianTradeSol)} />
              <Stat label="Realized" value={sol(strategy.realizedPnlSol)} toneClass={tone(strategy.realizedPnlSol)} />
              <Stat label="Unrealized" value={sol(strategy.unrealizedPnlSol)} toneClass={tone(strategy.unrealizedPnlSol)} />
            </div>
          </section>
        ))}
      </div>

      <section className="mt-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white/70">Trade history</h2>
          <a href="/api/paper?format=csv" className="text-xs text-mint">CSV</a>
        </div>
        <div className="mt-2 space-y-2">
          {(data?.trades ?? []).map((trade) => (
            <Link key={trade.id} href={`/token/${trade.mint}`} className="glass flex items-center gap-3 rounded-3xl p-3">
              <TokenLogo mint={trade.mint} symbol={trade.symbol || "?"} size={36} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{trade.symbol} · {trade.side}</div>
                <div className="text-[11px] text-white/45">{trade.strategy} · {trade.reason} · {new Date(trade.createdAt).toLocaleString()}</div>
              </div>
              <div className={`text-xs font-semibold ${tone(trade.pnlSol)}`}>{trade.pnlSol == null ? `${trade.solAmount.toFixed(2)} SOL` : sol(trade.pnlSol)}</div>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}

function PositionCard({ position }: { position: PaperPositionView }) {
  return (
    <Link href={`/token/${position.mint}`} className="glass block rounded-3xl p-3">
      <div className="flex items-center gap-3">
        <TokenLogo mint={position.mint} symbol={position.symbol || "?"} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{position.symbol} · {position.book}</div>
          <div className="text-[11px] text-white/45">{new Date(position.openedAt).toLocaleString()} · held {held(position.heldMs)}</div>
        </div>
        <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${position.stale ? "bg-rose/20 text-rose" : "bg-mint/15 text-mint"}`}>
          {position.stale ? "stale" : `${Math.round((position.quoteAgeMs ?? 0) / 1000)}s`}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-white/60">
        <span>Entry {px(position.entryPriceUsd)} · {position.entryMcap == null ? "—" : `$${Math.round(position.entryMcap).toLocaleString()}`}</span>
        <span>Now {px(position.lastPriceUsd)} · {position.currentMcap == null ? "—" : `$${Math.round(position.currentMcap).toLocaleString()}`}</span>
        <span>Size {position.sizeSol.toFixed(3)} SOL</span>
        <span className={tone(position.unrealizedSol)}>{sol(position.unrealizedSol)} · {position.unrealizedPct == null ? "—" : `${position.unrealizedPct.toFixed(1)}%`}</span>
        <span>Realized {sol(position.realizedSol)}</span>
        <span>SL {px(position.stopPriceUsd)}</span>
        <span>Next {position.nextTargetUsd == null ? "trail" : px(position.nextTargetUsd)}</span>
        <span>Trail {position.trailStopUsd == null ? "—" : px(position.trailStopUsd)}</span>
        <span>Time stop {held(position.timeStopInMs)}</span>
      </div>
    </Link>
  );
}

function Stat({ label, value, toneClass }: { label: string; value: string; toneClass?: string }) {
  return (
    <div className="rounded-2xl bg-white/5 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-white/35">{label}</div>
      <div className={`font-semibold ${toneClass ?? ""}`}>{value}</div>
    </div>
  );
}
