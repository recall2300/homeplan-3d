/**
 * 실시간 공유 (Firebase Realtime Database, SDK 없이 REST + SSE).
 *
 * - 문서 위치: `{dbUrl}/homes/{key}.json` = { rev, by, at, project(JSON 문자열) }
 *   project를 문자열로 두는 이유: Firebase는 빈 배열·null을 지우고 키에 '.' 등을 못 쓰므로 원본을 그대로 보존.
 * - 공유 키(24자 무작위)를 아는 사람만 읽고 쓸 수 있다 (`firebase/database.rules.json`: 목록 조회 금지).
 * - 동시 수정 방지: 규칙이 `rev = 이전 rev + 1`인 쓰기만 허용 → 누가 먼저 썼으면 거절(401/412) → 최신본을 받아 판단.
 * - 받은 데이터는 `parseProjectJson`(마이그레이션+검증)을 통과해야만 적용. 손상 데이터는 적용·덮어쓰기 모두 안 함.
 *
 * DOM 비의존: fetch·EventSource·타이머를 주입받아 테스트한다.
 */
import type { Project } from '../core/project';
import { projectFingerprint } from './shared';
import { parseProjectJson } from './storage';

export const CLOUD_KEY = 'homeplan3d:cloud';

export interface CloudConfig {
  /** 예: https://my-home-default-rtdb.asia-southeast1.firebasedatabase.app */
  url: string;
  /** 공유 키 (20자 이상) */
  key: string;
  /** 마지막으로 서버와 맞춘 판 번호 */
  rev: number;
  /** 마지막으로 서버와 맞춘 내용 지문 (이후 로컬이 다르면 = 아직 안 올린 변경) */
  syncedFp: string;
}

export interface CloudDoc {
  rev: number;
  by: string;
  at: string;
  project: string;
}

export type CloudStatus = 'connecting' | 'live' | 'saving' | 'offline' | 'error';

export interface EventSourceLike {
  addEventListener(type: string, fn: (e: { data?: string }) => void): void;
  close(): void;
  onerror: ((e: unknown) => void) | null;
  onopen: ((e: unknown) => void) | null;
}

export interface CloudHost {
  getProject(): Project;
  /** 드래그 중 등: 원격 적용·업로드를 미룸 */
  isBusy(): boolean;
  /** 원격 도면 적용 (실행 취소 기록 초기화) */
  applyRemote(p: Project): void;
  /** 내 변경과 원격 변경이 겹침 → 'remote'(받기) | 'local'(내 것으로 덮어쓰기) */
  resolveConflict(remote: Project, remoteAt: string): Promise<'remote' | 'local'>;
  /** 비교용: 시작 시 자동 보정을 적용한 사본 (보정만 다르면 충돌로 보지 않음) */
  normalize?(p: Project): Project;
  onStatus(s: CloudStatus, detail?: string): void;
  saveConfig(c: CloudConfig): void;
}

export interface CloudDeps {
  fetch: (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
  eventSource: (url: string) => EventSourceLike;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  now: () => string;
  clientId: string;
}

export function normalizeDbUrl(raw: string): string | null {
  const s = raw.trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    if (!/(\.firebaseio\.com|\.firebasedatabase\.app)$/.test(u.hostname)) return null;
    return `${u.protocol}//${u.hostname}`;
  } catch {
    return null;
  }
}

export function validKey(k: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(k);
}

export function generateKey(rand: (n: number) => Uint8Array): string {
  const bytes = rand(18);
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = '';
  for (const b of bytes) s += abc[b & 63];
  for (let i = 0; i < 6; i++) s += abc[bytes[i] >> 2];
  return s;
}

/** 초대 링크: 주소창 #(서버로 전송되지 않음)에 DB 주소와 키를 담는다 */
export function makeInviteLink(base: string, url: string, key: string): string {
  return `${base.split('#')[0]}#join=${encodeURIComponent(url)}~${key}`;
}

