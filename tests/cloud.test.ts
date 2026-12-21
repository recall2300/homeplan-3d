import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/project';
import {
  type CloudBackend,
  type CloudConfig,
  type CloudDoc,
  type CloudHost,
  CloudSync,
  generateKey,
  makeInviteLink,
  normalizeProjectUrl,
  parseInvite,
  parseDefaultShare,
  readCloudConfig,
  validAnonKey,
} from '../src/storage/cloud';
import { SupabaseBackend, type WebSocketLike } from '../src/storage/supabase';
import { loadDefault } from './helpers';

const URL0 = 'https://abcdefghijklmnop.supabase.co';
const ANON = 'sb_publishable_TestKey_1234567890';
const KEY = 'abcdefghijklmnopqrstuvwx';
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${b64({ role, ref: 'x' })}.sig_x`;

/** setup.sql 의 home_put(rev = 현재+1) 규칙을 흉내 내는 서버 + 실시간 신호 */
class FakeServer {
  doc: CloudDoc | null = null;
  history: CloudDoc[] = [];
  subs = new Set<{ onSignal(): void }>();
  offline = false;
  backend(): CloudBackend & { cut(): void } {
    let me: { onSignal(): void } | null = null;
    return {
      get: async () => {
        if (this.offline) throw new TypeError('network');
        return this.doc ? { ...this.doc } : null;
      },
      put: async (d) => {
        if (this.offline) throw new TypeError('network');
        const cur = this.doc?.rev ?? 0;
        if (d.rev !== cur + 1) return { ok: false, rev: cur };
        this.doc = { ...d };
        this.history.push({ ...d });
        return { ok: true, rev: d.rev };
      },
      subscribe: (h) => {
        me = h;
        this.subs.add(h);
        h.onOpen();
      },
      announce: () => {
        for (const s of this.subs) if (s !== me) s.onSignal();
      },
      close: () => {
        if (me) this.subs.delete(me);
      },
      cut: () => {
        if (me) this.subs.delete(me);
      },
    };
  }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

function client(server: FakeServer, id: string, project: Project, conflict: 'remote' | 'local' = 'remote') {
  const state = { project, applied: 0, conflicts: 0, config: null as CloudConfig | null, status: '', detail: '' };
  const host: CloudHost = {
    getProject: () => state.project,
    isBusy: () => false,
    applyRemote: (p) => {
      state.project = p;
      state.applied++;
    },
    resolveConflict: async () => {
      state.conflicts++;
      return conflict;
    },
    onStatus: (s, d) => {
      state.status = s;
      state.detail = d ?? '';
    },
    saveConfig: (c) => (state.config = c),
  };
  const timers: (() => void)[] = [];
  const backend = server.backend();
  const sync = new CloudSync({ url: URL0, anon: ANON, key: KEY, rev: 0, syncedFp: '' }, host, backend, {
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => undefined,
    now: () => '2026-12-14T00:00:00Z',
    clientId: id,
  });
  const runTimers = async () => {
    await flush();
    for (let n = 0; timers.length && n < 20; n++) {
      timers.shift()!();
      await flush();
    }
  };
  const rename = (name: string) => {
    state.project = { ...state.project, info: { ...state.project.info, name } };
    sync.notifyLocalChange();
  };
  return { state, sync, backend, runTimers, rename };
}

describe('실시간 공유: 설정·초대 링크', () => {
  it('주소·공개 키 검사 (비밀 키 거부)', () => {
    expect(normalizeProjectUrl(`${URL0}/rest/v1/`)).toBe(URL0);
    expect(normalizeProjectUrl('http://abc.supabase.co')).toBeNull();
    expect(normalizeProjectUrl('https://evil.example.com')).toBeNull();
    expect(validAnonKey(ANON)).toBe(true);
    expect(validAnonKey(jwt('anon'))).toBe(true);
    expect(validAnonKey(jwt('service_role'))).toBe(false);
    expect(validAnonKey('sb_secret_abcdefghijklmnop')).toBe(false);
  });

  it('초대 링크 왕복, 손상된 링크·설정은 무시', () => {
    const link = makeInviteLink('https://a.github.io/homeplan-3d/#old', { url: URL0, anon: ANON, key: KEY });
    expect(link.startsWith('https://a.github.io/homeplan-3d/#join=abcdefghijklmnop~')).toBe(true);
    expect(parseInvite(new URL(link).hash)).toEqual({ url: URL0, anon: ANON, key: KEY });
    expect(parseInvite(makeInviteLink('x', { url: URL0, anon: jwt('anon'), key: KEY }))?.anon).toBe(jwt('anon'));
    expect(parseInvite('#join=abc~sb_secret_xxxxxxxxxxxx~abcdefghijklmnopqrstuvwx')).toBeNull();
    expect(parseInvite('#join=abc~' + ANON + '~short')).toBeNull();
    expect(generateKey((n) => new Uint8Array(n).map((_, i) => i * 37))).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(readCloudConfig({ getItem: () => JSON.stringify({ url: URL0, anon: ANON, key: KEY, rev: 3, syncedFp: 'x' }) })?.rev).toBe(3);
    expect(readCloudConfig({ getItem: () => '{"url":"https://bad.com","key":"k"}' })).toBeNull();
    expect(readCloudConfig({ getItem: () => '' })).toBeNull();
    expect(parseDefaultShare(`abcdefghijklmnop~${ANON}~${KEY}`)).toEqual({ url: URL0, anon: ANON, key: KEY });
    expect(parseDefaultShare(undefined)).toBeNull();
    expect(parseDefaultShare('  ')).toBeNull();
    expect(parseDefaultShare('garbage')).toBeNull();
  });
});

describe('실시간 공유: 동기화 (CloudSync)', () => {
  it('서버가 비어 있으면 지금 도면을 올리고, 다른 기기가 참여하면 그 도면을 받음', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    expect(server.doc?.rev).toBe(1);
    expect(a.state.config?.rev).toBe(1);

    const other = loadDefault();
    other.info.name = '다른 기기';
    const b = client(server, 'B', other);
    b.sync.start();
    await b.runTimers();
    expect(b.state.applied).toBe(1);
    expect(b.state.project.info.name).toBe(a.state.project.info.name);
    expect(b.state.conflicts).toBe(0);
  });

  it('한쪽에서 고치면 신호를 받은 다른 쪽에 반영, 내 업로드는 다시 적용하지 않음', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    const b = client(server, 'B', loadDefault());
    b.sync.start();
    await b.runTimers();

    a.rename('고친 이름');
    await a.runTimers();
    await b.runTimers();
    expect(server.doc?.rev).toBe(2);
    expect(b.state.project.info.name).toBe('고친 이름');
    expect(a.state.applied).toBe(0);
    expect(b.state.conflicts).toBe(0);
    expect(server.history.map((d) => d.rev)).toEqual([1, 2]);
  });

  it('동시에 고치면 늦게 올린 쪽이 거절되고 선택을 물음 (덮어쓰기 → 새 판)', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    const b = client(server, 'B', loadDefault(), 'local');
    b.sync.start();
    await b.runTimers();
    b.backend.cut(); // B는 A의 신호를 못 받음

    a.rename('A 변경');
    await a.runTimers();
    b.rename('B 변경');
    await b.runTimers();
    expect(b.state.conflicts).toBe(1);
    expect(server.doc?.rev).toBe(3);
    await a.runTimers();
    expect(a.state.project.info.name).toBe('B 변경');
  });

  it('동시에 고쳤을 때 받기를 고르면 다른 기기 도면으로 바뀜', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    const b = client(server, 'B', loadDefault(), 'remote');
    b.sync.start();
    await b.runTimers();
    b.backend.cut();
    a.rename('A 변경');
    await a.runTimers();
    b.rename('B 변경');
    await b.runTimers();
    expect(b.state.conflicts).toBe(1);
    expect(b.state.project.info.name).toBe('A 변경');
    expect(server.doc?.rev).toBe(2);
  });

  it('인터넷이 끊기면 오프라인 표시 후 다시 연결되면 올림', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    server.offline = true;
    a.state.project = { ...a.state.project, info: { ...a.state.project.info, name: '오프라인 변경' } };
    a.sync.notifyLocalChange();
    await flush();
    // 디바운스 타이머 1회 실행 → 실패 → 재시도 타이머 예약
    await a.runTimers();
    expect(a.state.status).toBe('offline');
    server.offline = false;
    a.sync.notifyLocalChange();
    await a.runTimers();
    expect(server.doc?.rev).toBe(2);
    expect(a.state.status).toBe('live');
  });

  it('손상된 서버 데이터는 적용하지 않고 덮어쓰지도 않음', async () => {
    const server = new FakeServer();
    server.doc = { rev: 5, by: 'X', at: '', project: '{ broken' };
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    await a.runTimers();
    expect(a.state.status).toBe('error');
    a.rename('변경');
    await a.runTimers();
    expect(server.doc.project).toBe('{ broken');
    expect(a.state.applied).toBe(0);
  });
});

describe('Supabase 연결 (SDK 없이)', () => {
  it('RPC 호출 형식과 실시간 채널 참여·신호', async () => {
    const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
    const sockets: FakeWS[] = [];
    class FakeWS implements WebSocketLike {
      onopen: ((e: unknown) => void) | null = null;
      onclose: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      readyState = 1;
      sent: { topic: string; event: string; payload: { event?: string; payload?: unknown }; ref: string }[] = [];
      constructor(readonly url: string) {}
      send(d: string) {
        this.sent.push(JSON.parse(d));
      }
      close() {
        this.readyState = 3;
      }
    }
    const be = new SupabaseBackend(
      { url: URL0, anon: ANON, key: KEY },
      {
        fetch: async (url, init) => {
          calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
          const out = url.endsWith('home_put') ? { ok: true, rev: 1 } : null;
          return { ok: true, status: 200, text: async () => JSON.stringify(out) };
        },
        webSocket: (url) => {
          const w = new FakeWS(url);
          sockets.push(w);
          return w;
        },
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        setInterval: () => 0,
        clearInterval: () => undefined,
      },
    );
    expect(await be.get()).toBeNull();
    expect(await be.put({ rev: 1, by: 'A', at: '', project: '{}' })).toEqual({ ok: true, rev: 1 });
    expect(calls[0].url).toBe(`${URL0}/rest/v1/rpc/home_get`);
    expect(calls[0].body).toEqual({ p_key: KEY });
    expect(calls[0].headers.apikey).toBe(ANON);
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(calls[1].body).toEqual({ p_key: KEY, p_rev: 1, p_by: 'A', p_project: '{}' });

    let opened = 0;
    let signals = 0;
    be.subscribe({ onOpen: () => opened++, onSignal: () => signals++, onClose: () => undefined });
    const ws = sockets[0];
    expect(ws.url).toBe(`wss://abcdefghijklmnop.supabase.co/realtime/v1/websocket?apikey=${ANON}&vsn=1.0.0`);
    ws.onopen!({});
    const join = ws.sent[0];
    expect(join.event).toBe('phx_join');
    expect(join.topic).toBe(`realtime:home:${KEY}`);
    ws.onmessage!({ data: JSON.stringify({ topic: join.topic, event: 'phx_reply', payload: { status: 'ok' }, ref: join.ref }) });
    expect(opened).toBe(1);
    be.announce(2);
    expect(ws.sent[1]).toMatchObject({ event: 'broadcast', payload: { event: 'rev', payload: { rev: 2 } } });
    ws.onmessage!({ data: JSON.stringify({ topic: join.topic, event: 'broadcast', payload: { type: 'broadcast', event: 'rev', payload: { rev: 3 } } }) });
    expect(signals).toBe(1);
  });

  it('서버 오류는 원인별 안내 (SQL 없음 404 등)', async () => {
    const server404 = new SupabaseBackend(
      { url: URL0, anon: ANON, key: KEY },
      {
        fetch: async () => ({ ok: false, status: 404, text: async () => '{"message":"function not found"}' }),
        webSocket: () => ({}) as WebSocketLike,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        setInterval: () => 0,
        clearInterval: () => undefined,
      },
    );
    const state = { status: '', detail: '' };
    const sync = new CloudSync(
      { url: URL0, anon: ANON, key: KEY, rev: 0, syncedFp: '' },
      {
        getProject: () => loadDefault(),
        isBusy: () => false,
        applyRemote: () => undefined,
        resolveConflict: async () => 'remote',
        onStatus: (s, d) => Object.assign(state, { status: s, detail: d ?? '' }),
        saveConfig: () => undefined,
      },
      server404,
      { setTimeout: () => 0, clearTimeout: () => undefined, now: () => '', clientId: 'A' },
    );
    await sync.refresh();
    expect(state.status).toBe('error');
    expect(state.detail).toContain('SQL');
  });
});
