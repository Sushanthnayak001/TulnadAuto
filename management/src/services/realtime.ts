// Management live connection (/ws?role=admin): ride events, captain GPS, presence, new support cases.
export type ConnectionState = "connecting" | "open" | "closed";
type Listener = (data: any) => void;

class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private stateListeners = new Set<(s: ConnectionState) => void>();
  private retry = 0;
  private timer: number | null = null;
  private heartbeat: number | null = null;
  private lastSeen = 0;
  private wanted = false;
  state: ConnectionState = "closed";

  start() { this.wanted = true; if (!this.ws) this.connect(); }
  stop() {
    this.wanted = false;
    if (this.timer) window.clearTimeout(this.timer);
    if (this.heartbeat) window.clearInterval(this.heartbeat);
    this.ws?.close();
    this.ws = null;
    this.setState("closed");
  }
  on(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    return () => { this.listeners.get(type)?.delete(fn); };
  }
  onState(fn: (s: ConnectionState) => void) { this.stateListeners.add(fn); return () => { this.stateListeners.delete(fn); }; }
  private setState(s: ConnectionState) { this.state = s; this.stateListeners.forEach((fn) => fn(s)); }
  private connect() {
    this.setState("connecting");
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?role=admin`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.lastSeen = Date.now();
      if (this.heartbeat) window.clearInterval(this.heartbeat);
      this.heartbeat = window.setInterval(() => {
        if (Date.now() - this.lastSeen > 35_000) { ws.close(); return; }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
      }, 15_000);
      this.setState("open");
      this.emit("reconnected", null);
    };
    ws.onmessage = (e) => {
      this.lastSeen = Date.now();
      try { const m = JSON.parse(e.data); this.emit(m.type, m.data); } catch { /* ignore */ }
    };
    ws.onclose = () => {
      if (this.heartbeat) window.clearInterval(this.heartbeat);
      this.ws = null;
      this.setState("closed");
      if (this.wanted) this.timer = window.setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** this.retry++));
    };
  }
  private emit(type: string, data: unknown) { this.listeners.get(type)?.forEach((fn) => fn(data)); }
}
export const realtime = new RealtimeClient();
