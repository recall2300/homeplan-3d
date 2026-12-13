import { describe, expect, it } from 'vitest';
import { add, scale } from '../src/core/geometry';
import { PRESETS } from '../src/furniture/presets';
import { furnitureParts } from '../src/furniture/shapes';
import { openingGeom } from '../src/models/opening';
import { roomCentroid } from '../src/models/room';
import { buildWalkWorld, canStand, standPointInRoom, walkStep } from '../src/models/walk';
import { loadDefault } from './helpers';

describe('3D 가구 형태', () => {
  it('모든 프리셋의 부품이 가구 치수 상자 안에 있음 (손잡이 등 앞쪽 3cm 이내 돌출 허용)', () => {
    for (const pr of PRESETS) {
      const parts = furnitureParts(pr.key, pr.w, pr.d, pr.h);
      expect(parts.length, pr.key).toBeGreaterThan(0);
      for (const pt of parts) {
        const tol = 1;
        expect(pt.x - pt.sx / 2, pr.key).toBeGreaterThanOrEqual(-pr.w / 2 - tol);
        expect(pt.x + pt.sx / 2, pr.key).toBeLessThanOrEqual(pr.w / 2 + tol);
        expect(pt.y - pt.sy / 2, pr.key).toBeGreaterThanOrEqual(-tol);
        expect(pt.z - pt.sz / 2, pr.key).toBeGreaterThanOrEqual(-pr.d / 2 - tol);
        expect(pt.z + pt.sz / 2, pr.key).toBeLessThanOrEqual(pr.d / 2 + 30 + tol);
        // 침대 헤드보드·베개는 매트리스 위로 올라갈 수 있음
        if (!pr.key.startsWith('bed')) expect(pt.y + pt.sy / 2, pr.key).toBeLessThanOrEqual(pr.h + tol);
      }
    }
  });

  it('크기를 바꾸면 형태도 따라 바뀜 (가로 2배 소파)', () => {
    const a = furnitureParts('sofa', 1500, 900, 850);
    const b = furnitureParts('sofa', 3000, 900, 850);
    const maxX = (ps: typeof a) => Math.max(...ps.map((p) => p.x + p.sx / 2));
    expect(maxX(b)).toBeCloseTo(1500);
    expect(maxX(a)).toBeCloseTo(750);
  });
});

describe('집 안 걷기', () => {
  const p = loadDefault();
  const world = buildWalkWorld(p);
  const center = (id: string) => roomCentroid(p, p.rooms.find((r) => r.id === id)!);

  it('거실 가운데에 설 수 있고, 벽 위·집 밖에는 설 수 없음', () => {
    expect(canStand(world, center('room_living'))).toBe(true);
    expect(canStand(world, { x: 4100, y: 6300 })).toBe(false); // 거실-안방 벽 중심선
    expect(canStand(world, { x: -2000, y: 5000 })).toBe(false); // 집 밖
  });

  it('벽을 뚫고 지나갈 수 없음 (거실 → 안방 직선)', () => {
    const from = center('room_living');
    const to = { x: 2000, y: from.y };
    const end = walkStep(world, from, to);
    expect(end.x).toBeGreaterThan(4100);
  });

  it('문을 통해서는 지나갈 수 있음', () => {
    let passed = 0;
    for (const o of p.openings.filter((x) => x.type === 'door')) {
      const g = openingGeom(p, o);
      if (!g) continue;
      const mid = add(g.start, scale(g.dir, o.width.value / 2));
      const a = add(mid, scale(g.normal, 500));
      const b = add(mid, scale(g.normal, -500));
      if (!canStand(world, a) || !canStand(world, b)) continue;
      const end = walkStep(world, a, b);
      expect(Math.hypot(end.x - b.x, end.y - b.y), o.id).toBeLessThan(1);
      passed++;
    }
    expect(passed).toBeGreaterThan(2);
  });

  it('모든 방에서 시작 위치를 찾을 수 있음 (아주 좁은 수납 제외)', () => {
    for (const id of ['room_living', 'room_master', 'room_bed1', 'room_bed2', 'room_kitchen']) {
      expect(standPointInRoom(world, center(id)), id).not.toBeNull();
    }
  });
});
