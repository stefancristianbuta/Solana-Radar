export function ScoreBadge({ score }: { score: number }) {
  const color = score >= 70 ? "#3dffb0" : score >= 50 ? "#5ce1ff" : score >= 35 ? "#ffc857" : "#ff5d73";
  return (
    <div
      className="score-badge flex h-12 w-12 flex-col items-center justify-center rounded-2xl text-sm font-bold tabular"
      style={{ background: `${color}22`, color, boxShadow: `inset 0 0 0 1px ${color}55` }}
    >
      {score}
    </div>
  );
}
