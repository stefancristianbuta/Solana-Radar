import fs from "node:fs";
import path from "node:path";
import { recordFailure, recordSuccess } from "./telemetry/registry";
import { log } from "./telemetry/log";

type SqlValue = string | number | null;

export interface DbSession {
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
}

interface DbClient extends DbSession {
  kind: "postgres" | "sqlite";
  exec(sql: string): Promise<void>;
  transaction<T>(work: (tx: DbSession) => Promise<T>): Promise<T>;
}

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS coins (
    mint TEXT PRIMARY KEY,
    symbol TEXT,
    name TEXT,
    logo_url TEXT,
    detected_at TEXT NOT NULL,
    mcap_at_detection REAL,
    liq_at_detection REAL,
    score_at_detection REAL,
    price_at_detection REAL,
    peak_mcap REAL,
    peak_price REAL,
    peak_at TEXT,
    current_mcap REAL,
    current_price REAL,
    current_liq REAL,
    current_score REAL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, json TEXT NOT NULL, mints TEXT)`,
  `CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    mint TEXT,
    sent_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS smart_wallets (
    address TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    added_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS early_buyers (
    mint TEXT NOT NULL,
    wallet TEXT NOT NULL,
    PRIMARY KEY (mint, wallet)
  )`,
  `ALTER TABLE coins ADD COLUMN age_at_detection REAL`,
  `ALTER TABLE coins ADD COLUMN rug_risk_at_detection TEXT`,
  `ALTER TABLE coins ADD COLUMN detection_json TEXT`,
  `UPDATE coins
     SET peak_mcap = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap <= mcap_at_detection * 50 THEN
         CASE WHEN current_mcap > mcap_at_detection THEN current_mcap ELSE mcap_at_detection END
       ELSE mcap_at_detection
     END,
     peak_price = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap <= mcap_at_detection * 50 THEN current_price
       ELSE price_at_detection
     END
   WHERE mcap_at_detection > 0
     AND mcap_at_detection < 2000000
     AND peak_mcap > mcap_at_detection * 50
     AND peak_mcap > 10000000`,
  `UPDATE coins
     SET current_mcap = mcap_at_detection,
         current_price = price_at_detection
   WHERE mcap_at_detection > 0
     AND mcap_at_detection < 2000000
     AND current_mcap > mcap_at_detection * 50
     AND current_mcap > 10000000`,
  `UPDATE coins
     SET peak_mcap = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap <= mcap_at_detection * 50 THEN
         CASE WHEN current_mcap > mcap_at_detection THEN current_mcap ELSE mcap_at_detection END
       ELSE mcap_at_detection
     END,
     peak_price = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap <= mcap_at_detection * 50 THEN current_price
       ELSE price_at_detection
     END,
     current_mcap = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap > mcap_at_detection * 50 THEN mcap_at_detection
       ELSE current_mcap
     END,
     current_price = CASE
       WHEN current_mcap IS NOT NULL AND mcap_at_detection > 0 AND current_mcap > mcap_at_detection * 50 THEN price_at_detection
       ELSE current_price
     END
   WHERE mcap_at_detection > 0
     AND peak_mcap > mcap_at_detection * 50
     AND (current_liq IS NULL OR current_liq < 1000)`,
  `CREATE TABLE IF NOT EXISTS paper_accounts (
    strategy TEXT PRIMARY KEY,
    cash_sol REAL NOT NULL,
    starting_sol REAL NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS paper_positions (
    id TEXT PRIMARY KEY,
    strategy TEXT NOT NULL,
    mint TEXT NOT NULL,
    symbol TEXT,
    logo_url TEXT,
    opened_at TEXT NOT NULL,
    closed_at TEXT,
    entry_price_usd REAL NOT NULL,
    entry_liq REAL,
    qty_tokens REAL NOT NULL,
    cost_sol REAL NOT NULL,
    remaining_qty REAL NOT NULL,
    peak_price_usd REAL,
    took_profit INTEGER NOT NULL DEFAULT 0,
    last_price_usd REAL,
    last_liq REAL,
    last_mark_at TEXT,
    status TEXT NOT NULL,
    exit_reason TEXT,
    pnl_sol REAL,
    UNIQUE (strategy, mint)
  )`,
  `CREATE TABLE IF NOT EXISTS paper_trades (
    id TEXT PRIMARY KEY,
    strategy TEXT NOT NULL,
    mint TEXT NOT NULL,
    symbol TEXT,
    logo_url TEXT,
    side TEXT NOT NULL,
    reason TEXT NOT NULL,
    price_usd REAL,
    sol_amount REAL NOT NULL,
    token_amount REAL NOT NULL,
    fee_sol REAL NOT NULL,
    slippage_bps REAL NOT NULL,
    pnl_sol REAL,
    created_at TEXT NOT NULL
  )`,
  `ALTER TABLE paper_positions ADD COLUMN peak_liq REAL`,
  `ALTER TABLE paper_positions ADD COLUMN ladder_step INTEGER`,
  `ALTER TABLE paper_positions ADD COLUMN entry_age_ms REAL`,
  `ALTER TABLE paper_accounts ADD COLUMN peak_equity REAL`,
  `ALTER TABLE paper_accounts ADD COLUMN max_drawdown REAL`,
  `ALTER TABLE paper_positions ADD COLUMN creator TEXT`,
  `CREATE TABLE IF NOT EXISTS paper_burned_devs (
    wallet TEXT PRIMARY KEY,
    mint TEXT,
    burned_at TEXT NOT NULL,
    reason TEXT
  )`,
  `ALTER TABLE paper_positions ADD COLUMN entry_mcap REAL`,
  `ALTER TABLE paper_positions ADD COLUMN exclude_from_stats INTEGER`,
  `CREATE TABLE IF NOT EXISTS paper_writer_lease (
    id INTEGER PRIMARY KEY,
    holder TEXT NOT NULL,
    heartbeat_at TEXT NOT NULL
  )`,
  `ALTER TABLE paper_positions ADD COLUMN strategy_version TEXT`,
  `ALTER TABLE paper_trades ADD COLUMN strategy_version TEXT`,
  `ALTER TABLE paper_positions ADD COLUMN graph_insiders_detected REAL`,
  `CREATE TABLE IF NOT EXISTS paper_archives (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    archived_at TEXT NOT NULL,
    payload TEXT NOT NULL
  )`,
];

const g = globalThis as typeof globalThis & {
  __radarDb?: Promise<DbClient>;
};

function pgUrl(): string | null {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const host = process.env.PGHOST || process.env.POSTGRES_HOST;
  const user = process.env.PGUSER || process.env.POSTGRES_USER;
  const pass = process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD;
  const db = process.env.PGDATABASE || process.env.POSTGRES_DB;
  const port = process.env.PGPORT || process.env.POSTGRES_PORT || "5432";
  if (host && user && db) {
    return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pass || "")}@${host}:${port}/${db}`;
  }
  return null;
}

