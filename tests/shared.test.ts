import { afterEach, describe, expect, it, vi } from 'vitest';
import { decideShared, fetchSharedProject, readSharedMeta, writeSharedMeta } from '../src/storage/shared';
import { serializeProject } from '../src/storage/storage';
import { loadDefault } from './helpers';

const mockFetch = (body: string, ok = true, type = 'application/json') =>
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, headers: new Headers({ 'content-type': type }), text: async () => body })));

describe('공유본 불러오기', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shared/project.json 이 있으면 검증된 프로젝트 반환', async () => {
    const p = loadDefault();
    mockFetch(serializeProject(p));
    expect(await fetchSharedProject()).toEqual(p);
  });

  it('파일이 없거나(404) HTML이 오면 null', async () => {
    mockFetch('', false);
    expect(await fetchSharedProject()).toBeNull();
    mockFetch('<!doctype html>', true, 'text/html');
    expect(await fetchSharedProject()).toBeNull();
  });

  it('손상된 공유본은 null (앱은 기본 구조로 시작)', async () => {
    mockFetch('{ broken');
    expect(await fetchSharedProject()).toBeNull();
  });
});

describe('최신 공유본으로 열기 (decideShared)', () => {
  const kvOf = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  const shared1 = () => loadDefault();
  const shared2 = () => {
    const p = loadDefault();
    p.rooms[0].ceilingHeight = { value: 2400, status: 'measured' };
    return p;
  };

  it('처음 방문(로컬 없음)이면 공유본 사용', () => {
    expect(decideShared(null, shared1(), null)).toBe('use-shared');
  });

  it('고치지 않았으면 새 공유본으로 조용히 교체', () => {
    const kv = kvOf();
    const s1 = shared1();
    writeSharedMeta(kv, s1, s1);
    const local = shared1();
    local.info.updatedAt = '2030-01-01T00:00:00.000Z'; // 저장 시각만 바뀐 것은 수정 아님
    expect(decideShared(local, shared2(), readSharedMeta(kv))).toBe('use-shared');
  });

  it('같은 공유본이면 그대로', () => {
    const kv = kvOf();
    const s1 = shared1();
    writeSharedMeta(kv, s1, s1);
    expect(decideShared(shared1(), shared1(), readSharedMeta(kv))).toBe('keep');
  });

  it('고친 내용이 있으면 새 공유본에서 물어봄, 같은 공유본이면 묻지 않음', () => {
    const kv = kvOf();
    const s1 = shared1();
    writeSharedMeta(kv, s1, s1);
    const local = shared1();
    local.rooms[1].name = '내가 바꾼 이름';
    expect(decideShared(local, shared1(), readSharedMeta(kv))).toBe('keep');
    expect(decideShared(local, shared2(), readSharedMeta(kv))).toBe('ask');
  });

  it('"내 것 유지"를 고르면 같은 공유본은 다시 묻지 않고, 다음 새 공유본도 조용히 덮어쓰지 않음', () => {
    const kv = kvOf();
    const local = shared1();
    local.rooms[1].name = '내가 바꾼 이름';
    writeSharedMeta(kv, shared2(), null);
    expect(decideShared(local, shared2(), readSharedMeta(kv))).toBe('keep');
    const shared3 = shared2();
    shared3.rooms[2].name = '세 번째';
    expect(decideShared(local, shared3, readSharedMeta(kv))).toBe('ask');
  });

  it('작성자 본인처럼 로컬이 공유본과 같은 내용이면 그대로', () => {
    expect(decideShared(shared2(), shared2(), null)).toBe('keep');
  });

  it('다른 프로젝트를 열고 있으면 건드리지 않음', () => {
    const other = shared1();
    other.id = 'prj_other';
    expect(decideShared(other, shared2(), null)).toBe('keep');
  });
});
