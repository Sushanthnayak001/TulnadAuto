// Starts the whole TULNAD platform for development:
//   shared API server (:5180) + Customer website (Vite, :5173 or next free) + Captain website (Vite, :5176) + Management website (Vite, :5178)
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const npx = isWin ? "npx.cmd" : "npx";
const procs = [
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--watch-path=index.mjs", "--watch-path=lib", "--watch-path=routes", "index.mjs"], { stdio: "inherit", cwd: path.join(root, "server") }),
  spawn(npx, ["vite"], { stdio: "inherit", cwd: path.join(root, "Customer"), shell: isWin }),
  spawn(npx, ["vite"], { stdio: "inherit", cwd: path.join(root, "captain"), shell: isWin }),
  spawn(npx, ["vite"], { stdio: "inherit", cwd: path.join(root, "management"), shell: isWin }),
];
const stop = () => procs.forEach((p) => !p.killed && p.kill());
procs.forEach((p) => p.on("exit", (code) => { stop(); process.exit(code ?? 0); }));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