function sqlitePath(): string {
  if (process.env.SQLITE_PATH) return process.env.SQLITE_PATH;
  const dir = path.join(process.cwd(), "data");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "radar.sqlite");
}

async function openPostgres(url: string): Promise<DbClient> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 2, idleTimeoutMillis: 10_000 });
  return {
    kind: "postgres",
    async exec(sql) {
      try {
        await pool.query(sql);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async all<T>(sql: string, params: SqlValue[] = []) {
      try {
        const res = await pool.query(sql, params);
        return res.rows as T[];
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async run(sql, params = []) {
      try {
        await pool.query(sql, params);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async transaction<T>(work: (tx: DbSession) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx: DbSession = {
        async all<T>(sql: string, params: SqlValue[] = []) {
          const result = await client.query(sql, params);
          return result.rows as T[];
        },
        async run(sql: string, params: SqlValue[] = []) {
          await client.query(sql, params);
        },
      };
      try {
        await client.query("BEGIN");
        const result = await work(tx);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        recordFailure("db", err);
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

async function openSqlite(): Promise<DbClient> {
  const { DatabaseSync } = await import("node:sqlite");
  const file = sqlitePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 3000");
  const bind = (sql: string, params: SqlValue[]) => {
    const ordered: SqlValue[] = [];
    const converted = sql.replace(/\$(\d+)/g, (_, n: string) => {
      ordered.push(params[Number(n) - 1] ?? null);
      return "?";
    });
    return { converted, ordered };
  };
  return {
    kind: "sqlite",
    async exec(sql) {
      try {
        db.exec(sql);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async all<T>(sql: string, params: SqlValue[] = []) {
      try {
        const bound = bind(sql, params);
        return db.prepare(bound.converted).all(...bound.ordered) as T[];
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async run(sql, params = []) {
      try {
        const bound = bind(sql, params);
        db.prepare(bound.converted).run(...bound.ordered);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|already exists/i.test(message)) recordFailure("db", err);
        throw err;
      }
    },
    async transaction<T>(work: (tx: DbSession) => Promise<T>): Promise<T> {
      const tx: DbSession = {
        async all<T>(sql: string, params: SqlValue[] = []) {
          const bound = bind(sql, params);
          return db.prepare(bound.converted).all(...bound.ordered) as T[];
        },
        async run(sql: string, params: SqlValue[] = []) {
          const bound = bind(sql, params);
          db.prepare(bound.converted).run(...bound.ordered);
        },
      };
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await work(tx);
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        recordFailure("db", err);
        throw err;
      }
    },
  };
}

async function migrate(db: DbClient): Promise<void> {
  await db.exec(MIGRATIONS[0]);
  const applied = new Set((await db.all<{ id: string }>("SELECT id FROM schema_migrations")).map((r) => r.id));
  for (let i = 1; i < MIGRATIONS.length; i++) {
    const id = `m${i}`;
    if (applied.has(id)) continue;
    try {
      await db.exec(MIGRATIONS[i]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/duplicate column|already exists/i.test(message)) throw err;
    }
    if (db.kind === "postgres") {
      await db.run("INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)", [id, new Date().toISOString()]);
    } else {
      await db.run("INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)", [id, new Date().toISOString()]);
    }
  }
}

export async function getDb(): Promise<DbClient> {
  if (!g.__radarDb) {
    g.__radarDb = (async () => {
      const t0 = Date.now();
      try {
        const url = pgUrl();
        const db = url ? await openPostgres(url) : await openSqlite();
        await migrate(db);
        recordSuccess("db", { latencyMs: Date.now() - t0, items: MIGRATIONS.length - 1 });
        log("info", "db", "ready", { kind: db.kind });
        return db;
      } catch (err) {
        recordFailure("db", err, { latencyMs: Date.now() - t0 });
        g.__radarDb = undefined;
        throw err;
      }
    })();
  }
  return g.__radarDb;
}

export function dbKindHint(): "postgres" | "sqlite" {
  return pgUrl() ? "postgres" : "sqlite";
}

export async function kvGet(key: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db.all<{ v: string }>("SELECT v FROM kv WHERE k = $1", [key]);
  return rows[0]?.v ?? null;
}

export async function kvSet(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.run(
    "INSERT INTO kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
    [key, value],
  );
}
