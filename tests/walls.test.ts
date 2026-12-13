import { describe, expect, it } from 'vitest';
import { analyzeMoves, structureIssues } from '../src/core/constraints';
import { roomPolygon, roomSize } from '../src/models/room';
import { applyVertexMoves, addWall, planWallLength, splitWall, wallLength, wallPieces3D, syncWallLengths } from '../src/models/wall';
import { planRoomResize } from '../src/models/room';
import { loadDefault, simpleRoom } from './helpers';

describe('벽 편집 / 공유 꼭짓점', () => {
  it('stretch 방식 벽 길이 변경 → 인접 벽과 방이 함께 따라옴', () => {
    const p = simpleRoom();
    const moves = planWallLength(p, 'w0', 3500, 'a', 'stretch');
    applyVertexMoves(p, moves);
    expect(wallLength(p, p.walls[0])).toBeCloseTo(3500);
    expect(wallLength(p, p.walls[2])).toBeCloseTo(3500); // 반대편 벽도 동일하게
    expect(wallLength(p, p.walls[1])).toBeCloseTo(2000); // 직교 유지
    const poly = roomPolygon(p, p.rooms[0]);
    expect(Math.max(...poly.map((q) => q.x))).toBeCloseTo(3500);
  });

  it('vertex 방식은 끝 꼭짓점만 이동', () => {
    const p = simpleRoom();
    applyVertexMoves(p, planWallLength(p, 'w0', 3500, 'a', 'vertex'));
    expect(wallLength(p, p.walls[0])).toBeCloseTo(3500);
    expect(wallLength(p, p.walls[1])).toBeGreaterThan(2000); // 연결 벽이 기울어짐
  });

  it('기본 평면도: 공유 벽 변경 시 인접 방 경계가 어긋나지 않음', () => {
    const p = loadDefault();
    const bed1 = p.rooms.find((r) => r.id === 'room_bed1')!;
    const bed2 = p.rooms.find((r) => r.id === 'room_bed2')!;
    const before2 = roomSize(p, bed2);
    // 작은방1 가로를 300 늘림 (왼쪽 고정)
    const s1 = roomSize(p, bed1);
    applyVertexMoves(p, planRoomResize(p, bed1.id, 'x', s1.innerWidth + 300, 'min'));
    const after1 = roomSize(p, bed1);
    const after2 = roomSize(p, bed2);
    expect(after1.innerWidth).toBeCloseTo(s1.innerWidth + 300);
    expect(after2.innerWidth).toBeCloseTo(before2.innerWidth); // 작은방2는 크기 유지, 위치만 이동
    expect(after2.minX).toBeCloseTo(after1.maxX); // 공유 벽 위치 일치
    // 두 방이 같은 꼭짓점 객체(id)를 공유
    const shared = bed1.vertexIds.filter((id) => bed2.vertexIds.includes(id));
    expect(shared.length).toBeGreaterThanOrEqual(2);
  });

  it('영향 분석: 실측 완료 벽이 바뀌면 경고, 원본은 변경되지 않음', () => {
    const p = simpleRoom();
    p.walls[2].length.status = 'measured';
    const moves = planWallLength(p, 'w0', 3300, 'a', 'stretch');
    const impact = analyzeMoves(p, moves);
    expect(impact.walls.map((w) => w.id).sort()).toEqual(['w0', 'w2']);
    expect(impact.conflicts.some((c) => c.message.includes('실측'))).toBe(true);
    expect(wallLength(p, p.walls[0])).toBeCloseTo(3000); // 원본 유지
  });

  it('실측값과 형상이 다르면 자동 수정하지 않고 경고', () => {
    const p = simpleRoom();
    p.walls[0].length = { value: 3100, status: 'measured' };
    syncWallLengths(p);
    expect(p.walls[0].length.value).toBe(3100); // 실측값 유지
    expect(structureIssues(p).some((i) => i.message.includes('벽 실측 3,100mm'))).toBe(true);
  });

  it('벽 분할 시 개구부 재배정 및 방 폴리곤에 꼭짓점 삽입', () => {
    const p = simpleRoom();
    p.openings.push({
      id: 'o1', type: 'window', wallId: 'w0', offset: { value: 2000, status: 'estimated' },
      width: { value: 600, status: 'estimated' }, height: { value: 1200, status: 'estimated' },
      sill: { value: 900, status: 'estimated' }, hinge: 'start', side: 1,
    });
    const nv = splitWall(p, 'w0', 1500)!;
    expect(nv).toBeTruthy();
    expect(p.walls.length).toBe(5);
    const o = p.openings[0];
    expect(o.wallId).not.toBe('w0');
    expect(o.offset.value).toBe(500);
    expect(p.rooms[0].vertexIds).toContain(nv);
  });

  it('벽 추가 시 기존 벽 위 점이면 분할(T 접합)', () => {
    const p = simpleRoom();
    const w = addWall(p, { x: 1500, y: 0 }, { x: 1500, y: 2000 }, { thickness: 100, height: 2300, kind: 'interior' });
    expect(w).toBeTruthy();
    expect(p.walls.length).toBe(7); // 4 + 2(분할) + 1
  });

  it('3D 벽 조각: 창문 위/아래, 문 상부 생성', () => {
    const p = simpleRoom();
    p.openings.push(
      { id: 'd', type: 'door', wallId: 'w0', offset: { value: 300, status: 'estimated' }, width: { value: 900, status: 'estimated' }, height: { value: 2100, status: 'estimated' }, sill: { value: 0, status: 'estimated' }, hinge: 'start', side: 1 },
      { id: 'wn', type: 'window', wallId: 'w0', offset: { value: 1800, status: 'estimated' }, width: { value: 800, status: 'estimated' }, height: { value: 1000, status: 'estimated' }, sill: { value: 900, status: 'estimated' }, hinge: 'start', side: 1 },
    );
    const pieces = wallPieces3D(p, p.walls[0], 2300);
    // [0-300] 문상부 [300-1200] [1200-1800] 창하부 창상부 [2600-3000]
    expect(pieces.length).toBe(6);
    expect(pieces.find((x) => x.u0 === 300 && x.z0 === 2100)).toBeTruthy();
    expect(pieces.find((x) => x.u0 === 1800 && x.z1 === 900)).toBeTruthy();
    expect(pieces.find((x) => x.u0 === 1800 && x.z0 === 1900)).toBeTruthy();
  });
});

describe('기본 평면도 데이터', () => {
  it('구조 오류 없음, 요청된 공간 모두 포함', () => {
    const p = loadDefault();
    const errors = structureIssues(p).filter((i) => i.severity === 'error' || i.message.includes('벗어'));
    expect(errors).toEqual([]);
    const names = p.rooms.map((r) => r.name).join(',');
    for (const n of ['거실', '주방', '안방', '드레스룸', '안방 욕실', '공용 욕실', '작은방 1', '작은방 2', '현관', '복도', '발코니']) {
      expect(names).toContain(n);
    }
  });

  it('모든 추정 치수는 estimated 상태', () => {
    const p = loadDefault();
    expect(p.walls.every((w) => w.thickness.status === 'estimated' && w.height.status === 'estimated')).toBe(true);
    expect(p.defaultCeilingHeight.value).toBe(2300);
  });
});
