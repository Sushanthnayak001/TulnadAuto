// Runs the shared TULNAD API server (../server) and this Customer website's Vite dev server together.
// To run the Captain website too, use `npm run dev` in the repository root.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const isWin = process.platform === "win32";
const procs = [
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--watch-path=index.mjs", "--watch-path=lib", "--watch-path=routes", "index.mjs"], { stdio: "inherit", cwd: path.join(root, "server") }),
  spawn(isWin ? "npx.cmd" : "npx", ["vite", ...process.argv.slice(2)], { stdio: "inherit", shell: isWin }),
];
const stop = () => procs.forEach((p) => !p.killed && p.kill());
procs.forEach((p) => p.on("exit", (code) => { stop(); process.exit(code ?? 0); }));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
