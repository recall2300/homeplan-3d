import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSharedProject } from '../src/storage/shared';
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
