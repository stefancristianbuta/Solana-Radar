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
  "metaplex",
  "logos",
  "helius",
  "birdeye",
  "api.feed",
  "api.token",
  "api.logo",
  "api.health",
  "api.metrics",
  "db",
  "history",
  "telegram",
  "manipulation",
  "smartmoney",
  "helius.stream",
  "solana",
  "push",
  "x",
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