export function parseInvite(hashOrLink: string): { url: string; key: string } | null {
  const m = hashOrLink.match(/#?join=([^~&]+)~([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const url = normalizeDbUrl(decodeURIComponent(m[1]));
  return url && validKey(m[2]) ? { url, key: m[2] } : null;
}

export function readCloudConfig(kv: { getItem(k: string): string | null } | null): CloudConfig | null {
  try {
    const raw = kv?.getItem(CLOUD_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CloudConfig;
    const url = typeof c?.url === 'string' ? normalizeDbUrl(c.url) : null;
    if (!url || typeof c.key !== 'string' || !validKey(c.key)) return null;
    return { url, key: c.key, rev: Number.isFinite(c.rev) ? c.rev : 0, syncedFp: typeof c.syncedFp === 'string' ? c.syncedFp : '' };
  } catch {
    return null;
  }
}

function parseDoc(v: unknown): { doc: CloudDoc; project: Project } | 'invalid' | null {
  if (v === null || v === undefined) return null;
  const d = v as CloudDoc;
  if (typeof d !== 'object' || typeof d.rev !== 'number' || typeof d.project !== 'string') return 'invalid';
  try {
    return { doc: d, project: parseProjectJson(d.project) };
  } catch {
    return 'invalid';
  }
}

export class CloudSync {
  private es: EventSourceLike | null = null;
  private timer: unknown = null;
  private retryTimer: unknown = null;
  private pushing = false;
  private pendingRemote: unknown = undefined;
  private resolving = false;
  private stopped = false;
  /** 서버 데이터가 손상됨: 덮어쓰지 않도록 업로드 중지 */
  private blocked = false;
  status: CloudStatus = 'connecting';

  constructor(
    public config: CloudConfig,
    private readonly host: CloudHost,
    private readonly deps: CloudDeps,
    private readonly debounceMs = 700,
  ) {}

  get docUrl(): string {
    return `${this.config.url}/homes/${this.config.key}.json`;
  }

  start(): void {
    this.stopped = false;
    this.setStatus('connecting');
    const es = this.deps.eventSource(this.docUrl);
    this.es = es;
    es.onopen = () => {
      if (this.status === 'offline' || this.status === 'connecting') this.setStatus('live');
    };
    es.onerror = () => {
      // EventSource가 스스로 다시 연결함
      if (!this.stopped) this.setStatus('offline');
    };
    es.addEventListener('put', (e) => this.onEvent(e.data));
    es.addEventListener('patch', () => void this.refetch());
    es.addEventListener('cancel', () => this.setStatus('error', '접근이 거부되었습니다. Firebase 규칙을 확인하세요'));
  }

  stop(): void {
    this.stopped = true;
    this.es?.close();
    this.es = null;
    if (this.timer) this.deps.clearTimeout(this.timer);
    if (this.retryTimer) this.deps.clearTimeout(this.retryTimer);
    this.timer = this.retryTimer = null;
  }

  /** 로컬 변경 알림 (App의 project/replace 이벤트) */
  notifyLocalChange(): void {
    if (this.stopped || this.blocked) return;
    if (this.timer) this.deps.clearTimeout(this.timer);
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      void this.push();
    }, this.debounceMs);
  }

  /** 드래그가 끝났을 때 등: 미뤄 둔 원격 적용 처리 */
  flushPending(): void {
    if (this.pendingRemote !== undefined && !this.host.isBusy()) {
      const v = this.pendingRemote;
      this.pendingRemote = undefined;
      void this.handleRemote(v);
    }
  }

  private setStatus(s: CloudStatus, detail?: string): void {
    this.status = s;
    this.host.onStatus(s, detail);
  }

  private localDirty(): boolean {
    return projectFingerprint(this.host.getProject()) !== this.config.syncedFp;
  }

  private markSynced(rev: number, p: Project): void {
    this.config = { ...this.config, rev, syncedFp: projectFingerprint(p) };
    this.host.saveConfig(this.config);
  }

  private onEvent(raw: string | undefined): void {
    if (!raw) return;
    let msg: { path?: string; data?: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (this.status !== 'saving') this.setStatus('live');
    if (msg.path === '/') void this.handleRemote(msg.data);
    else void this.refetch();
  }

  private async refetch(): Promise<void> {
    try {
      const res = await this.deps.fetch(this.docUrl);
      if (res.ok) await this.handleRemote(JSON.parse(await res.text()));
    } catch {
      this.setStatus('offline');
    }
  }

  /** 서버 문서를 받았을 때 */
  async handleRemote(value: unknown): Promise<void> {
    if (this.stopped) return;
    if (this.host.isBusy() || this.resolving) {
      this.pendingRemote = value;
      return;
    }
    const parsed = parseDoc(value);
    if (parsed === 'invalid') {
      this.blocked = true;
      this.setStatus('error', '공유 데이터가 손상되어 읽을 수 없습니다 (덮어쓰지 않음)');
      return;
    }
    this.blocked = false;
    if (parsed === null) {
      // 비어 있음: 처음 공유 → 지금 도면을 올림
      this.config = { ...this.config, rev: 0 };
      await this.push(true);
      return;
    }
    const { doc, project } = parsed;
    if (doc.rev <= this.config.rev) {
      // 내가 이미 아는 판 (내 업로드의 메아리 포함)
      if (this.localDirty()) this.notifyLocalChange();
      return;
    }
    if (doc.by === this.deps.clientId) {
      this.markSynced(doc.rev, project);
      return;
    }
    const local = this.host.getProject();
    if (projectFingerprint(project) === projectFingerprint(local)) {
      this.markSynced(doc.rev, local);
      return;
    }
    // 처음 참여(syncedFp 없음)·안 올린 변경 없음·보정만 다름 → 그냥 받음
    if (!this.config.syncedFp || !this.localDirty() || this.sameAfterNormalize(project, local)) {
      this.host.applyRemote(project);
      this.markSynced(doc.rev, project);
      // 보정이 적용됐다면 다시 올림 (멱등이므로 한 번만)
      if (this.localDirty()) this.notifyLocalChange();
      return;
    }
    // 양쪽 모두 바뀜
    this.resolving = true;
    try {
      const choice = await this.host.resolveConflict(project, doc.at);
      if (choice === 'remote') {
        this.host.applyRemote(project);
        this.markSynced(doc.rev, project);
      } else {
        this.config = { ...this.config, rev: doc.rev };
        await this.push(true);
      }
    } finally {
      this.resolving = false;
    }
    this.flushPending();
  }

  private sameAfterNormalize(remote: Project, local: Project): boolean {
    if (!this.host.normalize) return false;
    return projectFingerprint(this.host.normalize(remote)) === projectFingerprint(local);
  }

  /** 지금 도면을 서버에 올림 (rev+1). 누가 먼저 썼으면 최신본을 받아 handleRemote로 */
  async push(force = false): Promise<void> {
    if (this.stopped || this.blocked) return;
    if (this.pushing) {
      this.notifyLocalChange();
      return;
    }
    if (this.host.isBusy()) {
      this.notifyLocalChange();
      return;
    }
    if (!force && !this.localDirty()) return;
    const p = this.host.getProject();
    const rev = this.config.rev + 1;
    const doc: CloudDoc = { rev, by: this.deps.clientId, at: this.deps.now(), project: JSON.stringify(p) };
    const fp = projectFingerprint(p);
    this.pushing = true;
    this.setStatus('saving');
    try {
      const res = await this.deps.fetch(this.docUrl, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });
      if (res.ok) {
        // 올리는 사이 또 바뀌었으면 다음 업로드로
        this.config = { ...this.config, rev, syncedFp: fp };
        this.host.saveConfig(this.config);
        this.setStatus('live');
        if (this.localDirty()) this.notifyLocalChange();
      } else if (res.status === 401 || res.status === 403 || res.status === 412) {
        // 판 번호가 맞지 않음(다른 기기가 먼저 씀) 또는 규칙 거부 → 최신본 확인
        const cur = await this.deps.fetch(this.docUrl);
        if (!cur.ok) throw new Error(`HTTP ${cur.status}`);
        const value = JSON.parse(await cur.text());
        const parsed = parseDoc(value);
        if (parsed && parsed !== 'invalid' && parsed.doc.rev + 1 === rev && parsed.doc.by !== this.deps.clientId) {
          // 판 번호는 맞는데 거부 → 규칙(권한) 문제
          this.setStatus('error', '저장이 거부되었습니다. Firebase 규칙을 확인하세요');
          return;
        }
        this.setStatus('live');
        this.pushing = false;
        await this.handleRemote(value);
        return;
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch {
      this.setStatus('offline');
      if (this.retryTimer) this.deps.clearTimeout(this.retryTimer);
      this.retryTimer = this.deps.setTimeout(() => {
        this.retryTimer = null;
        void this.push();
      }, 10_000);
    } finally {
      this.pushing = false;
    }
  }
}
