export type SourceId =
  | "dexscreener"
  | "geckoterminal"
  | "rugcheck"
  | "jupiter"
  | "pumpfun"
  | "carbium"
  | "metaplex"
  | "helius"
  | "birdeye"
  | "logos"
  | "solana"
  | "x";

export type ModuleId =
  | SourceId
  | "scoring"
  | "feed"
  | "api.feed"
  | "api.token"
  | "api.health"
  | "api.metrics"
  | "api.status"
  | "api.logo"
  | "db"
  | "history"
  | "telegram"
  | "telegram.poll"
  | "manipulation"
  | "smartmoney"
  | "helius.stream"
  | "push"
  | "api.track"
  | "api.push"
  | "api.watch"
  | "api.scan"
  | "paper"
  | "api.paper";

export type ModuleStatus = "ok" | "degraded" | "down" | "disabled" | "idle";

export type TimeWindow = "m5" | "h1" | "h6" | "h24";

export interface WindowStats {
  buys: number;
  sells: number;
  volumeUsd: number;
  priceChangePct: number | null;
  buyers?: number;
  sellers?: number;
  uniqueTraders?: number;
}

export interface SocialLink {
  type: string;
  url: string;
  label?: string;
}

export interface PoolInfo {
  pairAddress: string;
  dexId: string;
  dexLabel: string;
  quoteSymbol: string | null;
  liquidityUsd: number | null;
  volumeH24: number | null;
  url: string;
}

export interface TopHolder {
  address: string;
  owner: string | null;
  pct: number;
  insider: boolean;
}

export interface SafetyReport {
  available: boolean;
  sources: string[];
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  top10HolderPct: number | null;
  lpLockedPct: number | null;
  lpLockedOrBurned: boolean | null;
  creator: string | null;
  creatorBalancePct: number | null;
  totalHolders: number | null;
  rugged: boolean | null;
  riskScore: number | null;
  risks: { name: string; level: string; description?: string }[];
  creatorFlags: string[];
  unsafe: boolean;
  unsafeReasons: string[];
  graphInsidersDetected: number | null;
  insiderNetworkCount: number | null;
  top1HolderPct: number | null;
  jupiterSus: boolean | null;
  devMints: number | null;
}

export interface HeuristicReport {
  label: "heuristic";
  txCountH1: number;
  volumeH1: number;
  avgTradeUsdH1: number | null;
  buySellRatioH1: number | null;
  buySellSymmetry: number | null;
  uniqueTradersH1: number | null;
  txPerTraderH1: number | null;
  botLike: boolean;
  washLike: boolean;
  realTraderLike: boolean;
  notes: string[];
}

export interface RadarTag {
  id: string;
  label: string;
  tone: "good" | "warn" | "bad" | "info";
}

export type RugRiskLevel = "low" | "med" | "high";

export interface ScorePart {
  id: string;
  label: string;
  delta: number;
}

export interface FieldSources {
  logo?: string;
  description?: string;
  socials?: string;
  holders?: string;
  creator?: string;
  launchpad?: string;
  market?: string;
  safety?: string;
}

export interface RadarToken {
  address: string;
  pairAddress: string;
  name: string;
  symbol: string;
  dexId: string;
  dexLabel: string;
  imageUrl: string | null;
  logoUrl: string;
  logoSource: string | null;
  priceUsd: number | null;
  ageMs: number | null;
  pairCreatedAt: number | null;
  marketCap: number | null;
  fdv: number | null;
  liquidityUsd: number | null;
  athMarketCap: number | null;
  windows: Record<TimeWindow, WindowStats>;
  volumeAcceleration: number | null;
  buySellRatioH1: number | null;
  txCountH1: number;
  boostsActive: number;
  websites: SocialLink[];
  socials: SocialLink[];
  description: string | null;
  dexscreenerUrl: string;
  holdersCount: number | null;
  topHolders: TopHolder[];
  creator: string | null;
  launchPlatform: string | null;
  bondingCurveProgress: number | null;
  graduated: boolean | null;
  organicScore: number | null;
  jupMcap: number | null;
  gtScore: number | null;
  pools: PoolInfo[];
  poolAccounts: string[];
  safety: SafetyReport;
  heuristics: HeuristicReport;
  score: number;
  scoreBreakdown: ScorePart[];
  rugRisk: RugRiskLevel;
  rugReasons: string[];
  tags: RadarTag[];
  sources: string[];
  fieldSources: FieldSources;
  badges: RadarTag[];
  smartMoneyCount: number;
  xMentions: number | null;
}

export interface FeedPayload {
  updatedAt: string | null;
  refreshing: boolean;
  degraded: boolean;
  degradedSources: string[];
  tokens: RadarToken[];
  counts: { discovered: number; scored: number };
}

export interface TokenDetailPayload {
  token: RadarToken;
  chartUrl: string;
  filterReasons?: string[];
  wouldAlert?: boolean;
  early?: boolean;
  pending?: string[];
}

export interface ModuleHealth {
  id: ModuleId;
  status: ModuleStatus;
  enabled: boolean;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  errorCount: number;
  successCount: number;
  lastLatencyMs: number | null;
  avgLatencyMs: number | null;
  rateLimitHits: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number | null;
  itemsProcessed: number;
}

export interface QualityDropStats {
  considered: number;
  kept: number;
  dropped: number;
  heldByHysteresis: number;
  byReason: Record<string, number>;
}

export interface HealthPayload {
  status: "ok" | "degraded" | "unhealthy";
  uptimeSec: number;
  startedAt: string;
  feedUpdatedAt: string | null;
  tokenCount: number;
  modules: Record<string, ModuleHealth>;
  quality: QualityDropStats | null;
  env: { name: string; configured: boolean; feature: string }[];
  db: "postgres" | "sqlite" | null;
  limiter: Record<string, { queued: number; pausedMs: number; tokens: number }>;
  cache: { entries: number; maxEntries: number };
  memory: { rss: number; heapUsed: number; heapTotal: number };
  paper: {
    enabled: boolean;
    openPositions: number;
    trades: number;
    lastTickAt: string | null;
    lastError: string | null;
    telemetry?: unknown;
    control?: { mode: string; by: string | null; at: string | null; source: string | null; envDisabled: boolean };
  };
}
