/**
 * 실시간 공유: 서버 종류와 무관한 동기화 로직 (`CloudSync`) + 설정·초대 링크.
 * 서버 연결은 `CloudBackend` 구현이 담당 (현재 `supabase.ts`).
 *
 * - 문서 = { rev, by, at, project(JSON 문자열) }. 공유 키(24자 무작위)를 아는 사람만 읽고 씀.
 * - 동시 수정 방지: 서버가 `rev = 현재 rev + 1`인 쓰기만 받음 → 거절되면 최신본을 받아 판단(받기/덮어쓰기).
 * - 실시간 신호는 "바뀌었음"만 알리고 내용은 다시 받아 옴 (신호가 빠져도 재연결·화면 복귀 때 다시 확인).
 * - 받은 데이터는 `parseProjectJson`(마이그레이션+검증)을 통과해야만 적용. 손상 데이터는 적용·덮어쓰기 모두 안 함.
 *
 * DOM 비의존: backend·타이머를 주입받아 테스트한다.
 */
import type { Project } from '../core/project';
import { parseProjectJson } from './storage';

/** 내용 지문: 저장 시각(updatedAt)처럼 자동으로 바뀌는 값은 제외 */
export function projectFingerprint(p: Project): string {
  const c = { ...p, info: { ...p.info, updatedAt: '' } };
  const s = JSON.stringify(c);
  // FNV-1a 32bit ×2 (충돌 확률을 낮추기 위해 길이도 포함)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x5bd1e995) >>> 0;
  }
  return `${s.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function browserKV(): KV | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export const CLOUD_KEY = 'homeplan3d:cloud';

export interface CloudConfig {
  /** Supabase 프로젝트 주소: https://<ref>.supabase.co */
  url: string;
  /** 공개 키 (publishable / anon). 사이트에 노출돼도 되는 키 */
  anon: string;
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

export interface CloudHistoryItem {
  rev: number;
  by: string;
  at: string;
}

export type CloudStatus = 'connecting' | 'live' | 'saving' | 'offline' | 'error';

/** 서버 오류 (HTTP 응답은 왔지만 실패) — 네트워크 끊김(TypeError 등)과 구분 */
export class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface CloudBackend {
  /** 현재 문서 (없으면 null) */
  get(): Promise<unknown>;
  /** rev = 현재+1 일 때만 저장. 아니면 ok:false + 서버의 현재 rev */
  put(doc: CloudDoc): Promise<{ ok: boolean; rev: number }>;
  /** 실시간 신호 구독. onSignal: 다른 기기가 바꿨을 수 있음 */
  subscribe(h: { onSignal(): void; onOpen(): void; onClose(): void }): void;
  /** 저장 성공 후 다른 기기에 알림 */
  announce(rev: number): void;
  close(): void;
  history?(): Promise<CloudHistoryItem[]>;
  getRev?(rev: number): Promise<unknown>;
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

export interface CloudTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  now: () => string;
  clientId: string;
}

export function normalizeProjectUrl(raw: string): string | null {
  const s = raw.trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname)) return null;
    return `https://${u.hostname}`;
  } catch {
    return null;
  }
}

/** 공개 키: 새 형식(sb_publishable_…) 또는 예전 anon JWT(eyJ…). 비밀 키(sb_secret_, service_role)는 거부 */
export function validAnonKey(k: string): boolean {
  const s = k.trim();
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(s)) return true;
  if (!/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(s)) return false;
  try {
    const payload = s.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(payload + '='.repeat((4 - (payload.length % 4)) % 4)));
    return json.role === 'anon';
  } catch {
    return false;
  }
}

export function validKey(k: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(k);
}

export function generateKey(rand: (n: number) => Uint8Array): string {
  const bytes = rand(24);
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = '';
  for (const b of bytes) s += abc[b & 63];
  return s;
}

/** 초대 링크: 주소창 #(서버로 전송되지 않음)에 프로젝트 주소·공개 키·공유 키를 담는다 */
export function makeInviteLink(base: string, c: Pick<CloudConfig, 'url' | 'anon' | 'key'>): string {
  const ref = new URL(c.url).hostname.split('.')[0];
  return `${base.split('#')[0]}#join=${ref}~${encodeURIComponent(c.anon)}~${c.key}`;
}

