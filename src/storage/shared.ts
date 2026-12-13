/**
 * 배포용 공유본: 정적 파일 `shared/project.json` (public/shared/project.json).
 * 처음 방문한 사람은 기본 구조 대신 이 공유본을 보게 된다. 파일이 없으면 null.
 */
import type { Project } from '../core/project';
import { parseProjectJson } from './storage';

export const SHARED_PATH = './shared/project.json';

export async function fetchSharedProject(): Promise<Project | null> {
  try {
    const res = await fetch(SHARED_PATH, { cache: 'no-cache' });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    // 개발 서버는 없는 파일에 index.html을 돌려줄 수 있음
    if (type.includes('text/html')) return null;
    return parseProjectJson(await res.text());
  } catch {
    return null;
  }
}
