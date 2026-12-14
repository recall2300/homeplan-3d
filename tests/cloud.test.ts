import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/project';
import {
  type CloudConfig,
  type CloudDeps,
  type CloudHost,
  CloudSync,
  type EventSourceLike,
  generateKey,
  makeInviteLink,
  normalizeDbUrl,
  parseInvite,
  readCloudConfig,
} from '../src/storage/cloud';
import { loadDefault } from './helpers';

const URL0 = 'https://home-test-default-rtdb.asia-southeast1.firebasedatabase.app';
const KEY = 'abcdefghijklmnopqrstuvwx';

/** Firebase 규칙(rev = 이전+1)을 흉내 내는 가짜 서버 */
class FakeServer {
  doc: unknown = null;
  streams: FakeES[] = [];
  fetch: CloudDeps['fetch'] = async (_url, init) => {
    if (init?.method === 'PUT') {
      const next = JSON.parse(init.body!);
      const cur = this.doc as { rev: number } | null;
      const okRev = cur ? next.rev === cur.rev + 1 : next.rev === 1;
      if (!okRev) return { ok: false, status: 401, text: async () => '{"error":"Permission denied"}' };
      this.doc = next;
      for (const s of this.streams) s.emit('put', { path: '/', data: next });
      return { ok: true, status: 200, text: async () => init.body! };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(this.doc) };
  };
}

class FakeES implements EventSourceLike {
  onerror: ((e: unknown) => void) | null = null;
  onopen: ((e: unknown) => void) | null = null;
  private fns = new Map<string, ((e: { data?: string }) => void)[]>();
  addEventListener(t: string, fn: (e: { data?: string }) => void) {
    this.fns.set(t, [...(this.fns.get(t) ?? []), fn]);
  }
  emit(t: string, data: unknown) {
    for (const f of this.fns.get(t) ?? []) f({ data: JSON.stringify(data) });
  }
  close() {}
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function client(server: FakeServer, id: string, project: Project, conflict: 'remote' | 'local' = 'remote') {
  const state = { project, applied: 0, conflicts: 0, config: null as CloudConfig | null, status: '' };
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
    onStatus: (s) => (state.status = s),
    saveConfig: (c) => (state.config = c),
  };
  const timers: (() => void)[] = [];
  const deps: CloudDeps = {
    fetch: server.fetch,
    eventSource: () => {
      const es = new FakeES();
      server.streams.push(es);
      return es;
    },
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => undefined,
    now: () => '2026-12-14T00:00:00Z',
    clientId: id,
  };
  const sync = new CloudSync({ url: URL0, key: KEY, rev: 0, syncedFp: '' }, host, deps, 0);
  const es = () => server.streams[server.streams.length - 1];
  /** 디바운스 타이머 실행 */
  const runTimers = async () => {
    while (timers.length) timers.shift()!();
    await tick();
    await tick();
  };
  return { state, sync, es, runTimers };
}

describe('실시간 공유 (Firebase REST)', () => {
  it('주소·키·초대 링크 검사', () => {
    expect(normalizeDbUrl(`${URL0}/`)).toBe(URL0);
    expect(normalizeDbUrl('http://x.firebaseio.com')).toBeNull();
    expect(normalizeDbUrl('https://evil.example.com')).toBeNull();
    const link = makeInviteLink('https://a.github.io/homeplan-3d/#old', URL0, KEY);
    expect(link.startsWith('https://a.github.io/homeplan-3d/#join=')).toBe(true);
    expect(parseInvite(new URL(link).hash)).toEqual({ url: URL0, key: KEY });
    expect(parseInvite('#join=abc~short')).toBeNull();
    const k = generateKey((n) => new Uint8Array(n).map((_, i) => i * 37));
    expect(k).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(readCloudConfig({ getItem: () => JSON.stringify({ url: URL0, key: KEY, rev: 3, syncedFp: 'x' }) })?.rev).toBe(3);
    expect(readCloudConfig({ getItem: () => '{"url":"https://bad.com","key":"k"}' })).toBeNull();
  });

  it('서버가 비어 있으면 지금 도면을 올리고, 다른 기기가 참여하면 그 도면을 받음', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    a.es().emit('put', { path: '/', data: null });
    await tick();
    await tick();
    expect((server.doc as { rev: number }).rev).toBe(1);
    expect(a.state.config?.rev).toBe(1);

    const other = loadDefault();
    other.info.name = '다른 기기';
    const b = client(server, 'B', other);
    b.sync.start();
    b.es().emit('put', { path: '/', data: server.doc });
    await tick();
    expect(b.state.applied).toBe(1);
    expect(b.state.project.info.name).toBe(a.state.project.info.name);
    expect(b.state.conflicts).toBe(0);
  });

  it('한쪽에서 고치면 다른 쪽에 실시간 반영, 내 업로드 메아리는 무시', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    a.es().emit('put', { path: '/', data: null });
    await tick();
    const b = client(server, 'B', loadDefault());
    b.sync.start();
    b.es().emit('put', { path: '/', data: server.doc });
    await tick();

    a.state.project = { ...a.state.project, info: { ...a.state.project.info, name: '고친 이름' } };
    a.sync.notifyLocalChange();
    await a.runTimers();
    expect((server.doc as { rev: number }).rev).toBe(2);
    expect(b.state.project.info.name).toBe('고친 이름');
    expect(a.state.applied).toBe(0);
    expect(b.state.conflicts).toBe(0);
  });

  it('동시에 고치면 늦게 올린 쪽이 거절되고 선택(받기/덮어쓰기)을 물음', async () => {
    const server = new FakeServer();
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    a.es().emit('put', { path: '/', data: null });
    await tick();
    const b = client(server, 'B', loadDefault(), 'local');
    b.sync.start();
    b.es().emit('put', { path: '/', data: server.doc });
    await tick();
    // B의 스트림을 끊어 A의 변경을 못 받은 상태로 만든다
    server.streams = server.streams.filter((s) => s !== b.es());

    a.state.project = { ...a.state.project, info: { ...a.state.project.info, name: 'A 변경' } };
    a.sync.notifyLocalChange();
    await a.runTimers();
    b.state.project = { ...b.state.project, info: { ...b.state.project.info, name: 'B 변경' } };
    b.sync.notifyLocalChange();
    await b.runTimers();
    expect(b.state.conflicts).toBe(1);
    // B가 '내 것으로 덮어쓰기' 선택 → rev 3으로 저장
    expect((server.doc as { rev: number }).rev).toBe(3);
    expect(a.state.project.info.name).toBe('B 변경');
  });

  it('손상된 서버 데이터는 적용하지 않고 덮어쓰지도 않음', async () => {
    const server = new FakeServer();
    server.doc = { rev: 5, by: 'X', at: '', project: '{ broken' };
    const a = client(server, 'A', loadDefault());
    a.sync.start();
    a.es().emit('put', { path: '/', data: server.doc });
    await tick();
    expect(a.state.status).toBe('error');
    a.sync.notifyLocalChange();
    await a.runTimers();
    expect((server.doc as { project: string }).project).toBe('{ broken');
  });
});
