// REST helper and the one WebSocket. Knows nothing about the game or the UI.
import { patch } from "./net.patch.ts";
export { patch };

export class ApiError extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}
const KEY = "tesserae.token";
let token = localStorage.getItem(KEY);
export const hasToken = () => !!token;
export function setToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY);
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch("/api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, v?.error ?? "The server did not answer properly.");
  return v;
}

export type Incoming = { t: string; [k: string]: any };
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export class Socket {
  private ws?: WebSocket;
  private pending = new Map<string, Pending>();
  private seq = 0;
  private retry = 0;
  private stopped = false;
  private beat = 0;
  /** Unique per page load, so command keys never collide after a refresh. */
  private run = Math.random().toString(36).slice(2, 10);

  private on: (m: Incoming) => void;
  private onState: (up: boolean) => void;
  constructor(on: (m: Incoming) => void, onState: (up: boolean) => void) { this.on = on; this.onState = onState; }

  open() {
    this.stopped = false;
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: "auth", token }));
    ws.onmessage = (e) => {
      const m: Incoming = JSON.parse(e.data);
      if (m.t === "hello") { this.retry = 0; this.onState(true); }
      if (m.t === "ack" || m.t === "answer") {
        const k = m.t === "ack" ? m.key : m.id;
        const p = this.pending.get(k);
        this.pending.delete(k);
        if (p) m.ok ? p.resolve(m.data) : p.reject(new Error(m.error));
        return;
      }
      if (m.t === "denied") { this.stop(); }
      this.on(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.onState(false);
      for (const p of this.pending.values()) p.reject(new Error("Connection lost. Reconnecting…"));
      this.pending.clear();
      if (!this.stopped) setTimeout(() => !this.stopped && this.open(), Math.min(8000, 400 * 2 ** this.retry++));
    };
    clearInterval(this.beat);
    this.beat = window.setInterval(() => this.send({ t: "ping" }), 25_000);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.beat);
    this.ws?.close();
  }
  send(m: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  private ask(k: string, m: object): Promise<any> {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Not connected."));
    return new Promise((resolve, reject) => {
      this.pending.set(k, { resolve, reject });
      this.send(m);
    });
  }
  command(match: string, command: object) {
    const key = `${this.run}-${++this.seq}`;
    return this.ask(key, { t: "cmd", match, key, command });
  }
  query(match: string, q: object) {
    const id = `q${++this.seq}`;
    return this.ask(id, { t: "query", match, id, q });
  }
}
