/**
 * 저장 계층. UI/렌더러는 StorageAdapter 인터페이스만 사용한다.
 * 이후 NAS 동기화(WebDAV/REST 등)는 동일 인터페이스의 다른 구현으로 추가하면 된다.
 */
import { type Project, cloneProject, uid } from '../core/project';
import { migrate } from './migrate';
import { assertProject } from './validate';

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
}

export interface StorageAdapter {
  list(): ProjectSummary[];
  load(id: string): Project | null;
  save(p: Project): void;
  remove(id: string): void;
  getLastOpenedId(): string | null;
  setLastOpenedId(id: string): void;
}

/** 최소 Storage 인터페이스 (테스트에서 메모리 구현으로 대체 가능) */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = 'homeplan3d';
const INDEX_KEY = `${PREFIX}:index`;
const LAST_KEY = `${PREFIX}:last`;
const projKey = (id: string) => `${PREFIX}:project:${id}`;

export class LocalStorageAdapter implements StorageAdapter {
  constructor(private readonly kv: KeyValueStore) {}

  list(): ProjectSummary[] {
    try {
      const raw = this.kv.getItem(INDEX_KEY);
      const arr = raw ? (JSON.parse(raw) as ProjectSummary[]) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  load(id: string): Project | null {
    const raw = this.kv.getItem(projKey(id));
    if (!raw) return null;
    return parseProjectJson(raw);
  }

  save(p: Project): void {
    p.info.updatedAt = new Date().toISOString();
    this.kv.setItem(projKey(p.id), JSON.stringify(p));
    const list = this.list().filter((x) => x.id !== p.id);
    list.unshift({ id: p.id, name: p.info.name, updatedAt: p.info.updatedAt });
    this.kv.setItem(INDEX_KEY, JSON.stringify(list));
  }

  remove(id: string): void {
    this.kv.removeItem(projKey(id));
    this.kv.setItem(INDEX_KEY, JSON.stringify(this.list().filter((x) => x.id !== id)));
  }

  getLastOpenedId(): string | null {
    return this.kv.getItem(LAST_KEY);
  }

  setLastOpenedId(id: string): void {
    this.kv.setItem(LAST_KEY, id);
  }
}

/** 메모리 저장소 (테스트, LocalStorage 사용 불가 환경 대비) */
export class MemoryKV implements KeyValueStore {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** JSON 문자열 → 검증된 Project. 실패 시 사용자에게 보여줄 메시지를 담은 Error */
export function parseProjectJson(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`JSON 형식이 손상되었습니다: ${(e as Error).message}`);
  }
  return assertProject(migrate(data));
}

export function serializeProject(p: Project): string {
  return JSON.stringify(p, null, 2);
}

/** 프로젝트 복제: 새 id/이름 */
export function duplicateProject(p: Project): Project {
  const c = cloneProject(p);
  c.id = uid('prj');
  c.info.name = `${p.info.name} (복사본)`;
  const now = new Date().toISOString();
  c.info.createdAt = now;
  c.info.updatedAt = now;
  return c;
}

/** 사용 가능한 브라우저 저장소. 사파리 사생활 보호 모드 등에서 실패하면 메모리로 대체 */
export function createDefaultStorage(): { adapter: StorageAdapter; persistent: boolean } {
  try {
    const k = `${PREFIX}:probe`;
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return { adapter: new LocalStorageAdapter(window.localStorage), persistent: true };
  } catch {
    return { adapter: new LocalStorageAdapter(new MemoryKV()), persistent: false };
  }
}
