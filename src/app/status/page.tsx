"use client";

import { useEffect, useState } from "react";
import { clsx } from "@/lib/format";
import type { HealthPayload, ModuleHealth } from "@/lib/types";

const ORDER = [
  "feed",
  "scoring",
  "dexscreener",
  "geckoterminal",
  "jupiter",
  "rugcheck",
  "pumpfun",
  "carbium",
  "logos",
  "helius",
  "api.feed",
  "api.token",
  "api.logo",
  "api.health",
  "api.metrics",
  "db",
  "history",
  "telegram",
  "telegram.poll",
  "api.scan",
  "paper",
  "api.paper",
  "manipulation",
  "smartmoney",
  "solana",
  "push",
  "api.track",
  "api.push",
];

export default function StatusPage() {
  const [health, setHealth] = useState<HealthPayload | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const res = await fetch("/api/status", { cache: "no-store" });
      const data = (await res.json()) as HealthPayload;
      if (alive) setHealth(data);
    };
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 8_000);
    const onVis = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <main className="safe-bottom safe-top px-4 pt-4">
      <h1 className="text-3xl font-bold">Status</h1>
      <p className="mt-1 text-sm text-white/50">Per-module health for Northflank logs and this screen.</p>

      {health && (
        <section className="glass mt-4 rounded-3xl p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs uppercase tracking-wide text-white/40">Overall</div>
              <div className="text-xl font-semibold capitalize">{health.status}</div>
            </div>
            <Dot status={health.status === "ok" ? "ok" : health.status === "degraded" ? "degraded" : "down"} />
          </div>
          <p className="mt-2 text-xs text-white/45">
            Uptime {Math.round(health.uptimeSec / 60)}m · {health.tokenCount} tokens · feed{" "}
            {health.feedUpdatedAt ? new Date(health.feedUpdatedAt).toLocaleTimeString() : "pending"}
          </p>
          {health.paper && (
            <p className="mt-2 text-xs text-white/45">
              Paper {health.paper.enabled ? "on" : "off"} · {health.paper.openPositions} open · {health.paper.trades} trades
              {health.paper.lastTickAt ? ` · tick ${new Date(health.paper.lastTickAt).toLocaleTimeString()}` : ""}
              {health.paper.lastError ? ` · ${health.paper.lastError}` : ""}
            </p>
          )}
          {health.paper?.control && (
            <p className="mt-1 text-xs text-white/55">
              Paper control {health.paper.control.mode === "active" ? "Running" : "Stopped"}
              {health.paper.control.envDisabled ? " · env kill switch" : ""}
              {health.paper.control.by ? ` · ${health.paper.control.by}` : ""}
              {health.paper.control.at ? ` · ${new Date(health.paper.control.at).toLocaleString()}` : ""}
            </p>
          )}
          {health.paper?.telemetry ? <PaperTelemetry data={health.paper.telemetry} /> : null}
        </section>
      )}

      {health?.quality && (
        <section className="glass mt-3 rounded-3xl p-4">
          <h2 className="text-sm font-semibold text-white/70">Quality gate</h2>
          <p className="mt-1 text-xs text-white/45">
            Considered {health.quality.considered} · kept {health.quality.kept} · dropped {health.quality.dropped}
            {health.quality.heldByHysteresis ? ` · held ${health.quality.heldByHysteresis}` : ""}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-white/60">
            {Object.entries(health.quality.byReason).map(([reason, count]) => (
              <span key={reason}>
                {reason.replaceAll("_", " ")} {count}
              </span>
            ))}
          </div>
        </section>
      )}

      {health?.env && (
        <section className="glass mt-3 rounded-3xl p-4">
          <h2 className="text-sm font-semibold text-white/70">Configuration</h2>
          <p className="mt-1 text-xs text-white/45">Database: {health.db ?? "starting"}</p>
          <div className="mt-3 space-y-2">
            {health.env.map((item) => (
              <div key={item.name} className="flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold">{item.name}</div>
                  <div className="text-white/40">{item.feature}</div>
                </div>
                <span className={item.configured ? "text-mint" : "text-white/35"}>
                  {item.configured ? "configured" : "not configured"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mt-3 space-y-2">
        {ORDER.map((id) => {
          const mod = health?.modules[id];
          if (!mod) return null;
          return <ModuleCard key={id} mod={mod} />;
        })}
      </div>
    </main>
  );
}

function PaperTelemetry({ data }: { data: unknown }) {
  const telemetry = data as {
    labels: { sinceBoot: string; allTime: string; lastTick: string };
    lastTickAt: string | null;
    lastTickMs: number | null;
    stalePositions: number;
    absurdRejected: { sinceBoot: number; allTime: number };
    staleRejected: { sinceBoot: number; allTime: number };
    staleWriteOffs?: { sinceBoot: number; allTime: number };
    confirmedRugs?: { sinceBoot: number; allTime: number };
    dbWriteErrors: { sinceBoot: number; allTime: number };
    telegramOk: { sinceBoot: number; allTime: number };
    telegramFail: { sinceBoot: number; allTime: number };
    lastError: string | null;
    degradedReasons: string[];
    status: string;
    positions: { strategy: string; symbol: string | null; mint: string; quoteAgeMs: number | null; source: string; stale: boolean }[];
    books: Record<string, { lastTick: { candidates: number; entries: number; rejections: Record<string, number>; exits: Record<string, number>; unavailable?: Record<string, number>; insiderGraph?: { samples: number; max: number; last: number | null } }; sinceBoot: { entries: number; exits: Record<string, number>; rejections: Record<string, number> }; allTime?: { rejections: Record<string, number>; exits: Record<string, number>; insiderGraph?: { samples: number; max: number; last: number | null } }; whyNoTrades: string | null }>;
    strategyVersion?: string | null;
    reprice?: { targetMs: number; actualMs: number; latencyMs: number | null; rateLimited: number; dexCallsLastMinute: number };
  };
  return (
    <div className="mt-3 space-y-2 text-xs text-white/60">
      <p>
        {telemetry.strategyVersion ? `Strategy ${telemetry.strategyVersion}. ` : ""}
        Paper module {telemetry.status}. Last tick {telemetry.lastTickAt ? new Date(telemetry.lastTickAt).toLocaleTimeString() : "none"}
        {telemetry.lastTickMs != null ? ` · ${Math.round(telemetry.lastTickMs)} ms` : ""}. Stale positions {telemetry.stalePositions}.
        {telemetry.reprice
          ? ` Reprice ${telemetry.reprice.actualMs}ms / target ${telemetry.reprice.targetMs}ms · quote ${telemetry.reprice.latencyMs ?? "—"}ms · 429s ${telemetry.reprice.rateLimited} · dex ${telemetry.reprice.dexCallsLastMinute}/min.`
          : ""}
      </p>
      <p className="text-white/40">
        Counters: last tick, since boot ({telemetry.labels.sinceBoot}), and all time ({telemetry.labels.allTime}).
      </p>
      {telemetry.degradedReasons.length > 0 && <p className="text-amber-200">{telemetry.degradedReasons.join(" · ")}</p>}
      {telemetry.lastError && <p className="text-rose">{telemetry.lastError}</p>}
      <p>
        Absurd quotes rejected {telemetry.absurdRejected.sinceBoot} boot / {telemetry.absurdRejected.allTime} all-time. Missing quotes{" "}
        {telemetry.staleRejected.sinceBoot} / {telemetry.staleRejected.allTime}. Stale haircut exits {telemetry.staleWriteOffs?.sinceBoot ?? 0} / {telemetry.staleWriteOffs?.allTime ?? 0}. Confirmed rugs {telemetry.confirmedRugs?.sinceBoot ?? 0} / {telemetry.confirmedRugs?.allTime ?? 0}. DB write errors {telemetry.dbWriteErrors.sinceBoot} /{" "}
        {telemetry.dbWriteErrors.allTime}. Telegram ok {telemetry.telegramOk.sinceBoot} fail {telemetry.telegramFail.sinceBoot} since boot.
      </p>
      {Object.entries(telemetry.books).map(([book, stats]) => (
        <div key={book} className="rounded-2xl bg-white/5 p-2">
          <div className="font-semibold text-white/80">
            {book}: {stats.lastTick.candidates} candidates, {stats.lastTick.entries} entries last tick, {stats.sinceBoot.entries} entries since boot
          </div>
          <div className="mt-1 text-white/45">
            unavailable_field_ignored:{" "}
            {Object.entries(stats.lastTick.unavailable ?? {})
              .map(([field, count]) => `${field} ${count}`)
              .join(" · ") || "none"}
          </div>
          <div className="mt-1 text-white/45">
            Insider graph:{" "}
            {stats.lastTick.insiderGraph?.samples
              ? `${stats.lastTick.insiderGraph.samples} samples · max ${stats.lastTick.insiderGraph.max} · last ${stats.lastTick.insiderGraph.last ?? "—"}`
              : "none"}
          </div>
          <div className="mt-1 text-white/45">
            Rejected:{" "}
            {Object.entries(stats.lastTick.rejections)
              .map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`)
              .join(" · ") || "none"}
          </div>
          <div className="text-white/45">
            Exits since boot:{" "}
            {Object.entries(stats.sinceBoot.exits)
              .map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`)
              .join(" · ") || "none"}
          </div>
          <div className="text-white/45">
            Rejected all time:{" "}
            {Object.entries(stats.allTime?.rejections ?? {})
              .map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`)
              .join(" · ") || "none"}
          </div>
          <div className="text-white/45">
            Exits all time:{" "}
            {Object.entries(stats.allTime?.exits ?? {})
              .map(([reason, count]) => `${reason.replaceAll("_", " ")} ${count}`)
              .join(" · ") || "none"}
          </div>
          {stats.whyNoTrades && <div className="mt-1 text-amber-200/80">{stats.whyNoTrades}</div>}
        </div>
      ))}
      {telemetry.positions.map((position) => (
        <div key={`${position.strategy}-${position.mint}`} className={position.stale ? "text-rose" : "text-white/45"}>
          {position.strategy} {position.symbol || position.mint.slice(0, 4)} · quote {position.quoteAgeMs == null ? "unknown" : `${Math.round(position.quoteAgeMs / 1000)}s`} ·{" "}
          {position.source}
          {position.stale ? " · stale" : ""}
        </div>
      ))}
    </div>
  );
}

function ModuleCard({ mod }: { mod: ModuleHealth }) {
  return (
    <article className="glass rounded-3xl p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{mod.id}</h2>
          <p className="text-xs capitalize text-white/45">{mod.status}</p>
        </div>
        <Dot status={mod.status} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-white/55">
        <span>Latency {mod.lastLatencyMs != null ? `${Math.round(mod.lastLatencyMs)}ms` : "—"}</span>
        <span>Errors {mod.errorCount}</span>
        <span>429s {mod.rateLimitHits}</span>
        <span>Cache {mod.cacheHitRate != null ? `${Math.round(mod.cacheHitRate * 100)}%` : "—"}</span>
        <span>Items {mod.itemsProcessed}</span>
        <span>OK {mod.successCount}</span>
      </div>
      {mod.lastError && <p className="mt-2 truncate text-[11px] text-rose">{mod.lastError}</p>}
    </article>
  );
}

function Dot({ status }: { status: string }) {
  const color =
    status === "ok" ? "bg-mint" : status === "degraded" || status === "idle" ? "bg-amber" : status === "disabled" ? "bg-white/30" : "bg-rose";
  return <span className={clsx("h-3 w-3 rounded-full", color)} />;
}
