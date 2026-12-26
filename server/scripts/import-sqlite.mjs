// One-way copy of the old SQLite database (server/data/tulnad.db) into the PostgreSQL database in DATABASE_URL.
//
//   npm run db:import-sqlite                  dry run: shows what would be copied, writes nothing
//   npm run db:import-sqlite -- --yes         performs the copy
//   npm run db:import-sqlite -- path/to/tulnad.db --yes
//
// Safety:
//   - The SQLite file is opened read-only and is never changed or deleted.
//   - The target must not contain any customers, captains, bookings, places, promotions, support cases or admin
//     accounts yet. The script refuses to merge into a database that already holds real data.
//   - Everything is copied in ONE transaction: if any row fails a constraint, nothing is written.
//   - Default vehicle categories, role permissions and settings that the server seeds on first start are replaced
//     by the ones saved in SQLite, so your pricing and permission choices carry over.
//   - One-time codes and password-reset codes are short-lived and are not copied.
import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { pool, migrate, maskUrl } from "../lib/db.mjs";
import { config } from "../lib/config.mjs";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const confirmed = args.includes("--yes");
const source = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(serverDir, "data", "tulnad.db"));

// Parent tables before children (foreign keys).
const ORDER = [
  "users", "sessions", "places",
  "captains", "captain_sessions", "captain_vehicles", "captain_documents", "captain_presence", "captain_availability_log",
  "bookings", "booking_events", "ride_offers", "ride_track", "booking_messages",
  "captain_payouts", "captain_ledger",
  "notifications", "support_tickets", "sos_events", "case_events",
  "admin_users", "admin_sessions", "admin_role_permissions", "admin_audit",
  "platform_settings", "vehicle_categories", "pricing_history",
  "promotions", "promo_redemptions", "refunds", "notification_campaigns",
];
const SKIPPED = ["otps", "admin_password_resets"];
const SEEDED = ["vehicle_categories", "admin_role_permissions", "platform_settings"];
const REAL_DATA = ["users", "captains", "bookings", "places", "promotions", "support_tickets", "admin_users"];
// Columns that had no foreign key in SQLite but do now: a reference to a missing row is cleared (and reported).
const SOFT_REFS = [
  ["support_tickets", "booking_id", "bookings"],
  ["sos_events", "booking_id", "bookings"],
  ["sos_events", "case_id", "support_tickets"],
  ["refunds", "case_id", "support_tickets"],
  ["captain_ledger", "payout_id", "captain_payouts"],
];

if (!fs.existsSync(source)) {
  console.error(`No SQLite database at ${source}`);
  process.exit(1);
}
const lite = new DatabaseSync(source, { readOnly: true });
const liteTables = new Set(lite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
const counts = Object.fromEntries(ORDER.filter((t) => liteTables.has(t)).map((t) => [t, lite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));

console.log(`Source (read-only): ${source}`);
console.log(`Target:             ${maskUrl(config.database.url)}${config.database.schema !== "public" ? ` (schema ${config.database.schema})` : ""}`);
await migrate();

const target = await pool.connect();
try {
  const existing = {};
  for (const t of REAL_DATA) existing[t] = (await target.query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;
  const occupied = Object.entries(existing).filter(([, n]) => n > 0);
  if (occupied.length) {
    console.error(`\nRefusing to import: the target database already has data (${occupied.map(([t, n]) => `${t}: ${n}`).join(", ")}).`);
    console.error("Import only into a new, empty database. Nothing was changed.");
    process.exit(1);
  }

  console.log("\nRows to copy:");
  for (const [t, n] of Object.entries(counts)) console.log(`  ${t.padEnd(26)} ${n}`);
  console.log(`Not copied (short-lived codes): ${SKIPPED.join(", ")}`);
  if (!confirmed) {
    console.log("\nDry run only. Re-run with --yes to copy these rows. Nothing was changed.");
    process.exit(0);
  }

  const pgCols = {};
  for (const r of (await target.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()")).rows) (pgCols[r.table_name] ||= new Set()).add(r.column_name);

  await target.query("BEGIN");
  const cleared = [];
  for (const table of ORDER) {
    if (!liteTables.has(table)) continue;
    if (SEEDED.includes(table) && counts[table] > 0) await target.query(`DELETE FROM ${table}`); // replace first-start defaults with saved values
    const cols = lite.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).filter((c) => pgCols[table]?.has(c));
    const soft = SOFT_REFS.filter(([t]) => t === table);
    const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`;
    for (const row of lite.prepare(`SELECT * FROM ${table}`).iterate()) {
      for (const [, col, ref] of soft) {
        if (row[col] == null) continue;
        const found = await target.query(`SELECT 1 FROM ${ref} WHERE id = $1`, [String(row[col])]);
        if (!found.rowCount) { cleared.push(`${table}.${col}=${row[col]}`); row[col] = null; }
      }
      await target.query(sql, cols.map((c) => (typeof row[c] === "bigint" ? Number(row[c]) : row[c])));
    }
  }
  // Identity columns continue after the highest imported id.
  for (const { table_name } of (await target.query("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id' AND is_identity = 'YES'")).rows) {
    await target.query(`SELECT setval(pg_get_serial_sequence('${table_name}', 'id'), COALESCE((SELECT MAX(id) FROM ${table_name}), 0) + 1, false)`);
  }
  await target.query("COMMIT");
  console.log("\nImport complete.");
  if (cleared.length) console.log(`Cleared ${cleared.length} reference(s) to rows that no longer exist: ${cleared.join(", ")}`);
  for (const t of Object.keys(counts)) {
    const n = (await target.query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;
    if (n !== counts[t]) console.log(`  note: ${t} has ${n} rows in PostgreSQL vs ${counts[t]} in SQLite`);
  }
} catch (err) {
  await target.query("ROLLBACK").catch(() => {});
  console.error(`\nImport failed and was rolled back — nothing was written. ${err.message}${err.detail ? `\n  ${err.detail}` : ""}`);
  process.exitCode = 1;
} finally {
  target.release();
  await pool.end();
}
