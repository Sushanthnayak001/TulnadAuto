import { useEffect, useRef, useState } from "react";
import { realtime, type ConnectionState } from "../services/realtime";

/** Subscribe to a management realtime event for the component's lifetime. */
export function useLiveEvent(type: string, handler: (data: any) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => realtime.on(type, (d) => ref.current(d)), [type]);
}
export function useConnection() {
  const [s, setS] = useState<ConnectionState>(realtime.state);
  useEffect(() => realtime.onState(setS), []);
  return s;
}
/** Re-runs `load` when any of the given realtime events fire (debounced), on reconnect, and on an interval. */
export function useAutoRefresh(load: () => void, events: string[], intervalMs = 30_000) {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    let t: number | null = null;
    const kick = () => { if (t) window.clearTimeout(t); t = window.setTimeout(() => ref.current(), 400); };
    const offs = [...events, "reconnected"].map((e) => realtime.on(e, kick));
    const iv = window.setInterval(() => ref.current(), intervalMs);
    return () => { offs.forEach((o) => o()); window.clearInterval(iv); if (t) window.clearTimeout(t); };
  }, [events.join("|"), intervalMs]); // eslint-disable-line react-hooks/exhaustive-deps
}
