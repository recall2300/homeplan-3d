import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MODEL_SPECS } from '../src/furniture/models';
import { PRESETS } from '../src/furniture/presets';
import { MATERIAL_DEFS } from '../src/renderers/materials3d';
import { buildProcedural, hasProcedural } from '../src/renderers/procedural3d';

const procKeys = Object.entries(MODEL_SPECS).filter(([, s]) => s.procedural).map(([k]) => k);

function bounds(key: string, w: number, d: number, h: number) {
  const m = buildProcedural(key, w, d, h)!;
  const box = new THREE.Box3();
  for (const p of m.parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
  }
  return { m, box };
}

describe('파라메트릭 가구 모델', () => {
  it('등록된 procedural 가구는 모두 빌더가 있음', () => {
    for (const k of procKeys) expect(hasProcedural(k), k).toBe(true);
  });

  for (const key of procKeys) {
    const pr = PRESETS.find((p) => p.key === key)!;
    it(`${key}: 등록 치수 상자 안에 들어가고 외곽이 거의 꽉 참 (±1mm)`, () => {
      const { m, box } = bounds(key, pr.w, pr.d, pr.h);
      const tol = 1;
      expect(box.min.x).toBeGreaterThanOrEqual(-pr.w / 2 - tol);
      expect(box.max.x).toBeLessThanOrEqual(pr.w / 2 + tol);
      expect(box.min.y).toBeGreaterThanOrEqual(-tol);
      expect(box.max.y).toBeLessThanOrEqual(pr.h + tol);
      expect(box.min.z).toBeGreaterThanOrEqual(-pr.d / 2 - tol);
      expect(box.max.z).toBeLessThanOrEqual(pr.d / 2 + 4); // 라벨·퀼팅선 등 앞면 3mm 이내 돌출 허용
      // 2D 배치 영역과 3D 외곽이 일치: 가로·깊이는 등록 치수의 97% 이상 채움
      expect(box.max.x - box.min.x).toBeGreaterThan(pr.w * 0.97);
      expect(box.max.z - box.min.z).toBeGreaterThan(pr.d * 0.97);
      expect(box.max.y - box.min.y).toBeGreaterThan(pr.h * 0.97);
      // 그리기 호출 = 재질 슬롯 수 (가구 1개당 적게), 삼각형 수 제한
      expect(m.parts.length).toBeLessThanOrEqual(8);
      expect(m.triangles).toBeLessThan(40000);
      for (const p of m.parts) {
        expect(p.geometry.attributes.uv, key).toBeTruthy();
        expect(p.geometry.attributes.normal, key).toBeTruthy();
        expect(MATERIAL_DEFS[p.slot.mat], p.slot.mat).toBeTruthy();
        expect(Number.isFinite(p.geometry.boundingSphere?.radius)).toBe(true);
      }
    });

    it(`${key}: 치수를 바꿔도 상자 안 (가로 1.3배·깊이 0.8배)`, () => {
      const w = Math.round(pr.w * 1.3);
      const d = Math.round(pr.d * 0.8);
      const { box } = bounds(key, w, d, pr.h);
      expect(box.max.x).toBeLessThanOrEqual(w / 2 + 1);
      expect(box.min.x).toBeGreaterThanOrEqual(-w / 2 - 1);
      expect(box.max.z).toBeLessThanOrEqual(d / 2 + 4);
      expect(box.min.z).toBeGreaterThanOrEqual(-d / 2 - 1);
      expect(box.max.x - box.min.x).toBeGreaterThan(w * 0.97);
    });
  }

  it('UV 는 실제 크기(m) 기준: 소파 방석 윗면 UV 범위 ≈ 방석 폭(m)', () => {
    const m = buildProcedural('desk-utespelare', 1600, 800, 750)!;
    const top = m.parts.find((p) => p.slot.mat === 'oak')!;
    const uv = top.geometry.attributes.uv;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      min = Math.min(min, uv.getX(i));
      max = Math.max(max, uv.getX(i));
    }
    expect(max - min).toBeCloseTo(1.6, 1);
  });

  it('포엠 침대: 폭이 1650보다 크면 오른쪽 멀티 패널 포함 (shapes.ts 규칙과 같음), 외곽은 상자 안', () => {
    const { box, m } = bounds('bed-poem-king', 1976, 2147, 912);
    expect(box.max.x).toBeLessThanOrEqual(988 + 1);
    expect(box.min.x).toBeGreaterThanOrEqual(-988 - 1);
    expect(box.max.x - box.min.x).toBeGreaterThan(1976 * 0.99);
    expect(m.triangles).toBeGreaterThan(bounds('bed-poem-king', 1650, 2147, 912).m.triangles);
  });

  it('TV 스탠드형: 패널은 얇고(≤ 30mm) 발이 깊이 전체, 패널 아래가 스탠드 높이', () => {
    const m = buildProcedural('tv-qnf95-75', 1670, 301, 1017)!;
    const screen = m.parts.find((p) => p.slot.mat === 'screen')!.geometry;
    screen.computeBoundingBox();
    const sb = screen.boundingBox!;
    expect(sb.max.z - sb.min.z).toBeLessThanOrEqual(4);
    expect(sb.min.y).toBeGreaterThan(55);
    const al = m.parts.filter((p) => p.slot.mat === 'aluminium').map((p) => { p.geometry.computeBoundingBox(); return p.geometry.boundingBox!; });
    expect(Math.min(...al.map((b) => b.min.z))).toBeCloseTo(-150.5, 0); // 발 뒤끝
  });

  it('없는 키는 null (기존 basic 모델 사용)', () => {
    expect(buildProcedural('sofa', 2100, 900, 850)).toBeNull();
  });
});
