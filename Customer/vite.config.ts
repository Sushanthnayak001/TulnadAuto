import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const env = ((globalThis as any).process?.env ?? {}) as Record<string, string | undefined>;
const apiTarget = env.TULNAD_API_URL || "http://localhost:5180";
const proxy = {
  "/api": { target: apiTarget, changeOrigin: false },
  "/ws": { target: apiTarget.replace(/^http/, "ws"), ws: true, changeOrigin: false },
};

export default defineConfig({
  plugins: [react()],
  // ../shared holds code used by the server and both websites (fares, Google Maps loader).
  server: { proxy, fs: { allow: [".."] } },
  preview: { proxy },
});
