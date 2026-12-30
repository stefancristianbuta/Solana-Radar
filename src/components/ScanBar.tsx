"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const RECENT_KEY = "radar.scans.v1";

interface RecentScan {
  mint: string;
  symbol: string;
  score: number;
  rugRisk: string;
}

export function ScanBar() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<RecentScan[]>([]);

  useEffect(() => {
    try {
      setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"));
    } catch {
      setRecent([]);
    }
  }, []);

  const remember = (row: RecentScan) => {
    const next = [row, ...recent.filter((item) => item.mint !== row.mint)].slice(0, 10);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  const scan = async (raw: string) => {
    const input = raw.trim();
    if (!input) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/scan?ca=${encodeURIComponent(input)}`, { cache: "no-store" });
      const data = (await res.json()) as { error?: string; mint?: string; pending?: string[]; token?: { symbol: string; score: number; rugRisk: string; address: string } };
      if (!res.ok || !data.token || !data.mint) throw new Error(data.error || "Scan failed");
      remember({ mint: data.mint, symbol: data.token.symbol, score: data.token.score, rugRisk: data.token.rugRisk });
      sessionStorage.setItem(`radar.scan.${data.mint}`, JSON.stringify(data));
      router.push(`/token/${data.mint}${data.pending?.length ? "?pending=1" : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan failed");
    } finally {
      setBusy(false);
    }
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setValue(text);
      await scan(text);
    } catch {
      setError("Paste failed. Long-press the field and paste.");
    }
  };

  return (
    <section className="px-4 pt-3">
      <form
        className="glass flex items-center gap-2 rounded-3xl p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void scan(value);
        }}
      >
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Paste CA or DexScreener link"
          className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-white outline-none placeholder:text-white/35"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" onClick={() => void paste()} className="rounded-full bg-white/10 px-3 py-2 text-xs font-semibold text-white/80">
          Paste
        </button>
        <button type="submit" disabled={busy} className="rounded-full bg-mint/15 px-3 py-2 text-xs font-semibold text-mint">
          {busy ? "…" : "Scan"}
        </button>
      </form>
      {error && <p className="mt-2 text-xs text-rose">{error}</p>}
      {recent.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {recent.map((row) => (
            <button
              key={row.mint}
              onClick={() => router.push(`/token/${row.mint}`)}
              className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[11px] text-white/70"
            >
              {row.symbol} · {row.score} · {row.rugRisk}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
