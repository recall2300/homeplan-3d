import { describe, expect, it } from 'vitest';
import { structureIssues } from '../src/core/constraints';
import { applySolve, solveMeasurements } from '../src/core/measure-solver';
import { polygonArea } from '../src/core/geometry';
import type { Project } from '../src/core/project';
import { roomPolygon, roomSize } from '../src/models/room';
import { wallGeom } from '../src/models/wall';
import { loadDefault } from './helpers';

const wallLen = (p: Project, id: string) => wallGeom(p, p.walls.find((w) => w.id === id)!).length;
const room = (p: Project, id: string) => p.rooms.find((r) => r.id === id)!;
/** 가로 방향(수평) 비가상 벽 중 길이가 긴 것 */
const horizWalls = (p: Project) =>
  p.walls
    .filter((w) => w.kind !== 'virtual')
    .map((w) => ({ w, g: wallGeom(p, w) }))
    .filter(({ g }) => Math.abs(g.a.y - g.b.y) < 1 && g.length > 1500);

function measureWall(p: Project, id: string, value: number) {
  const r = solveMeasurements(p, { kind: 'wall', id, value });
  expect(r.ok, r.error).toBe(true);
  applySolve(p, r, { kind: 'wall', id, value }, 'measured');
  return r;
}

describe('실측값 자동 반영', () => {
  it('벽 하나를 실측하면 그 길이가 정확히 반영됨', () => {
    const p = loadDefault();
    const id = horizWalls(p)[0].w.id;
    const target = Math.round(wallLen(p, id)) + 137;
    measureWall(p, id, target);
    expect(wallLen(p, id)).toBeCloseTo(target, 0);
    expect(p.walls.find((w) => w.id === id)!.length).toEqual({ value: target, status: 'measured' });
  });

  it('두 번째 실측이 첫 번째 실측을 망가뜨리지 않음 (전체 가로 + 방 가로)', () => {
    const p = loadDefault();
    // 거실 가로(안쪽) 먼저 실측
    const living = room(p, 'room_living');
    const lw = Math.round(roomSize(p, living).innerWidth) + 120;
    let r = solveMeasurements(p, { kind: 'roomW', id: living.id, value: lw });
    applySolve(p, r, { kind: 'roomW', id: living.id, value: lw }, 'measured');
    expect(roomSize(p, room(p, 'room_living')).innerWidth).toBeCloseTo(lw, 0);
    // 안방 가로 실측 → 거실 실측은 유지되어야 함
    const master = room(p, 'room_master');
    const mw = Math.round(roomSize(p, master).innerWidth) - 60;
    r = solveMeasurements(p, { kind: 'roomW', id: master.id, value: mw });
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([]);
    applySolve(p, r, { kind: 'roomW', id: master.id, value: mw }, 'measured');
    expect(roomSize(p, room(p, 'room_master')).innerWidth).toBeCloseTo(mw, 0);
    expect(roomSize(p, room(p, 'room_living')).innerWidth).toBeCloseTo(lw, 0);
  });

  it('추정 구간이 차이를 흡수: 전체 외벽 길이와 그 안의 방을 함께 실측', () => {
    const p = loadDefault();
    const bed1 = room(p, 'room_bed1');
    const bw = Math.round(roomSize(p, bed1).innerWidth) + 200;
    let r = solveMeasurements(p, { kind: 'roomW', id: bed1.id, value: bw });
    applySolve(p, r, { kind: 'roomW', id: bed1.id, value: bw }, 'measured');
    // 가장 긴 가로 외벽(하단)을 원래 길이로 실측 → 작은방1이 커진 만큼 다른 추정 구간이 줄어야 함
    const bottom = horizWalls(p).filter(({ w }) => w.kind === 'exterior').sort((a, b) => b.g.length - a.g.length)[0];
    const orig = loadDefault();
    const origLen = wallLen(orig, bottom.w.id);
    r = solveMeasurements(p, { kind: 'wall', id: bottom.w.id, value: origLen });
    expect(r.ok, r.error).toBe(true);
    applySolve(p, r, { kind: 'wall', id: bottom.w.id, value: origLen }, 'measured');
    expect(wallLen(p, bottom.w.id)).toBeCloseTo(origLen, 0);
    expect(roomSize(p, room(p, 'room_bed1')).innerWidth).toBeCloseTo(bw, 0);
  });

  it('실측값끼리 모순되면 방금 입력한 값을 지키고 모순을 보고 (자동 수정 안 함)', () => {
    const p = loadDefault();
    const living = room(p, 'room_living');
    const lw = Math.round(roomSize(p, living).innerWidth);
    let r = solveMeasurements(p, { kind: 'roomW', id: living.id, value: lw });
    applySolve(p, r, { kind: 'roomW', id: living.id, value: lw }, 'measured');
    // 같은 두 기준선 사이를 다른 값으로: 거실 가로를 +300 으로 다시 측정하되, 기존 값은 '다른 대상'으로 남겨 두기 위해
    // 거실과 같은 기준선에 걸친 벽(있다면)을 실측해 모순을 만든다
    const s = roomSize(p, room(p, 'room_living'));
    const wall = p.walls.find((w) => {
      if (w.kind === 'virtual') return false;
      const g = wallGeom(p, w);
      const xs = [g.a.x, g.b.x].sort((a, b) => a - b);
      return Math.abs(g.a.y - g.b.y) < 1 && Math.abs(xs[0] - s.minX) < 1 && Math.abs(xs[1] - s.maxX) < 1;
    });
    expect(wall, '거실 가로와 같은 기준선의 벽').toBeDefined();
    if (!wall) return;
    const before = wallLen(p, wall.id);
    r = solveMeasurements(p, { kind: 'wall', id: wall.id, value: before + 300 });
    expect(r.ok).toBe(true);
    expect(r.conflicts.length).toBe(1);
    expect(Math.abs(r.conflicts[0].target - r.conflicts[0].actual)).toBeCloseTo(300, 0);
  });

  it('구조가 뒤집히는 값은 적용하지 않고 오류', () => {
    const p = loadDefault();
    const id = horizWalls(p)[0].w.id;
    const r = solveMeasurements(p, { kind: 'wall', id, value: 5 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/뒤집/);
  });

  it('반영 후에도 방 면적이 양수이고 문·창문이 벽 안에 있음', () => {
    const p = loadDefault();
    const master = room(p, 'room_master');
    const mw = Math.round(roomSize(p, master).innerWidth) - 400;
    const r = solveMeasurements(p, { kind: 'roomW', id: master.id, value: mw });
    applySolve(p, r, { kind: 'roomW', id: master.id, value: mw }, 'measured');
    for (const rm of p.rooms) expect(polygonArea(roomPolygon(p, rm)), rm.name).toBeGreaterThan(0);
    const outOfWall = structureIssues(p).filter((i) => i.message.includes('벽 범위'));
    const before = structureIssues(loadDefault()).filter((i) => i.message.includes('벽 범위'));
    expect(outOfWall.length).toBeLessThanOrEqual(before.length);
  });
});

describe('실측값 입력 오류 방지', () => {
  it('비정상적으로 큰 값(오타)은 반영하지 않음', () => {
    const p = loadDefault();
    const r = solveMeasurements(p, { kind: 'roomW', id: 'room_bed1', value: 23000850 });
    expect(r.ok).toBe(false);
    expect(r.moves.size).toBe(0);
  });
});
