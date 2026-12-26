// Verifies the database in DATABASE_URL: connects, applies pending migrations, and prints row counts.
//   npm run db:check
// Prints the host and database name with the password masked; never prints the full connection string.
import { pool, migrate, ping, maskUrl } from "../lib/db.mjs";
import { config } from "../lib/config.mjs";

try {
  console.log(`Connecting to ${maskUrl(config.database.url)} ...`);
  const info = await ping();
  console.log(`Connected: PostgreSQL ${info.version}, database "${info.db}"${config.database.schema !== "public" ? `, schema "${config.database.schema}"` : ""}`);
  const { version } = await migrate();
  console.log(`Schema: migration ${version}`);
  const tables = ["users", "places", "captains", "captain_vehicles", "bookings", "ride_offers", "captain_ledger", "captain_payouts", "promotions", "support_tickets", "refunds", "admin_users", "vehicle_categories"];
  console.log("Rows:");
  for (const t of tables) console.log(`  ${t.padEnd(20)} ${(await pool.query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n}`);
  const write = await pool.query("SELECT pg_is_in_recovery() AS replica");
  console.log(write.rows[0].replica ? "Warning: this is a read-only replica. Point DATABASE_URL at the primary." : "Writable primary: yes");
} catch (err) {
  console.error(`Database check failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
