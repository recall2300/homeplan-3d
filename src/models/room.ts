import {
  type Polygon,
  type Vec2,
  bbox,
  mm2ToM2,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
} from '../core/geometry';
import type { Project, Room, Vertex } from '../core/project';
import { type VertexMoves, stretchMoves, wallGeom } from './wall';

export function roomPolygon(p: Project, r: Room, vmap?: Map<string, Vertex>): Polygon {
  const map = vmap ?? new Map(p.vertices.map((x) => [x.id, x]));
  const pts: Polygon = [];
  for (const id of r.vertexIds) {
    const vx = map.get(id);
    if (vx) pts.push({ x: vx.x, y: vx.y });
  }
  return pts;
}

/** 중심선 기준 면적 (mm²) */
export function roomAreaCenterline(p: Project, r: Room): number {
  return polygonArea(roomPolygon(p, r));
}

/** 벽면 기준(실내) 면적 근사 (㎡): 중심선 면적 - 둘레 × 평균 반두께 */
export function roomAreaM2(p: Project, r: Room): number {
  const poly = roomPolygon(p, r);
  const area = polygonArea(poly);
  let deduct = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const t = edgeWallThickness(p, a, b);
    deduct += (Math.hypot(b.x - a.x, b.y - a.y) * t) / 2;
  }
  return mm2ToM2(Math.max(0, area - deduct));
}

export function roomCentroid(p: Project, r: Room): Vec2 {
  return polygonCentroid(roomPolygon(p, r));
}

/** 방 경계의 한 변 위에 놓인 벽의 두께 (가상 경계는 0) */
function edgeWallThickness(p: Project, a: Vec2, b: Vec2): number {
  let t = 0;
  const minX = Math.min(a.x, b.x) - 1;
  const maxX = Math.max(a.x, b.x) + 1;
  const minY = Math.min(a.y, b.y) - 1;
  const maxY = Math.max(a.y, b.y) + 1;
  for (const w of p.walls) {
    if (w.kind === 'virtual') continue;
    const g = wallGeom(p, w);
    // 벽이 변과 같은 직선 위에 있고 겹치는지
    const colA = Math.abs((b.x - a.x) * (g.a.y - a.y) - (b.y - a.y) * (g.a.x - a.x));
    const colB = Math.abs((b.x - a.x) * (g.b.y - a.y) - (b.y - a.y) * (g.b.x - a.x));
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (colA / L > 1 || colB / L > 1) continue;
    const mid = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
    if (mid.x < minX || mid.x > maxX || mid.y < minY || mid.y > maxY) continue;
    t = Math.max(t, w.thickness.value);
  }
  return t;
}

export interface RoomSize {
  /** 중심선 bbox */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** 벽면 기준 내부 가로/세로 (bbox의 양쪽 경계 벽 두께 반영) */
  innerWidth: number;
  innerDepth: number;
  tLeft: number;
  tRight: number;
  tTop: number;
  tBottom: number;
}

export function roomSize(p: Project, r: Room): RoomSize {
  const poly = roomPolygon(p, r);
  const b = bbox(poly);
  const side = (pred: (a: Vec2, c: Vec2) => boolean) => {
    let t = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const c = poly[(i + 1) % poly.length];
      if (pred(a, c)) t = Math.max(t, edgeWallThickness(p, a, c));
    }
    return t;
  };
  const near = (x: number, y: number) => Math.abs(x - y) < 1;
  const tLeft = side((a, c) => near(a.x, b.minX) && near(c.x, b.minX));
  const tRight = side((a, c) => near(a.x, b.maxX) && near(c.x, b.maxX));
  const tTop = side((a, c) => near(a.y, b.minY) && near(c.y, b.minY));
  const tBottom = side((a, c) => near(a.y, b.maxY) && near(c.y, b.maxY));
  return {
    ...b,
    innerWidth: b.maxX - b.minX - (tLeft + tRight) / 2,
    innerDepth: b.maxY - b.minY - (tTop + tBottom) / 2,
    tLeft,
    tRight,
    tTop,
    tBottom,
  };
}

/**
 * 방 내부 가로(axis x) 또는 세로(axis y)를 변경하는 이동 계획.
 * anchor 'min' : 왼쪽/위쪽 고정, 오른쪽/아래쪽 경계를 이동.
 * 경계선 너머의 꼭짓점을 함께 이동(stretch)하므로 인접 방은 크기가 유지되고 위치만 이동한다.
 */
export function planRoomResize(
  p: Project,
  roomId: string,
  axis: 'x' | 'y',
  newInner: number,
  anchor: 'min' | 'max',
): VertexMoves {
  const r = p.rooms.find((x) => x.id === roomId);
  if (!r) throw new Error('방 없음');
  const s = roomSize(p, r);
  const cur = axis === 'x' ? s.innerWidth : s.innerDepth;
  const delta = newInner - cur;
  if (Math.abs(delta) < 0.01) return new Map();
  if (axis === 'x') {
    return anchor === 'min'
      ? stretchMoves(p, { x: s.maxX, y: 0 }, { x: 1, y: 0 }, delta)
      : stretchMoves(p, { x: s.minX, y: 0 }, { x: -1, y: 0 }, delta);
  }
  return anchor === 'min'
    ? stretchMoves(p, { x: 0, y: s.maxY }, { x: 0, y: 1 }, delta)
    : stretchMoves(p, { x: 0, y: s.minY }, { x: 0, y: -1 }, delta);
}

/** 점을 포함하는 방 (작은 방 우선) */
export function roomAt(p: Project, pt: Vec2): Room | null {
  let best: Room | null = null;
  let bestA = Infinity;
  for (const r of p.rooms) {
    const poly = roomPolygon(p, r);
    if (poly.length >= 3 && pointInPolygon(pt, poly)) {
      const a = polygonArea(poly);
      if (a < bestA) {
        bestA = a;
        best = r;
      }
    }
  }
  return best;
}

/** 방의 실제 천장 높이 (우물천장 제외) */
export function roomCeiling(p: Project, r: Room | null): number {
  return r ? r.ceilingHeight.value : p.defaultCeilingHeight.value;
}

/** 방과 관련된(경계 위에 있는) 벽 id 목록 */
export function roomWallIds(p: Project, r: Room): Set<string> {
  const ids = new Set(r.vertexIds);
  const res = new Set<string>();
  for (const w of p.walls) {
    if (ids.has(w.a) && ids.has(w.b)) res.add(w.id);
  }
  return res;
}
