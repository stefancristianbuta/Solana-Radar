"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { RugBadge } from "@/components/RugBadge";
import { ScoreBadge } from "@/components/ScoreBadge";
import { TokenLogo } from "@/components/TokenLogo";
import { ageLabel, clsx, compact, pct, shortAddr, usd } from "@/lib/format";
import type { RadarToken, TokenDetailPayload } from "@/lib/types";

export default function TokenPage() {
  const params = useParams<{ address: string }>();
  const address = params.address;
  const [data, setData] = useState<TokenDetailPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    try {
      const stored = sessionStorage.getItem(`radar.scan.${address}`);
      if (stored) setData(JSON.parse(stored) as TokenDetailPayload);
    } catch {
      /* ignore bad scan cache */
    }
    const load = async (quick: boolean) => {
      try {
        const res = await fetch(`/api/token/${address}${quick ? "?quick=1" : ""}`, { cache: "no-store" });
        if (!res.ok) {
          if (quick) return;
          throw new Error(`Token HTTP ${res.status}`);
        }
        const json = (await res.json()) as TokenDetailPayload;
        if (alive) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (alive && !quick) setError(err instanceof Error ? err.message : "Failed to load token");
      }
    };
    void load(true).then(() => load(false));
    const pending = new URLSearchParams(window.location.search).get("pending");
    if (pending) {
      window.setTimeout(() => {
        void fetch(`/api/scan?ca=${encodeURIComponent(address)}`, { cache: "no-store" })
          .then((res) => res.json())
          .then((json: TokenDetailPayload) => {
            if (alive && json.token) setData(json);
          })
          .catch(() => undefined);
      }, 1500);
    }
    const id = setInterval(() => {
      if (!document.hidden) void load(false);
    }, 20_000);
    const onVis = () => {
      if (!document.hidden) void load(false);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [address]);

  const token = data?.token;

  const copy = async () => {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <main className="safe-bottom safe-top px-4 pt-4">
      <Link href="/" className="text-sm text-white/50">
        ← Radar
      </Link>

      {error && <p className="mt-4 text-sm text-rose">{error}</p>}
      {!token && !error && <div className="glass mt-4 h-64 animate-pulse rounded-3xl" />}

      {token && (
        <>
          <section className="glass mt-3 rounded-3xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-white/40">Verdict</p>
                <p className="mt-1 text-lg font-semibold">
                  Score {token.score} · Rug {token.rugRisk}
                </p>
              </div>
              <span className={data?.wouldAlert ? "rounded-full bg-mint/15 px-2 py-1 text-[11px] font-semibold text-mint" : "rounded-full bg-white/10 px-2 py-1 text-[11px] text-white/60"}>
                {data?.wouldAlert ? "Would alert" : "No alert"}
              </span>
            </div>
            {data?.pending?.length ? (
              <p className="mt-2 text-xs text-amber-200/80">Still loading {data.pending.join(", ")}. Scores may update.</p>
            ) : null}
            <p className="mt-2 text-xs text-white/55">
              {data?.early ? "Early" : "Late"}
              {data?.filterReasons?.length ? ` · feed would filter: ${data.filterReasons.join(", ").replaceAll("_", " ")}` : " · would pass the feed gate"}
            </p>
            {(token.tags.length > 0 || token.rugReasons.length > 0) && (
              <p className="mt-2 text-xs text-white/70">
                {[...token.tags.filter((t) => t.tone === "good").map((t) => t.label), ...token.rugReasons].slice(0, 5).join(" · ")}
              </p>
            )}
            <button
              onClick={() => {
                const key = "radar.watch.v1";
                const stars: string[] = JSON.parse(localStorage.getItem(key) || "[]");
                const next = stars.includes(token.address) ? stars : [...stars, token.address];
                localStorage.setItem(key, JSON.stringify(next));
              }}
              className="mt-3 rounded-full bg-amber/15 px-3 py-1.5 text-xs font-semibold text-amber"
            >
              Add to watchlist
            </button>
          </section>

          <section className="glass mt-3 rounded-3xl p-4">
            <div className="flex items-center gap-3">
              <TokenLogo mint={token.address} symbol={token.symbol} size={56} />
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-2xl font-bold">{token.symbol}</h1>
                <p className="truncate text-sm text-white/50">{token.name}</p>
                <p className="mt-1 text-xs text-white/40">
                  {token.dexLabel}
                  {token.launchPlatform && token.launchPlatform !== token.dexLabel ? ` · ${token.launchPlatform}` : ""}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <ScoreBadge score={token.score} />
                <RugBadge level={token.rugRisk} />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Mini label="Price" value={usd(token.priceUsd, 2)} />
              <Mini label="Market cap" value={usd(token.marketCap ?? token.fdv)} />
              <Mini label="Liquidity" value={usd(token.liquidityUsd)} />
              <Mini label="Age" value={ageLabel(token.ageMs)} />
              <Mini label="ATH MC" value={usd(token.athMarketCap)} />
              <Mini label="Holders" value={compact(token.holdersCount)} />
              <Mini label="Boosts" value={String(token.boostsActive || 0)} />
              <Mini
                label="Curve"
                value={
                  token.graduated
                    ? "Graduated"
                    : token.bondingCurveProgress != null
                      ? `${token.bondingCurveProgress.toFixed(0)}%`
                      : "—"
                }
              />
            </div>
          </section>

          <section className="glass mt-3 overflow-hidden rounded-3xl">
            <iframe
              title="DexScreener chart"
              src={data.chartUrl}
              className="h-[380px] w-full border-0 bg-black"
            />
          </section>

          <section className="glass mt-3 rounded-3xl p-4">
            <h2 className="text-sm font-semibold text-white/70">Contract</h2>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 truncate rounded-2xl bg-black/30 px-3 py-2 font-mono text-xs">
                {token.address}
              </code>
              <button onClick={copy} className="rounded-2xl bg-mint/15 px-3 py-2 text-xs font-semibold text-mint">
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <BuyRow mint={token.address} />
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Quick href={token.dexscreenerUrl} label="DexScreener" />
              <Quick
                href={`https://fomo.family/coin?address=${token.address}&chainId=1399811149`}
                label="fomo"
              />
              <Quick href={`https://solscan.io/token/${token.address}`} label="Solscan" />
            </div>
          </section>

          <section className="glass mt-3 rounded-3xl p-4">
            <h2 className="text-sm font-semibold text-white/70">Windows</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-white/40">
                  <tr>
                    <th className="pb-2">Win</th>
                    <th>Vol</th>
                    <th>Buys</th>
                    <th>Sells</th>
                    <th>Δ</th>
                  </tr>
                </thead>
                <tbody className="tabular">
                  {(["m5", "h1", "h6", "h24"] as const).map((w) => (
                    <tr key={w} className="border-t border-white/5">
                      <td className="py-2 uppercase text-white/50">{w}</td>
                      <td>{usd(token.windows[w].volumeUsd)}</td>
                      <td className="text-mint">{token.windows[w].buys}</td>
                      <td className="text-rose">{token.windows[w].sells}</td>
                      <td>{pct(token.windows[w].priceChangePct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-white/45">
              Volume acceleration (5m vs 1h avg):{" "}
              {token.volumeAcceleration != null ? `${token.volumeAcceleration.toFixed(2)}x` : "—"}
            </p>
          </section>

          <ScoreBreakdown token={token} />
          <RugBlock token={token} />
          <SafetyBlock token={token} />
          <HeuristicBlock token={token} />

          {(token.description || token.websites.length > 0 || token.socials.length > 0) && (
            <section className="glass mt-3 rounded-3xl p-4">
              <h2 className="text-sm font-semibold text-white/70">About</h2>
              {token.description && <p className="mt-2 text-sm leading-6 text-white/70">{token.description}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {[...token.websites, ...token.socials].map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-white/10 px-3 py-1 text-xs text-cyan"
                  >
                    {link.label || link.type}
                  </a>
                ))}
              </div>
            </section>
          )}

          {token.topHolders.length > 0 && (
            <section className="glass mt-3 rounded-3xl p-4">
              <h2 className="text-sm font-semibold text-white/70">Top holders</h2>
              <div className="mt-2 space-y-2">
                {token.topHolders.map((h) => (
                  <div key={h.address} className="flex items-center justify-between text-xs">
                    <span className="font-mono text-white/60">{shortAddr(h.owner || h.address)}</span>
                    <span className="tabular">{h.pct.toFixed(2)}%</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {token.pools.length > 0 && (
            <section className="glass mt-3 rounded-3xl p-4">
              <h2 className="text-sm font-semibold text-white/70">Pools</h2>
              <div className="mt-2 space-y-2">
                {token.pools.slice(0, 8).map((p) => (
                  <a
                    key={p.pairAddress}
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-2xl bg-black/25 px-3 py-2 text-xs"
                  >
                    <span>
                      {p.dexLabel}
                      {p.quoteSymbol ? ` / ${p.quoteSymbol}` : ""}
                    </span>
                    <span className="text-white/50">{usd(p.liquidityUsd)}</span>
                  </a>
                ))}
              </div>
            </section>
          )}

          {token.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {token.tags.map((tag) => (
                <span
                  key={tag.id}
                  className={clsx(
                    "rounded-full px-2 py-1 text-[11px] font-semibold",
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
        </>
      )}
    </main>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-black/25 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-white/35">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular">{value}</div>
    </div>
  );
}

function BuyRow({ mint }: { mint: string }) {
  const [links, setLinks] = useState<{ label: string; href: string }[]>([]);
  useEffect(() => {
    fetch(`/api/links?mint=${mint}`)
      .then((r) => r.json())
      .then((d) => setLinks(d.links || []))
      .catch(() => undefined);
  }, [mint]);
  if (!links.length) return null;
  return (
    <div className="mt-3 grid grid-cols-4 gap-2">
      {links.map((link) => (
        <a key={link.label} href={link.href} target="_blank" rel="noreferrer" className="rounded-2xl bg-mint/15 py-2 text-center text-[11px] font-semibold text-mint">
          {link.label}
        </a>
      ))}
    </div>
  );
}

function Quick({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="rounded-2xl bg-white/10 py-2 text-center text-xs font-semibold text-cyan"
    >
      {label}
    </a>
  );
}

function ScoreBreakdown({ token }: { token: RadarToken }) {
  const parts = token.scoreBreakdown ?? [];
  if (!parts.length) return null;
  return (
    <section className="glass mt-3 rounded-3xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white/70">Organic Score</h2>
        <span className="text-sm font-bold tabular">{token.score}</span>
      </div>
      <div className="mt-3 space-y-1.5">
        {parts.map((part) => (
          <div key={part.id + part.label} className="flex items-center justify-between text-xs">
            <span className="text-white/60">{part.label}</span>
            <span className={clsx("tabular font-semibold", part.delta > 0 ? "text-mint" : part.delta < 0 ? "text-rose" : "text-white/50")}>
              {part.delta > 0 ? `+${part.delta}` : part.delta}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function RugBlock({ token }: { token: RadarToken }) {
  return (
    <section className="glass mt-3 rounded-3xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white/70">Rug Risk</h2>
        <RugBadge level={token.rugRisk} />
      </div>
      {(token.rugReasons?.length ?? 0) > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-white/60">
          {token.rugReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-white/45">No rug flags from the free checks on this pass.</p>
      )}
    </section>
  );
}

function SafetyBlock({ token }: { token: RadarToken }) {
  const s = token.safety;
  return (
    <section className="glass mt-3 rounded-3xl p-4">
      <h2 className="text-sm font-semibold text-white/70">Safety</h2>
      {!s.available && <p className="mt-2 text-xs text-amber">Safety sources unavailable — showing market data only.</p>}
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <Flag ok={s.mintAuthorityRevoked} label="Mint revoked" />
        <Flag ok={s.freezeAuthorityRevoked} label="Freeze revoked" />
        <Flag ok={s.lpLockedOrBurned} label="LP locked/burned" />
        <Flag ok={s.top10HolderPct == null ? null : s.top10HolderPct < 40} label="Top-10 spread" />
      </div>
      <p className="mt-2 text-xs text-white/45">
        Top-10 {s.top10HolderPct != null ? `${s.top10HolderPct.toFixed(1)}%` : "—"} · LP lock{" "}
        {s.lpLockedPct != null ? `${s.lpLockedPct.toFixed(1)}%` : "—"} · Creator{" "}
        {s.creator ? shortAddr(s.creator) : "—"}
      </p>
      {s.unsafeReasons.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-rose">
          {s.unsafeReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Flag({ ok, label }: { ok: boolean | null; label: string }) {
  const text = ok == null ? "Unknown" : ok ? "Yes" : "No";
  return (
    <div className="rounded-2xl bg-black/25 px-3 py-2">
      <div className="text-white/40">{label}</div>
      <div className={clsx("font-semibold", ok == null ? "text-white/60" : ok ? "text-mint" : "text-rose")}>{text}</div>
    </div>
  );
}

function HeuristicBlock({ token }: { token: RadarToken }) {
  const h = token.heuristics;
  return (
    <section className="glass mt-3 rounded-3xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white/70">Trader vs bot</h2>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/45">
          Heuristic
        </span>
      </div>
      <p className="mt-2 text-xs text-white/50">
        These labels are heuristics from public tape, not wallet-level proof.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <Mini label="Avg trade 1h" value={usd(h.avgTradeUsdH1, 2)} />
        <Mini label="Buy share 1h" value={h.buySellRatioH1 != null ? `${(h.buySellRatioH1 * 100).toFixed(0)}%` : "—"} />
        <Mini label="Unique traders" value={compact(h.uniqueTradersH1)} />
        <Mini label="Tx / trader" value={h.txPerTraderH1 != null ? h.txPerTraderH1.toFixed(1) : "—"} />
      </div>
      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-white/60">
        {h.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}
