import { clsx } from "@/lib/format";
import type { RugRiskLevel } from "@/lib/types";

const STYLE: Record<RugRiskLevel, string> = {
  low: "bg-mint/15 text-mint",
  med: "bg-amber/15 text-amber",
  high: "bg-rose/15 text-rose",
};

export function RugBadge({ level }: { level?: RugRiskLevel | null }) {
  const risk = level ?? "med";
  return (
    <span className={clsx("rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide", STYLE[risk])}>
      Rug {risk}
    </span>
  );
}
