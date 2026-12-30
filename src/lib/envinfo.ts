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
    { name: "TELEGRAM_MIN_SCORE", configured: set("TELEGRAM_MIN_SCORE"), feature: "Alert score threshold (default 70)" },
    { name: "TELEGRAM_MAX_PER_HOUR", configured: set("TELEGRAM_MAX_PER_HOUR"), feature: "New-coin alert cap (default 6/hour)" },
    { name: "TELEGRAM_MAX_AGE_H", configured: set("TELEGRAM_MAX_AGE_H"), feature: "Max coin age for alerts (default 6h)" },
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
