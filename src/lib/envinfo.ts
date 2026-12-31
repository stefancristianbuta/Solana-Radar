export interface EnvFlag {
  name: string;
  configured: boolean;
  feature: string;
}

export function envFlags(): EnvFlag[] {
  const set = (name: string) => Boolean(process.env[name]);
  const db = Boolean(
    process.env.DATABASE_URL ||
      ((process.env.PGHOST || process.env.POSTGRES_HOST) &&
        (process.env.PGUSER || process.env.POSTGRES_USER) &&
        (process.env.PGDATABASE || process.env.POSTGRES_DB)),
  );
  return [
    { name: "DATABASE_URL / PG*", configured: db, feature: "Postgres history (SQLite fallback if unset)" },
    { name: "HELIUS_API_KEY", configured: set("HELIUS_API_KEY"), feature: "Holders, smart money, faster pump.fun detection" },
    { name: "BIRDEYE_API_KEY", configured: set("BIRDEYE_API_KEY"), feature: "Extra holder/market fill" },
    { name: "TELEGRAM_BOT_TOKEN", configured: set("TELEGRAM_BOT_TOKEN"), feature: "Telegram alerts" },
    { name: "TELEGRAM_CHAT_ID", configured: set("TELEGRAM_CHAT_ID"), feature: "Telegram destination" },
    { name: "TELEGRAM_MIN_SCORE", configured: set("TELEGRAM_MIN_SCORE"), feature: "Low-rug alert score threshold (default 70)" },
    { name: "TELEGRAM_MED_MIN_SCORE", configured: set("TELEGRAM_MED_MIN_SCORE"), feature: "Soft-med alert score threshold (default 75)" },
    { name: "TELEGRAM_ALLOW_SOFT_MED", configured: set("TELEGRAM_ALLOW_SOFT_MED"), feature: "Allow soft medium rug risk alerts (default on)" },
    { name: "TELEGRAM_MAX_PER_HOUR", configured: set("TELEGRAM_MAX_PER_HOUR"), feature: "Cap for all Telegram alerts (default 6/hour)" },
    { name: "TELEGRAM_MAX_AGE_H", configured: set("TELEGRAM_MAX_AGE_H"), feature: "Max coin age for alerts (default 6h)" },
    { name: "TELEGRAM_EXIT_WINDOW_H", configured: set("TELEGRAM_EXIT_WINDOW_H"), feature: "Exit alerts only for coins alerted within this window (default 6h)" },
    { name: "TELEGRAM_STARTUP_GRACE_MS", configured: set("TELEGRAM_STARTUP_GRACE_MS"), feature: "No Telegram alerts during this startup window (default 120000)" },
    { name: "TELEGRAM_SCAN_ENABLED", configured: set("TELEGRAM_SCAN_ENABLED"), feature: "Telegram CA scan replies (default on)" },
    { name: "PAPER_TRADING_ENABLED", configured: set("PAPER_TRADING_ENABLED"), feature: "Paper trading kill switch (default on)" },
    { name: "PAPER_TELEGRAM_ENABLED", configured: set("PAPER_TELEGRAM_ENABLED"), feature: "Paper buy/sell Telegram notices (default on)" },
    { name: "PAPER_STOP_LOSS_PCT", configured: set("PAPER_STOP_LOSS_PCT"), feature: "Paper stop-loss percent (default 20)" },
    { name: "PAPER_POSITION_SOL", configured: set("PAPER_POSITION_SOL"), feature: "Paper entry size for every book (default 1 SOL)" },
    { name: "PAPER_SAFE65_MIN_SCORE", configured: set("PAPER_SAFE65_MIN_SCORE"), feature: "Safe 65 organic score floor (default 65)" },
    { name: "PAPER_RESET_TOKEN", configured: set("PAPER_RESET_TOKEN"), feature: "Token required to reset paper balances" },
    { name: "EARLY_MAX_MCAP", configured: set("EARLY_MAX_MCAP"), feature: "Exclude coins above this mcap (default 2000000)" },
    { name: "EARLY_MAX_AGE_MS", configured: set("EARLY_MAX_AGE_MS"), feature: "Exclude coins older than this (default 7 days)" },
    { name: "PUBLIC_APP_URL", configured: set("PUBLIC_APP_URL"), feature: "Radar detail button in Telegram alerts" },
    { name: "SMART_MONEY_WALLETS", configured: set("SMART_MONEY_WALLETS"), feature: "Manual smart-money list" },
    { name: "X_BEARER_TOKEN", configured: set("X_BEARER_TOKEN"), feature: "X mention counts" },
    { name: "VAPID_PUBLIC_KEY", configured: set("VAPID_PUBLIC_KEY"), feature: "Web Push public key" },
    { name: "VAPID_PRIVATE_KEY", configured: set("VAPID_PRIVATE_KEY"), feature: "Web Push private key" },
    { name: "JUPITER_REFERRAL", configured: set("JUPITER_REFERRAL"), feature: "Jupiter referral" },
    { name: "AXIOM_REFERRAL", configured: set("AXIOM_REFERRAL"), feature: "Axiom referral" },
    { name: "PHOTON_REFERRAL", configured: set("PHOTON_REFERRAL"), feature: "Photon referral" },
    { name: "GMGN_REFERRAL", configured: set("GMGN_REFERRAL"), feature: "GMGN referral" },
  ];
}
