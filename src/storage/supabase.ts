/**
 * Supabase 연결 (SDK 없이): REST(PostgREST RPC) + Realtime(Phoenix 채널, WebSocket broadcast).
 *
 * 서버 쪽은 `supabase/setup.sql`:
 *  - 표 `homes`·`home_history`는 공개 키로 직접 접근 불가(RLS, 권한 회수)
 *  - 함수 `home_get(key)`, `home_put(key, rev, by, project)`(rev 검사), `home_history_list`, `home_history_get`만 공개
 *  → 공유 키를 아는 사람만 읽고 쓸 수 있음 (목록 조회 불가)
 * 실시간은 채널 `home:<키>`에 "rev가 바뀜"만 broadcast하고, 받은 쪽이 home_get으로 내용을 가져온다.
 */
import { type CloudBackend, type CloudConfig, CloudError, type CloudHistoryItem } from './cloud';

export interface WebSocketLike {
  onopen: ((e: unknown) => void) | null;
  onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
  readonly readyState: number;
}

export interface SupabaseDeps {
  fetch: (url: string, init: { method: string; body: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
  webSocket: (url: string) => WebSocketLike;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (t: unknown) => void;
}

const OPEN = 1;

export function supabaseHeaders(anon: string): Record<string, string> {
  const h: Record<string, string> = { apikey: anon, 'Content-Type': 'application/json' };
  // 예전 anon 키(JWT)는 Authorization에도 넣어야 함. 새 publishable 키는 apikey만
  if (anon.startsWith('eyJ')) h.Authorization = `Bearer ${anon}`;
  return h;
}

export class SupabaseBackend implements CloudBackend {
  private ws: WebSocketLike | null = null;
  private ref = 0;
  private joinRef = '';
  private joined = false;
  private heartbeat: unknown = null;
  private reconnectTimer: unknown = null;
  private backoff = 1000;
  private closed = false;
  private handlers: { onSignal(): void; onOpen(): void; onClose(): void } | null = null;

  constructor(
    private readonly c: Pick<CloudConfig, 'url' | 'anon' | 'key'>,
    private readonly d: SupabaseDeps,
  ) {}

  get topic(): string {
    return `realtime:home:${this.c.key}`;
  }

  private async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const res = await this.d.fetch(`${this.c.url}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args), headers: supabaseHeaders(this.c.anon) });
    const text = await res.text();
    if (!res.ok) throw new CloudError(text.slice(0, 200), res.status);
    return text ? JSON.parse(text) : null;
  }

  async get(): Promise<unknown> {
    return this.rpc('home_get', { p_key: this.c.key });
  }

  async put(doc: { rev: number; by: string; at: string; project: string }): Promise<{ ok: boolean; rev: number }> {
    const r = (await this.rpc('home_put', { p_key: this.c.key, p_rev: doc.rev, p_by: doc.by, p_project: doc.project })) as { ok?: boolean; rev?: number } | null;
    return { ok: !!r?.ok, rev: Number(r?.rev ?? 0) };
  }

  async history(): Promise<CloudHistoryItem[]> {
    const r = await this.rpc('home_history_list', { p_key: this.c.key });
    return Array.isArray(r) ? (r as CloudHistoryItem[]) : [];
  }

  async getRev(rev: number): Promise<unknown> {
    return this.rpc('home_history_get', { p_key: this.c.key, p_rev: rev });
  }

  subscribe(h: { onSignal(): void; onOpen(): void; onClose(): void }): void {
    this.handlers = h;
    this.closed = false;
    this.connect();
  }

  announce(rev: number): void {
    if (!this.joined) return;
    this.send(this.topic, 'broadcast', { type: 'broadcast', event: 'rev', payload: { rev } });
  }

  close(): void {
    this.closed = true;
    this.handlers = null;
    this.stopTimers();
    try {
      this.ws?.close();
    } catch {
      /* 무시 */
    }
    this.ws = null;
  }

  private stopTimers(): void {
    if (this.heartbeat) this.d.clearInterval(this.heartbeat);
    if (this.reconnectTimer) this.d.clearTimeout(this.reconnectTimer);
    this.heartbeat = this.reconnectTimer = null;
  }

  private send(topic: string, event: string, payload: unknown, joinRef: string | null = this.joinRef || null): void {
    if (!this.ws || this.ws.readyState !== OPEN) return;
    this.ref++;
    this.ws.send(JSON.stringify({ topic, event, payload, ref: String(this.ref), join_ref: joinRef }));
  }

  private connect(): void {
    if (this.closed) return;
    const host = this.c.url.replace(/^https:/, 'wss:');
    const ws = this.d.webSocket(`${host}/realtime/v1/websocket?apikey=${encodeURIComponent(this.c.anon)}&vsn=1.0.0`);
    this.ws = ws;
    this.joined = false;
    ws.onopen = () => {
      this.ref++;
      this.joinRef = String(this.ref);
      ws.send(
        JSON.stringify({
          topic: this.topic,
          event: 'phx_join',
          payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, postgres_changes: [], private: false } },
          ref: this.joinRef,
          join_ref: this.joinRef,
        }),
      );
      this.heartbeat = this.d.setInterval(() => this.send('phoenix', 'heartbeat', {}, null), 25_000);
    };
    ws.onmessage = (e) => {
      let m: { topic?: string; event?: string; payload?: { status?: string; event?: string }; ref?: string };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.topic !== this.topic) return;
      if (m.event === 'phx_reply' && m.ref === this.joinRef) {
        if (m.payload?.status === 'ok') {
          this.joined = true;
          this.backoff = 1000;
          this.handlers?.onOpen();
        }
      } else if (m.event === 'broadcast' && m.payload?.event === 'rev') {
        this.handlers?.onSignal();
      } else if (m.event === 'phx_error' || m.event === 'phx_close') {
        try {
          ws.close();
        } catch {
          /* 무시 */
        }
      }
    };
    ws.onerror = () => undefined;
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.joined = false;
      this.stopTimers();
      if (this.closed) return;
      this.handlers?.onClose();
      this.reconnectTimer = this.d.setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
  }
}
