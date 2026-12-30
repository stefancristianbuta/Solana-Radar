"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { FeedHeader } from "@/components/FeedHeader";
import { ScanBar } from "@/components/ScanBar";
import { RugBadge } from "@/components/RugBadge";
import { ScoreBadge } from "@/components/ScoreBadge";
import { TokenLogo } from "@/components/TokenLogo";
import { ageLabel, clsx, compact, pct, usd } from "@/lib/format";
import type { FeedPayload, RadarToken } from "@/lib/types";

type Filters = {
  minMc: string;
  maxMc: string;
  maxAgeH: string;
  minAgeM: string;
  minLiq: string;
  minScore: string;
  hideUnsafe: boolean;
  hideHighRug: boolean;
};

const DEFAULTS: Filters = { minMc: "", maxMc: "", maxAgeH: "", minAgeM: "", minLiq: "", minScore: "", hideUnsafe: false, hideHighRug: false };
const FILTER_KEY = "radar.filters.v1";

export default function FeedPage() {
  const [feed, setFeed] = useState<FeedPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  const [openFilters, setOpenFilters] = useState(false);
  const [stars, setStars] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(FILTER_KEY);
      if (saved) setFilters({ ...DEFAULTS, ...JSON.parse(saved) });
      setStars(JSON.parse(localStorage.getItem("radar.watch.v1") || "[]"));
    } catch {
      // device storage optional
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
  }, [filters, ready]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/feed", { cache: "no-store" });
        if (!res.ok) throw new Error(`Feed HTTP ${res.status}`);
        const data = (await res.json()) as FeedPayload;
        if (!alive) return;
        setFeed((prev) => {
          if (!prev) return data;
          if (!data.tokens.length && prev.tokens.length) return { ...data, tokens: prev.tokens, counts: prev.counts };
          return data;
        });
        setError(null);
      } catch (err) {
        if (alive) setError((prev) => prev ?? (err instanceof Error ? err.message : "Feed unavailable"));
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        await load();
        if (alive) schedule();
      }, 15_000);
    };

    const onVis = () => {
      if (!document.hidden) void load();
    };

    void load();
    schedule();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const tokens = useMemo(() => {
    const rows = feed?.tokens ?? [];
    return rows.filter((t) => {
      const mc = t.marketCap ?? t.fdv ?? 0;
      if (filters.minMc && mc < Number(filters.minMc)) return false;
      if (filters.maxMc && mc > Number(filters.maxMc)) return false;
      if (filters.minLiq && (t.liquidityUsd ?? 0) < Number(filters.minLiq)) return false;
      if (filters.maxAgeH && (t.ageMs ?? 0) > Number(filters.maxAgeH) * 3_600_000) return false;
      if (filters.minAgeM && (t.ageMs ?? 0) < Number(filters.minAgeM) * 60_000) return false;
      if (filters.minScore && t.score < Number(filters.minScore)) return false;
      if (filters.hideUnsafe && t.safety.unsafe) return false;
      if (filters.hideHighRug && t.rugRisk === "high") return false;
      return true;
    });
  }, [feed, filters]);

  return (
    <main className="safe-bottom">
      <FeedHeader
        updatedAt={feed?.updatedAt ?? null}
        tokenCount={feed?.tokens.length ?? 0}
        filtersOpen={openFilters}
        onToggleFilters={() => setOpenFilters((v) => !v)}
      />

      <ScanBar />

      <div className="px-4 pt-3">
      <p className="mb-3 text-xs text-white/40">Early runners across pump.fun, PumpSwap, Raydium, Meteora</p>

      {feed?.degraded && (
        <div className="mb-3 rounded-2xl border border-amber/30 bg-amber/10 px-3 py-2 text-xs text-amber">
          Some sources are degraded: {feed.degradedSources.join(", ")}. Scores may lag.
        </div>
      )}

      {openFilters && (
        <section className="glass rise mb-4 grid grid-cols-2 gap-3 rounded-3xl p-4">
          <Field label="Min MC $" value={filters.minMc} onChange={(v) => setFilters({ ...filters, minMc: v })} />
          <Field label="Max MC $" value={filters.maxMc} onChange={(v) => setFilters({ ...filters, maxMc: v })} />
          <Field label="Max age (h)" value={filters.maxAgeH} onChange={(v) => setFilters({ ...filters, maxAgeH: v })} />
          <Field label="Min liq $" value={filters.minLiq} onChange={(v) => setFilters({ ...filters, minLiq: v })} />
          <Field label="Min age (m)" value={filters.minAgeM} onChange={(v) => setFilters({ ...filters, minAgeM: v })} />
          <Field label="Min score" value={filters.minScore} onChange={(v) => setFilters({ ...filters, minScore: v })} />
          <label className="col-span-2 flex items-center justify-between rounded-2xl bg-white/5 px-3 py-3 text-sm">
            Hide unsafe
            <input
              type="checkbox"
              checked={filters.hideUnsafe}
              onChange={(e) => setFilters({ ...filters, hideUnsafe: e.target.checked })}
            />
          </label>
          <label className="col-span-2 flex items-center justify-between rounded-2xl bg-white/5 px-3 py-3 text-sm">
            Hide high rug risk
            <input
              type="checkbox"
              checked={filters.hideHighRug}
              onChange={(e) => setFilters({ ...filters, hideHighRug: e.target.checked })}
            />
          </label>
        </section>
      )}

      <div className="mb-3 flex items-center justify-between text-xs text-white/45">
        <span>
          {tokens.length} shown
          {feed ? ` · ${feed.counts.scored} scored` : ""}
        </span>
        <span>{feed?.updatedAt ? "Live snapshot" : "Warming up…"}</span>
      </div>

      {error && <p className="mb-3 text-sm text-rose">{error}</p>}
      {!feed && !error && <SkeletonList />}
      {error && feed && <p className="mb-3 text-xs text-white/40">Showing last good snapshot.</p>}

      <div className="space-y-3">
        {tokens.map((token, i) => (
          <TokenCard
            key={token.address}
            token={token}
            delay={i}
            starred={stars.includes(token.address)}
            onStar={() => {
              const next = stars.includes(token.address) ? stars.filter((m) => m !== token.address) : [...stars, token.address];
              setStars(next);
              localStorage.setItem("radar.watch.v1", JSON.stringify(next));
            }}
          />
        ))}
      </div>
      </div>
    </main>
  );
}

