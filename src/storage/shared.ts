/**
 * 배포용 공유본: 정적 파일 `shared/project.json` (public/shared/project.json).
 *
 * 보는 사람은 접속할 때마다 최신 공유본으로 열린다.
 * - 이 브라우저에서 공유본을 고치지 않았다면 → 새 공유본으로 조용히 교체
 * - 고쳤다면 → 새 공유본이 나왔을 때 한 번만 물어본다 (자동 덮어쓰기 금지)
 * 판단 로직(`decideShared`)은 DOM 비의존 순수 함수.
 */
import type { Project } from '../core/project';
import { parseProjectJson } from './storage';

export const SHARED_PATH = './shared/project.json';
export const SHARED_META_KEY = 'homeplan3d:shared';

export async function fetchSharedProject(timeoutMs = 5000): Promise<Project | null> {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(SHARED_PATH, { cache: 'no-cache', signal: ctl?.signal });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    // 개발 서버는 없는 파일에 index.html을 돌려줄 수 있음
    if (type.includes('text/html')) return null;
    return parseProjectJson(await res.text());
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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

/** 마지막으로 받은 공유본 정보 */
export interface SharedMeta {
  id: string;
  /** 마지막으로 확인한(받았거나, 거절한) 공유본 지문 */
  sharedFp: string;
  /** 공유본을 받아 저장했을 때의 로컬 지문 (이후 로컬이 달라졌으면 사용자가 고친 것) */
  baseFp: string;
}

export type SharedDecision =
  | 'use-shared' // 공유본으로 교체(또는 처음 시작)
  | 'ask' // 사용자가 고친 내용이 있고 새 공유본이 나옴 → 확인 필요
  | 'keep'; // 그대로 (최신이거나, 다른 프로젝트를 보고 있음, 이미 거절함)

export function decideShared(local: Project | null, shared: Project, meta: SharedMeta | null): SharedDecision {
  if (!local) return 'use-shared';
  if (local.id !== shared.id) {
    // 다른 프로젝트를 열고 있음: 공유본을 한 번도 받은 적 없는 첫 방문만 공유본으로
    return 'keep';
  }
  const sharedFp = projectFingerprint(shared);
  const localFp = projectFingerprint(local);
  if (localFp === sharedFp) return 'keep'; // 이미 같은 내용 (작성자 본인 포함)
  if (meta && meta.id === shared.id && meta.sharedFp === sharedFp) return 'keep'; // 새 공유본 아님
  const edited = !meta || meta.id !== shared.id || meta.baseFp !== localFp;
  return edited ? 'ask' : 'use-shared';
}

interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function readSharedMeta(kv: KV | null): SharedMeta | null {
  try {
    const raw = kv?.getItem(SHARED_META_KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as SharedMeta;
    return typeof m?.id === 'string' && typeof m.sharedFp === 'string' && typeof m.baseFp === 'string' ? m : null;
  } catch {
    return null;
  }
}

/**
 * 공유본을 받았을 때 `writeSharedMeta(kv, shared, shared)`.
 * 사용자가 "내 것 유지"를 골랐을 때 `writeSharedMeta(kv, shared, null)`:
 * 로컬을 사용자 것으로 표시해 다음 공유본도 조용히 덮어쓰지 않고 다시 묻는다.
 */
export function writeSharedMeta(kv: KV | null, shared: Project, base: Project | null): void {
  try {
    kv?.setItem(SHARED_META_KEY, JSON.stringify({ id: shared.id, sharedFp: projectFingerprint(shared), baseFp: base ? projectFingerprint(base) : '' } satisfies SharedMeta));
  } catch {
    /* 저장 불가 환경: 무시 */
  }
}

export function browserKV(): KV | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