export function parseInvite(hashOrLink: string): Pick<CloudConfig, 'url' | 'anon' | 'key'> | null {
  const m = hashOrLink.match(/#?join=([a-z0-9-]+)~([^~&]+)~([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const url = normalizeProjectUrl(`https://${m[1]}.supabase.co`);
  const anon = decodeURIComponent(m[2]);
  return url && validAnonKey(anon) && validKey(m[3]) ? { url, anon, key: m[3] } : null;
}

/** 기본 공유 설정 (빌드 시 VITE_HOME_SHARE = "프로젝트ref~공개키~공유키", 초대 링크 #join= 뒷부분과 같은 형식). 없거나 잘못되면 null */
export function parseDefaultShare(v: string | undefined): Pick<CloudConfig, 'url' | 'anon' | 'key'> | null {
  const s = v?.trim();
  return s ? parseInvite(`join=${s}`) : null;
}

export function readCloudConfig(kv: { getItem(k: string): string | null } | null): CloudConfig | null {
  try {
    const raw = kv?.getItem(CLOUD_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CloudConfig;
    const url = typeof c?.url === 'string' ? normalizeProjectUrl(c.url) : null;
    if (!url || typeof c.anon !== 'string' || !validAnonKey(c.anon) || typeof c.key !== 'string' || !validKey(c.key)) return null;
    return { url, anon: c.anon, key: c.key, rev: Number.isFinite(c.rev) ? c.rev : 0, syncedFp: typeof c.syncedFp === 'string' ? c.syncedFp : '' };
  } catch {
    return null;
  }
}

export function parseDoc(v: unknown): { doc: CloudDoc; project: Project } | 'invalid' | null {
  if (v === null || v === undefined) return null;
  const d = v as CloudDoc;
  if (typeof d !== 'object' || typeof d.rev !== 'number' || typeof d.project !== 'string') return 'invalid';
  try {
    return { doc: d, project: parseProjectJson(d.project) };
  } catch {
    return 'invalid';
  }
}

function errorText(e: unknown): string {
  if (e instanceof CloudError) {
    if (e.status === 404) return '서버 설정(SQL)이 없습니다. supabase/setup.sql을 실행했는지 확인하세요';
    if (e.status === 401 || e.status === 403) return '접근이 거부되었습니다. 공개 키와 SQL 설정을 확인하세요';
    if (e.status >= 500) return 'Supabase 서버가 응답하지 않습니다 (프로젝트가 일시 정지되었을 수 있음)';
    return `공유 오류 (HTTP ${e.status})`;
  }
  return '';
}

export class CloudSync {
  private timer: unknown = null;
  private retryTimer: unknown = null;
  private pushing = false;
  private fetching = false;
  private refetchAgain = false;
  private pendingRemote: unknown = undefined;
  private resolving = false;
  private stopped = false;
  /** 서버 데이터가 손상됨: 덮어쓰지 않도록 업로드 중지 */
  private blocked = false;
  status: CloudStatus = 'connecting';

  constructor(
    public config: CloudConfig,
    private readonly host: CloudHost,
    readonly backend: CloudBackend,
    private readonly t: CloudTimers,
    private readonly debounceMs = 700,
  ) {}

  start(): void {
    this.stopped = false;
    this.setStatus('connecting');
    this.backend.subscribe({
      onSignal: () => void this.refresh(),
      onOpen: () => void this.refresh(),
      onClose: () => {
        if (!this.stopped && this.status !== 'error') this.setStatus('offline');
      },
    });
    void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    this.backend.close();
    if (this.timer) this.t.clearTimeout(this.timer);
    if (this.retryTimer) this.t.clearTimeout(this.retryTimer);
    this.timer = this.retryTimer = null;
  }

  /** 로컬 변경 알림 (App의 project/replace 이벤트) */
  notifyLocalChange(): void {
    if (this.stopped || this.blocked) return;
    if (this.timer) this.t.clearTimeout(this.timer);
    this.timer = this.t.setTimeout(() => {
      this.timer = null;
      void this.push();
    }, this.debounceMs);
  }

  /** 드래그가 끝났을 때 등: 미뤄 둔 원격 적용 처리 */
  flushPending(): void {
    if (this.pendingRemote !== undefined && !this.host.isBusy() && !this.resolving) {
      const v = this.pendingRemote;
      this.pendingRemote = undefined;
      void this.handleRemote(v);
    }
  }

  /** 서버의 최신 문서를 받아 반영 (실시간 신호·재연결·화면 복귀 시) */
  async refresh(): Promise<void> {
    if (this.stopped) return;
    if (this.fetching) {
      this.refetchAgain = true;
      return;
    }
    this.fetching = true;
    try {
      const value = await this.backend.get();
      if (this.status !== 'saving') this.setStatus('live');
      await this.handleRemote(value);
    } catch (e) {
      this.fail(e);
    } finally {
      this.fetching = false;
      if (this.refetchAgain) {
        this.refetchAgain = false;
        void this.refresh();
      }
    }
  }

  private fail(e: unknown): void {
    const msg = errorText(e);
    if (msg) this.setStatus('error', msg);
    else this.setStatus('offline');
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
      // 이미 아는 판 (내 업로드 포함)
      if (this.localDirty()) this.notifyLocalChange();
      return;
    }
    if (doc.by === this.t.clientId) {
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
      // 시작 보정이 적용됐다면 다시 올림 (멱등이므로 한 번만)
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
        this.resolving = false;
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
    if (this.pushing || this.host.isBusy() || this.resolving) {
      this.notifyLocalChange();
      return;
    }
    if (!force && !this.localDirty()) return;
    const p = this.host.getProject();
    const rev = this.config.rev + 1;
    const doc: CloudDoc = { rev, by: this.t.clientId, at: this.t.now(), project: JSON.stringify(p) };
    const fp = projectFingerprint(p);
    this.pushing = true;
    this.setStatus('saving');
    let conflict = false;
    try {
      const res = await this.backend.put(doc);
      if (res.ok) {
        this.config = { ...this.config, rev, syncedFp: fp };
        this.host.saveConfig(this.config);
        this.setStatus('live');
        this.backend.announce(rev);
      } else {
        conflict = true;
      }
    } catch (e) {
      this.fail(e);
      if (this.retryTimer) this.t.clearTimeout(this.retryTimer);
      this.retryTimer = this.t.setTimeout(() => {
        this.retryTimer = null;
        void this.push();
      }, 10_000);
      return;
    } finally {
      this.pushing = false;
    }
    if (conflict) {
      // 다른 기기가 먼저 씀 → 최신본 확인
      this.setStatus('live');
      await this.refresh();
    } else if (this.localDirty()) {
      // 올리는 사이 또 바뀜
      this.notifyLocalChange();
    }
  }
}
