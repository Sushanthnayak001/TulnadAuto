// Customer real-time connection to the shared TULNAD backend (/ws?role=customer).
// Reconnects automatically with backoff; listeners subscribe by event type.
import { useEffect, useRef, useState } from "react";

type Listener = (data: any) => void;
export type ConnectionState = "connecting" | "open" | "closed";

class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private stateListeners = new Set<(s: ConnectionState) => void>();
  private retry = 0;
  private timer: number | null = null;
  private wanted = false;
  private heartbeat: number | null = null;
  private lastSeen = 0;
  private netListeners = false;
  state: ConnectionState = "closed";

  start() {
    this.wanted = true;
    if (!this.netListeners) {
      // React to the device losing / regaining network straight away instead of waiting for TCP timeouts.
      window.addEventListener("offline", () => this.drop());
      window.addEventListener("online", () => { if (this.wanted && !this.ws) { this.retry = 0; this.connect(); } });
      this.netListeners = true;
    }
    if (!this.ws) this.connect();
  }
  /** Abandon the current socket (it may be silently dead) and schedule a reconnect. */
  private drop() {
    const ws = this.ws;
    if (!ws) return;
    ws.onclose = ws.onmessage = ws.onopen = null;
    try { ws.close(); } catch { /* already closed */ }
    this.ws = null;
    if (this.heartbeat) window.clearInterval(this.heartbeat);
    this.setState("closed");
    if (this.wanted) this.timer = window.setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** this.retry++));
  }
  stop() {
    this.wanted = false;
    if (this.timer) window.clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this.setState("closed");
  }
  on(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    return () => { this.listeners.get(type)?.delete(fn); };
  }
  onState(fn: (s: ConnectionState) => void) {
    this.stateListeners.add(fn);
    return () => { this.stateListeners.delete(fn); };
  }
  private setState(s: ConnectionState) {
    this.state = s;
    this.stateListeners.forEach((fn) => fn(s));
  }
  private connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.setState("connecting");
    const ws = new WebSocket(`${proto}://${location.host}/ws?role=customer`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.lastSeen = Date.now();
      // Client heartbeat: ping every 15 s; if nothing arrives for 35 s the link is dead, so reconnect.
      if (this.heartbeat) window.clearInterval(this.heartbeat);
      this.heartbeat = window.setInterval(() => {
        if (Date.now() - this.lastSeen > 35_000) return this.drop();
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
      }, 15_000);
      this.setState("open");
      this.emit("reconnected", null); // listeners refetch state they may have missed
    };
    ws.onmessage = (e) => {
      this.lastSeen = Date.now();
      try {
        const msg = JSON.parse(e.data);
        this.emit(msg.type, msg.data);
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      if (this.heartbeat) window.clearInterval(this.heartbeat);
      this.ws = null;
      this.setState("closed");
      if (!this.wanted) return;
      const delay = Math.min(15000, 1000 * 2 ** this.retry++);
      this.timer = window.setTimeout(() => this.connect(), delay);
    };
  }
  private emit(type: string, data: unknown) {
    this.listeners.get(type)?.forEach((fn) => fn(data));
  }
}

export const realtime = new RealtimeClient();

/** Subscribe to one real-time event type for the component's lifetime. */
export function useRealtimeEvent(type: string, handler: Listener) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => realtime.on(type, (d) => ref.current(d)), [type]);
}
export function useConnectionState() {
  const [state, setState] = useState<ConnectionState>(realtime.state);
  useEffect(() => realtime.onState(setState), []);
  return state;
}
