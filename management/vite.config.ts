import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const env = ((globalThis as any).process?.env ?? {}) as Record<string, string | undefined>;
const apiTarget = env.TULNAD_API_URL || "http://localhost:5180";
const proxy = {
  "/api": { target: apiTarget, changeOrigin: false },
  "/ws": { target: apiTarget.replace(/^http/, "ws"), ws: true, changeOrigin: false },
};

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Production: served by the shared server at /management/. Development: its own port.
  base: command === "build" ? "/management/" : "/",
  // Same Google Maps configuration as the other websites (VITE_GOOGLE_MAPS_API_KEY in Customer/.env).
  envDir: "../Customer",
  server: { port: 5178, proxy, fs: { allow: [".."] } },
  preview: { port: 5179, proxy },
}));
