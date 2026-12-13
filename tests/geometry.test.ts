import { describe, expect, it } from 'vitest';
import {
  convexOverlapDepth,
  m2ToPyeong,
  pointInPolygon,
  polygonArea,
  polygonDistance,
  rectCorners,
  sectorPolygon,
  signedArea,
  snapTo,
  v,
} from '../src/core/geometry';

describe('geometry', () => {
  const sq = [v(0, 0), v(1000, 0), v(1000, 1000), v(0, 1000)];

  it('다각형 면적 (비정형 L자 포함)', () => {
    expect(polygonArea(sq)).toBe(1_000_000);
    const L = [v(0, 0), v(2000, 0), v(2000, 1000), v(1000, 1000), v(1000, 2000), v(0, 2000)];
    expect(polygonArea(L)).toBe(3_000_000);
    expect(signedArea(sq)).toBeGreaterThan(0);
  });

  it('점 포함 판정', () => {
    expect(pointInPolygon(v(500, 500), sq)).toBe(true);
    expect(pointInPolygon(v(1500, 500), sq)).toBe(false);
  });

  it('다각형 간 거리 / 최근접점', () => {
    const b = sq.map((p) => v(p.x + 1500, p.y));
    const r = polygonDistance(sq, b);
    expect(r.dist).toBeCloseTo(500);
    const inside = [v(100, 100), v(200, 100), v(200, 200), v(100, 200)];
    expect(polygonDistance(sq, inside).dist).toBe(0);
  });

  it('회전 사각형 꼭짓점', () => {
    const c = rectCorners(0, 0, 200, 100, 90);
    // 90° 회전 → 가로/세로가 뒤바뀜
    const xs = c.map((p) => Math.round(p.x));
    const ys = c.map((p) => Math.round(p.y));
    expect(Math.max(...xs) - Math.min(...xs)).toBe(100);
    expect(Math.max(...ys) - Math.min(...ys)).toBe(200);
  });

  it('SAT: 맞닿음은 충돌 아님, 겹침은 충돌', () => {
    const a = rectCorners(0, 0, 1000, 1000, 0);
    const touching = rectCorners(1000, 0, 1000, 1000, 0);
    expect(convexOverlapDepth(a, touching)).toBeLessThanOrEqual(0.0001);
    const overlapping = rectCorners(900, 0, 1000, 1000, 0);
    expect(convexOverlapDepth(a, overlapping)).toBeCloseTo(100);
  });

  it('SAT: 회전된 가구 – AABB로는 겹치지만 실제로는 떨어진 경우', () => {
    // 45° 회전한 정사각형의 모서리 쪽 빈 공간
    const diamond = rectCorners(0, 0, 1000, 1000, 45); // 반대각선 ≈ 707
    const box = rectCorners(650, 650, 200, 200, 0); // AABB(±707)와는 겹침
    expect(convexOverlapDepth(diamond, box)).toBeLessThanOrEqual(0);
    const box2 = rectCorners(300, 300, 200, 200, 0);
    expect(convexOverlapDepth(diamond, box2)).toBeGreaterThan(0);
  });

  it('부채꼴 다각형', () => {
    const s = sectorPolygon(v(0, 0), 900, 0, Math.PI / 2, 8);
    expect(s.length).toBe(10);
    expect(polygonArea(s)).toBeGreaterThan(0.9 * ((Math.PI * 900 * 900) / 4));
  });

  it('스냅 / 단위 변환', () => {
    expect(snapTo(1234, 50)).toBe(1250);
    expect(m2ToPyeong(84)).toBeCloseTo(25.41, 1);
  });
});
