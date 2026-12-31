"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TokenLogo } from "@/components/TokenLogo";
import { formatViennaDateTime, usd } from "@/lib/format";
import type { TrackRecordPayload } from "@/lib/history";

export default function TrackPage() {
  const [data, setData] = useState<TrackRecordPayload | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const res = await fetch("/api/track-record", { cache: "no-store" });
      const json = (await res.json()) as TrackRecordPayload;
      if (alive) setData(json);
    };
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 20_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);

  return (
    <main className="safe-bottom safe-top px-4 pt-4">
      <h1 className="text-3xl font-bold">Track record</h1>
      <p className="mt-1 text-sm text-white/50">Coins caught by the radar, from first detection to peak.</p>
      {data && (
        <section className="mt-4 grid grid-cols-2 gap-2">
          <Stat label="Coins" value={String(data.summary.coins)} />
          <Stat label="Median peak" value={data.summary.medianPeakMultiple != null ? `${data.summary.medianPeakMultiple.toFixed(2)}x` : "—"} />
          <Stat label="Hit 2x" value={pct(data.summary.hitRate2x)} />
          <Stat label="Hit 5x" value={pct(data.summary.hitRate5x)} />
          <Stat label="Hit 10x" value={pct(data.summary.hitRate10x)} />
        </section>
      )}
      <div className="mt-4 space-y-3">
        {(data?.coins ?? []).map((coin) => (
          <Link key={coin.mint} href={`/token/${coin.mint}`} className="glass flex items-center gap-3 rounded-3xl p-3">
            <TokenLogo mint={coin.mint} symbol={coin.symbol} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{coin.symbol}</div>
              <div className="text-xs text-white/45">{formatViennaDateTime(coin.detectedAt)}</div>
              <div className="mt-1 text-xs text-white/60">
                In {usd(coin.mcapAtDetection)} · peak {usd(coin.peakMcap)} · now {usd(coin.currentMcap)}
                {coin.rugRiskAtDetection ? ` · rug ${coin.rugRiskAtDetection}` : ""}
              </div>
            </div>
            <div className="text-sm font-bold text-mint">
              {coin.peakMultiple != null ? `${coin.peakMultiple.toFixed(2)}x` : "—"}
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass rounded-2xl px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-white/35">{label}</div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  );
}
