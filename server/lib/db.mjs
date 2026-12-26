// PostgreSQL access for the shared TULNAD backend.
//
// One central database is used by the Customer, Captain and Management websites; only this backend talks to it.
//   sql(text).get/all/run(...params)  — parameterised queries (write "?" placeholders; they become $1, $2, ...)
//   tx(async () => { ... })           — a transaction; every sql() call inside it uses the same connection
//   migrate()                          — applies pending schema migrations (never drops or resets data)
//
// Money columns are NUMERIC(12,2) (exact decimal), timestamps are BIGINT epoch milliseconds,
// coordinates are DOUBLE PRECISION. NUMERIC and BIGINT values are returned to JavaScript as numbers.
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { config, databaseConfigProblem } from "./config.mjs";
import { MIGRATIONS } from "./migrations.mjs";

// Refuse to start database-dependent code without a usable connection string.
const problem = databaseConfigProblem();
if (problem) {
  console.error(`\nTULNAD cannot start: ${problem}\n`);
  process.exit(1);
}

fs.mkdirSync(config.uploadDir, { recursive: true });

// BIGINT (int8) and NUMERIC come back from pg as strings by default. Our BIGINTs are epoch-ms timestamps and counts
// (far below 2^53) and our NUMERICs are rupee amounts with 2 decimals, so converting to Number is exact.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

/** "postgresql://user:secret@host:5432/db?x" -> "postgresql://user:****@host:5432/db". Never log the raw URL. */
export function maskUrl(url) {
  try {
    const u = new URL(url);
    if (u.password) u.password = "****";
    u.search = "";
    return u.toString();
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

function sslOption() {
  const mode = config.database.ssl;
  if (mode === "disable") return false;
  if (mode === "no-verify") return { rejectUnauthorized: false };
  if (mode === "require") return { rejectUnauthorized: true };
  // Default: let an explicit sslmode in the URL decide; otherwise local hosts use plain TCP and remote hosts use verified TLS.
  const url = new URL(config.database.url);
  if (url.searchParams.has("sslmode")) return undefined;
  return ["localhost", "127.0.0.1", "::1", ""].includes(url.hostname) ? false : { rejectUnauthorized: true };
}

export const pool = new pg.Pool({
  connectionString: config.database.url,
  ssl: sslOption(),
  max: config.database.poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: config.database.connectTimeoutMs,
  statement_timeout: config.database.statementTimeoutMs,
  application_name: "tulnad-server",
  options: config.database.schema !== "public" ? `-c search_path=${config.database.schema}` : undefined,
});
// An idle client losing its connection (database restart, network blip) must not crash the server.
pool.on("error", (err) => console.error("database: idle connection error:", err.message));

const txStore = new AsyncLocalStorage();

/** Converts "?" placeholders (outside quoted strings/identifiers) into $1, $2, ... */
function toPg(text) {
  let out = "";
  let n = 0;
  let quote = null;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") {
      out += `$${++n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

const param = (v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

async function query(text, params) {
  const client = txStore.getStore() || pool;
  return client.query(text, params.map(param));
}

const cache = new Map();
/** Parameterised statement. get → first row or undefined, all → rows, run → { changes, lastInsertRowid } (add RETURNING id for the id). */
export function sql(text) {
  let stmt = cache.get(text);
  if (!stmt) {
    const pgText = toPg(text);
    stmt = {
      get: async (...p) => (await query(pgText, p)).rows[0],
      all: async (...p) => (await query(pgText, p)).rows,
      run: async (...p) => {
        const r = await query(pgText, p);
        return { changes: r.rowCount ?? 0, lastInsertRowid: r.rows?.[0]?.id };
      },
    };
    cache.set(text, stmt);
  }
  return stmt;
}

// Lock key that serialises write transactions, like SQLite's BEGIN IMMEDIATE did before.
// Booking, assignment, wallet and payout flows read-check-write inside tx(); one transaction at a time keeps them
// race-free across every backend instance, without having to reason about isolation anomalies.
const TX_LOCK = 7_301_337;
const MIGRATION_LOCK = 7_301_338;

/** Runs fn in a transaction on one dedicated connection. Nested calls join the outer transaction. Rolls back on error. */
export async function tx(fn) {
  if (txStore.getStore()) return fn();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [TX_LOCK]);
    const result = await txStore.run(client, fn);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Applies pending migrations in order, each in its own transaction, under an advisory lock so two
 * starting instances can't race. Existing data is never dropped or reset.
 */
export async function migrate({ log = console.log } = {}) {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at BIGINT NOT NULL
    )`);
    const done = new Set((await client.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      await client.query("BEGIN");
      try {
        await client.query(m.sql);
        await client.query("INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)", [m.version, m.name, Date.now()]);
        await client.query("COMMIT");
        log(`database: applied migration ${String(m.version).padStart(3, "0")}_${m.name}`);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(`Migration ${m.version}_${m.name} failed: ${err.message}`);
      }
    }
    const latest = (await client.query("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations")).rows[0].v;
    return { version: latest };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}

/** Connectivity check used at startup and by GET /api/health. */
export async function ping() {
  const r = await pool.query("SELECT current_database() AS db, current_setting('server_version') AS version");
  return r.rows[0];
}

export async function closeDb() {
  await pool.end();
}
