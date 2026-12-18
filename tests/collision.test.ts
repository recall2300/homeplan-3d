import { describe, expect, it } from 'vitest';
import { activeFurniture } from '../src/core/project';
import { createFurniture, presetByKey, stackOn } from '../src/models/furniture';
import { nearestDistances, validatePlacement } from '../src/validation/placement';
import { simpleRoom } from './helpers';

function addF(p: ReturnType<typeof simpleRoom>, key: string, x: number, y: number, rot = 0) {
  const f = createFurniture(presetByKey(key)!, x, y);
  f.rotation = rot;
  activeFurniture(p).push(f);
  return f;
}

describe('가구 배치 검증', () => {
  it('벽 충돌 / 실내 이탈 / 정상 배치', () => {
    const p = simpleRoom();
    const ok = addF(p, 'desk', 2100, 1000);
    const bad = addF(p, 'desk', 300, 1000); // 왼쪽 벽(두께 200)에 겹침
    const r = validatePlacement(p);
    expect((r.byFurniture.get(ok.id) ?? []).filter((i) => i.type !== 'clearance')).toEqual([]);
    const types = (r.byFurniture.get(bad.id) ?? []).map((i) => i.type);
    expect(types).toContain('wall-collision');
    expect(types).toContain('out-of-room');
  });

  it('회전된 가구끼리 충돌 판정', () => {
    const p = simpleRoom();
    const a = addF(p, 'custom', 1200, 1000, 45);
    const b = addF(p, 'custom', 1900, 1000, 45);
    expect(validatePlacement(p).issues.some((i) => i.type === 'furniture-collision')).toBe(true);
    b.x = 2400; // 충분히 떨어뜨림
    b.y = 1000;
    a.rotation = 0;
    b.rotation = 90;
    expect(validatePlacement(p).issues.some((i) => i.type === 'furniture-collision')).toBe(false);
  });

  it('높이가 다르면 겹쳐도 충돌 아님 (예: 벽걸이 TV 아래 TV장)', () => {
    const p = simpleRoom();
    const stand = addF(p, 'tv-stand', 1500, 300);
    const tv = addF(p, 'tv', 1500, 300);
    tv.z = 1000;
    const issues = validatePlacement(p).issues.filter((i) => i.type === 'furniture-collision');
    expect(issues.length).toBe(0);
    expect(stand).toBeTruthy();
  });

  it('침대 프레임 + 매트리스 결합은 충돌 예외', () => {
    const p = simpleRoom();
    const frame = addF(p, 'bed-frame', 1500, 1000);
    const mat = addF(p, 'mattress', 1500, 1000);
    mat.z = 100; // 프레임 높이 안쪽 → 기본적으로 충돌
    expect(validatePlacement(p).issues.some((i) => i.type === 'furniture-collision')).toBe(true);
    stackOn(frame, mat);
    expect(mat.z).toBe(frame.h);
    expect(validatePlacement(p).issues.some((i) => i.type === 'furniture-collision')).toBe(false);
  });

  it('포엠 프레임 + 킹 매트리스, TV + 거실장 후보는 올려 쓰는 결합이라 충돌 아님', () => {
    const p = simpleRoom();
    const frame = addF(p, 'bed-poem-king', 1500, 1000);
    const mat = addF(p, 'mattress-king', 1500, 1000);
    expect(validatePlacement(p).issues.some((i) => i.type === 'furniture-collision')).toBe(false);
    stackOn(frame, mat);
    expect(mat.z).toBe(245); // 헤드보드 상단(912)이 아니라 받침 높이
    const p2 = simpleRoom();
    addF(p2, 'tvstand-legato-candidate', 1500, 300);
    addF(p2, 'tv-qnf95-75', 1500, 300);
    expect(validatePlacement(p2).issues.some((i) => i.type === 'furniture-collision')).toBe(false);
  });

  it('천장 높이 초과', () => {
    const p = simpleRoom();
    const f = addF(p, 'wardrobe', 1500, 1000);
    f.h = 2400;
    expect(validatePlacement(p).byFurniture.get(f.id)?.some((i) => i.type === 'ceiling')).toBe(true);
  });

  it('문 열림 영역 충돌', () => {
    const p = simpleRoom();
    // 위쪽 벽(w0, y=0)에 문, 방 안쪽(+y)으로 열림
    p.openings.push({
      id: 'door', type: 'door', wallId: 'w0', offset: { value: 1000, status: 'estimated' },
      width: { value: 800, status: 'estimated' }, height: { value: 2100, status: 'estimated' },
      sill: { value: 0, status: 'estimated' }, hinge: 'start', side: 1, name: '방문',
    });
    const f = addF(p, 'chair', 1300, 450);
    expect(validatePlacement(p).byFurniture.get(f.id)?.some((i) => i.type === 'door-swing')).toBe(true);
    f.x = 2500;
    f.y = 1500;
    expect(validatePlacement(p).byFurniture.get(f.id)?.some((i) => i.type === 'door-swing') ?? false).toBe(false);
  });

  it('동선 여유 및 거리 계산', () => {
    const p = simpleRoom();
    p.settings.clearanceMin = 600;
    const a = addF(p, 'custom', 800, 1000); // w1000
    const b = addF(p, 'custom', 2100, 1000); // 간격 300
    const r = validatePlacement(p);
    expect(r.issues.some((i) => i.type === 'clearance')).toBe(true);
    const d = nearestDistances(p, a);
    expect(d.furniture!.dist).toBeCloseTo(300);
    // 왼쪽 벽 내면(x=100)까지: 300 - 100 = 200
    expect(d.wall!.dist).toBeCloseTo(200);
    expect(b).toBeTruthy();
  });
});