function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="text-xs text-white/50">
      {label}
      <input
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
      />
    </label>
  );
}

function TokenCard({
  token,
  delay,
  starred,
  onStar,
}: {
  token: RadarToken;
  delay: number;
  starred: boolean;
  onStar: () => void;
}) {
  const change = token.windows.h1.priceChangePct;
  return (
    <Link
      href={`/token/${token.address}`}
      className="glass token-card rise block rounded-3xl p-3.5 transition active:scale-[0.99]"
      style={{ animationDelay: `${Math.min(delay, 12) * 30}ms` }}
    >
      <div className="flex items-center gap-3">
        <TokenLogo mint={token.address} symbol={token.symbol} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-semibold">{token.symbol}</h2>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/55">
              {token.dexLabel}
            </span>
            <RugBadge level={token.rugRisk} />
          </div>
          <p className="truncate text-xs text-white/45">{token.name}</p>
        </div>
        <ScoreBadge score={token.score} />
      </div>
      <div className="mt-2 flex items-center justify-between">
        <button
          onClick={(e) => {
            e.preventDefault();
            onStar();
          }}
          className="text-xs text-amber"
        >
          {starred ? "★ Watching" : "☆ Watch"}
        </button>
        {token.xMentions != null && <span className="text-[11px] text-white/45">X {token.xMentions}</span>}
      </div>
      {(token.badges?.length ?? 0) > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {token.badges.slice(0, 3).map((badge) => (
            <span key={badge.id} className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/70">
              {badge.label}
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        <Stat label="MC" value={usd(token.marketCap ?? token.fdv)} />
        <Stat label="Liq" value={usd(token.liquidityUsd)} />
        <Stat label="Age" value={ageLabel(token.ageMs)} />
        <Stat label="1h" value={pct(change)} tone={change == null ? undefined : change >= 0 ? "good" : "bad"} />
      </div>

      <div className="mt-3 flex items-center justify-between text-[11px] text-white/50">
        <span>Vol 5m {usd(token.windows.m5.volumeUsd)}</span>
        <span>Vol 1h {usd(token.windows.h1.volumeUsd)}</span>
        <span>
          B/S {token.windows.h1.buys}/{token.windows.h1.sells}
        </span>
        <span>Tx {compact(token.txCountH1)}</span>
      </div>

      {token.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {token.tags.slice(0, 4).map((tag) => (
            <span
              key={tag.id}
              className={clsx(
                "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                tag.tone === "good" && "bg-mint/15 text-mint",
                tag.tone === "warn" && "bg-amber/15 text-amber",
                tag.tone === "bad" && "bg-rose/15 text-rose",
                tag.tone === "info" && "bg-cyan/15 text-cyan",
              )}
            >
              {tag.label}
            </span>
          ))}
        </div>
      )}
    </Link>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "good" | "bad";
}) {
  return (
    <div className="rounded-2xl bg-black/25 px-1 py-2">
      <div className="text-[10px] uppercase tracking-wide text-white/35">{label}</div>
      <div className={clsx("mt-0.5 text-xs font-semibold tabular", tone === "good" && "text-mint", tone === "bad" && "text-rose")}>
        {value}
      </div>
    </div>
  );
}

function SkeletonList() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="glass h-36 animate-pulse rounded-3xl" />
      ))}
    </div>
  );
}
