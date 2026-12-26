import { useEffect, useState } from "react";

/** Seconds remaining until `until` (ms timestamp), updated 4x a second. */
export function useCountdown(until: number | null) {
  const [left, setLeft] = useState(() => (until ? Math.max(0, (until - Date.now()) / 1000) : 0));
  useEffect(() => {
    if (!until) return;
    const tick = () => setLeft(Math.max(0, (until - Date.now()) / 1000));
    tick();
    const t = window.setInterval(tick, 250);
    return () => window.clearInterval(t);
  }, [until]);
  return left;
}
