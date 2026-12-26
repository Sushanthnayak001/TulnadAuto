// Local development database: a real PostgreSQL engine (PGlite) stored in server/data/pglite, served on
// 127.0.0.1:5433 over the normal Postgres protocol. For trying the platform on your own computer only —
// production uses the PostgreSQL server in DATABASE_URL.
//
//   npm run db:local          (keep it running in its own terminal)
//
// Then in server/.env:
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres
//   DATABASE_SSL=disable
//   DB_POOL_MAX=1             (PGlite is a single Postgres session)
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.resolve(process.env.LOCAL_DB_DIR || path.join(serverDir, "data", "pglite"));
const port = Number(process.env.LOCAL_DB_PORT || 5433);
fs.mkdirSync(dir, { recursive: true });

const db = await PGlite.create(dir);
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
await server.start();
console.log(`Local PostgreSQL (PGlite) listening on 127.0.0.1:${port}, data in ${dir}`);
console.log(`Use: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:${port}/postgres  DATABASE_SSL=disable  DB_POOL_MAX=1`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await server.stop();
    await db.close(); // flushes to disk
    process.exit(0);
  });
}
