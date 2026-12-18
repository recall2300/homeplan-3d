/**
 * 가구 배치 검증. 충돌이 있어도 가구를 이동시키지 않고 경고만 반환한다.
 */
import {
  type Polygon,
  type Vec2,
  convexOverlapDepth,
  pointInPolygonInclusive,
  polygonDistance,
  rangesOverlap,
} from '../core/geometry';
import { activeFurniture, type Furniture, type Project } from '../core/project';
import { fixtureCorners, fixtureIsObstacle, furnitureCorners, isIgnoredPair, isStackPair } from '../models/furniture';
import { doorSwingPolygon } from '../models/opening';
import { roomAt, roomCeiling, roomPolygon } from '../models/room';
import { wallCollisionPolygons } from '../models/wall';

export type PlacementIssueType =
  | 'furniture-collision'
  | 'wall-collision'
  | 'fixture-collision'
  | 'door-swing'
  | 'ceiling'
  | 'out-of-room'
  | 'clearance';

export interface PlacementIssue {
  type: PlacementIssueType;
  severity: 'error' | 'warning';
  furnitureId: string;
  otherId?: string;
  message: string;
}

const OVERLAP_TOL = 1; // mm, 1mm 이하 겹침은 맞닿음으로 간주

interface Obstacle {
  kind: 'wall' | 'fixture';
  id: string;
  name: string;
  poly: Polygon;
  z0: number;
  z1: number;
}

function obstacles(p: Project): Obstacle[] {
  const res: Obstacle[] = [];
  for (const w of p.walls) {
    for (const poly of wallCollisionPolygons(p, w)) {
      res.push({ kind: 'wall', id: w.id, name: '벽', poly, z0: 0, z1: w.height.value });
    }
  }
  for (const f of p.fixtures) {
    if (!fixtureIsObstacle(f)) continue;
    res.push({ kind: 'fixture', id: f.id, name: f.name, poly: fixtureCorners(f), z0: f.z, z1: f.z + f.h });
  }
  return res;
}

export interface ValidationResult {
  issues: PlacementIssue[];
  byFurniture: Map<string, PlacementIssue[]>;
}

