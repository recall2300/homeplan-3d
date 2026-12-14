import { describe, expect, it } from 'vitest';
import { convexOverlapDepth } from '../src/core/geometry';
import { fitFixturesToWalls, isFittable } from '../src/core/fit-fixtures';
import { applyPhotoFixes } from '../src/core/fixes';
import { applyUserMeasurements } from '../src/core/measurements';
import type { Project } from '../src/core/project';
import { fixtureCorners } from '../src/models/furniture';
import { wallCollisionPolygons } from '../src/models/wall';
import { parseProjectJson } from '../src/storage/storage';
import sharedJson from './fixtures/old-saved-project.json';
import { loadDefault } from './helpers';

/** 벽과 1mm 넘게 겹치는 설비 (벽 속·벽걸이 설비, 배관·기둥, 벽체 수납 제외) */
function fixturesInWalls(p: Project): string[] {
  const polys = p.walls.filter((w) => w.kind !== 'virtual').flatMap((w) => wallCollisionPolygons(p, w));
  const inside = (x: number, y: number) => polys.some((q) => x > Math.min(...q.map((v) => v.x)) && x < Math.max(...q.map((v) => v.x)) && y > Math.min(...q.map((v) => v.y)) && y < Math.max(...q.map((v) => v.y)));
  return p.fixtures
    .filter((f) => (isFittable(f) || f.status === 'measured') && !['pipe', 'column', 'outlet', 'lan', 'switch'].includes(f.type) && Math.min(f.w, f.d) > 60 && !inside(f.x, f.y))
    .filter((f) => polys.some((w) => convexOverlapDepth(fixtureCorners(f), w) > 1))
    .map((f) => f.name);
}

describe('벽에 박힌 설비 맞춤', () => {
  it('실측 반영 후 기본 도면에 벽을 뚫는 설비가 없다', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    expect(fixturesInWalls(p)).toEqual([]);
  });

  it('예전 공유본(기기 저장 데이터)에도 벽을 뚫는 설비가 없다', () => {
    const p = parseProjectJson(JSON.stringify(sharedJson))!;
    applyUserMeasurements(p);
    expect(fixturesInWalls(p)).toEqual([]);
  });

  it('뚫은 쪽 끝만 줄이고, 다시 해도 바뀌지 않는다', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    const sink = p.fixtures.find((f) => f.name === '주방 싱크대')!;
    const w0 = sink.w;
    sink.w += 300; // 동쪽으로 300 더 길게 → 벽을 뚫음
    sink.x += 150;
    expect(fitFixturesToWalls(p)).toContain('주방 싱크대');
    expect(sink.w).toBe(w0);
    expect(fitFixturesToWalls(p)).toEqual([]);
  });
});