export function validatePlacement(p: Project): ValidationResult {
  const furniture = activeFurniture(p);
  const issues: PlacementIssue[] = [];
  const obs = obstacles(p);
  const corners = new Map<string, Polygon>(furniture.map((f) => [f.id, furnitureCorners(f)]));
  const roomPolys = p.rooms.map((r) => roomPolygon(p, r)).filter((x) => x.length >= 3);
  const doors = p.openings
    .filter((o) => o.type === 'door')
    .map((o) => ({ o, poly: doorSwingPolygon(p, o) }))
    .filter((d): d is { o: (typeof d)['o']; poly: Polygon } => !!d.poly);

  for (const f of furniture) {
    const fc = corners.get(f.id)!;
    const z0 = f.z;
    const z1 = f.z + f.h;

    // 1) 벽/고정 설비 충돌
    for (const ob of obs) {
      if (!rangesOverlap(z0, z1, ob.z0, ob.z1)) continue;
      if (convexOverlapDepth(fc, ob.poly) > OVERLAP_TOL) {
        issues.push({
          type: ob.kind === 'wall' ? 'wall-collision' : 'fixture-collision',
          severity: 'error',
          furnitureId: f.id,
          otherId: ob.id,
          message: ob.kind === 'wall' ? `${f.name}: 벽과 겹칩니다` : `${f.name}: ${ob.name}과(와) 겹칩니다`,
        });
      }
    }

    // 2) 문 열림 영역 (문 높이보다 높이 떠 있는 가구는 제외)
    for (const d of doors) {
      if (z0 >= d.o.height.value) continue;
      if (convexOverlapDepth(fc, d.poly) > OVERLAP_TOL) {
        issues.push({
          type: 'door-swing',
          severity: 'warning',
          furnitureId: f.id,
          otherId: d.o.id,
          message: `${f.name}: ${d.o.name ?? '문'} 열림 영역을 막습니다`,
        });
      }
    }

    // 3) 천장 높이
    const center: Vec2 = { x: f.x, y: f.y };
    const room = roomAt(p, center);
    const ceil = roomCeiling(p, room);
    if (z1 > ceil) {
      issues.push({
        type: 'ceiling',
        severity: 'error',
        furnitureId: f.id,
        message: `${f.name}: 상단 ${Math.round(z1)}mm 가 천장 높이 ${Math.round(ceil)}mm 보다 높습니다`,
      });
    }

    // 4) 방(실내) 경계 이탈: 모든 꼭짓점이 어떤 방 안에 있어야 함
    if (roomPolys.length) {
      const outside = fc.some((c) => !roomPolys.some((rp) => pointInPolygonInclusive(c, rp, 1)));
      if (outside) {
        issues.push({
          type: 'out-of-room',
          severity: 'error',
          furnitureId: f.id,
          message: `${f.name}: 실내 공간 경계를 벗어납니다`,
        });
      }
    }
  }

  // 5) 가구끼리 충돌 + 동선 여유
  for (let i = 0; i < furniture.length; i++) {
    const a = furniture[i];
    const ac = corners.get(a.id)!;
    for (let j = i + 1; j < furniture.length; j++) {
      const b = furniture[j];
      if (isIgnoredPair(a, b) || isStackPair(a, b)) continue;
      const bc = corners.get(b.id)!;
      const zOverlap = rangesOverlap(a.z, a.z + a.h, b.z, b.z + b.h);
      if (zOverlap && convexOverlapDepth(ac, bc) > OVERLAP_TOL) {
        const msg = `${a.name} ↔ ${b.name}: 서로 겹칩니다`;
        issues.push({ type: 'furniture-collision', severity: 'error', furnitureId: a.id, otherId: b.id, message: msg });
        issues.push({ type: 'furniture-collision', severity: 'error', furnitureId: b.id, otherId: a.id, message: msg });
        continue;
      }
      if (a.clearanceCheck && b.clearanceCheck && a.z === 0 && b.z === 0 && p.settings.clearanceMin > 0) {
        const d = polygonDistance(ac, bc).dist;
        if (d > OVERLAP_TOL && d < p.settings.clearanceMin) {
          const msg = `${a.name} ↔ ${b.name}: 간격 ${Math.round(d)}mm (동선 권장 ${p.settings.clearanceMin}mm 미만)`;
          issues.push({ type: 'clearance', severity: 'warning', furnitureId: a.id, otherId: b.id, message: msg });
          issues.push({ type: 'clearance', severity: 'warning', furnitureId: b.id, otherId: a.id, message: msg });
        }
      }
    }
  }

  const byFurniture = new Map<string, PlacementIssue[]>();
  for (const is of issues) {
    const arr = byFurniture.get(is.furnitureId) ?? [];
    arr.push(is);
    byFurniture.set(is.furnitureId, arr);
  }
  return { issues, byFurniture };
}

export interface DistanceInfo {
  dist: number;
  p: Vec2;
  q: Vec2;
  targetName: string;
}

/** 선택한 가구에서 가장 가까운 벽(면)과 가장 가까운 가구까지의 거리 */
export function nearestDistances(p: Project, f: Furniture): { wall: DistanceInfo | null; furniture: DistanceInfo | null } {
  const fc = furnitureCorners(f);
  let wall: DistanceInfo | null = null;
  for (const w of p.walls) {
    for (const poly of wallCollisionPolygons(p, w)) {
      const r = polygonDistance(fc, poly);
      if (!wall || r.dist < wall.dist) wall = { dist: r.dist, p: r.p, q: r.q, targetName: '벽' };
    }
  }
  let furn: DistanceInfo | null = null;
  for (const o of activeFurniture(p)) {
    if (o.id === f.id) continue;
    const r = polygonDistance(fc, furnitureCorners(o));
    if (!furn || r.dist < furn.dist) furn = { dist: r.dist, p: r.p, q: r.q, targetName: o.name };
  }
  return { wall, furniture: furn };
}
