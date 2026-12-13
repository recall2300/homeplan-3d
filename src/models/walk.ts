/**
 * 3D "집 안 걷기" 이동 계산 (DOM/Three 비의존).
 * - 벽(문/개구부 구간 제외)에 몸 반지름보다 가까워지면 막힌다.
 * - 방 바깥(외부)으로는 나갈 수 없다.
 */
import { type Polygon, type Vec2, closestPointOnSegment, dist, pointInPolygon, pointInPolygonInclusive } from '../core/geometry';
import type { Project } from '../core/project';
import { roomPolygon } from './room';
import { wallCollisionPolygons } from './wall';

export const BODY_RADIUS = 250; // mm (카메라가 벽에 너무 붙지 않게)
export const EYE_HEIGHT = 1600; // mm

export interface WalkWorld {
  walls: Polygon[];
  rooms: Polygon[];
}

/** 한 번만 계산해 두고 재사용 (이동마다 벽 다각형을 다시 만들지 않음) */
export function buildWalkWorld(p: Project): WalkWorld {
  return {
    walls: p.walls.flatMap((w) => wallCollisionPolygons(p, w)),
    rooms: p.rooms.map((r) => roomPolygon(p, r)).filter((poly) => poly.length >= 3),
  };
}

function distToPolygon(pt: Vec2, poly: Polygon): number {
  if (pointInPolygon(pt, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    best = Math.min(best, dist(pt, closestPointOnSegment(pt, a, b)));
  }
  return best;
}

/** 이 위치에 서 있을 수 있는지 */
export function canStand(world: WalkWorld, pt: Vec2, radius = BODY_RADIUS): boolean {
  if (!world.rooms.some((r) => pointInPolygonInclusive(pt, r, 1))) return false;
  return !world.walls.some((w) => distToPolygon(pt, w) < radius);
}

/**
 * from → to 로 이동. 막히면 벽을 따라 미끄러지고(축 분리), 그래도 막히면 그 직전에서 멈춘다.
 * 한 번에 최대 100mm씩 나눠 검사해 얇은 벽을 통과하지 않게 한다.
 */
export function walkStep(world: WalkWorld, from: Vec2, to: Vec2, radius = BODY_RADIUS): Vec2 {
  const total = dist(from, to);
  if (total < 0.01) return from;
  const steps = Math.max(1, Math.ceil(total / 100));
  const dx = (to.x - from.x) / steps;
  const dy = (to.y - from.y) / steps;
  let cur = from;
  for (let i = 0; i < steps; i++) {
    const target = { x: cur.x + dx, y: cur.y + dy };
    if (canStand(world, target, radius)) {
      cur = target;
      continue;
    }
    // 벽을 따라 미끄러지기: 한 축만 이동. 둘 다 안 되면(또는 움직임이 없으면) 멈춤
    const slideX = { x: cur.x + dx, y: cur.y };
    const slideY = { x: cur.x, y: cur.y + dy };
    if (Math.abs(dx) > 0.01 && canStand(world, slideX, radius)) cur = slideX;
    else if (Math.abs(dy) > 0.01 && canStand(world, slideY, radius)) cur = slideY;
    else break;
  }
  return cur;
}

/** 방 안에서 서 있을 수 있는 시작점 (중심 근처에서 탐색) */
export function standPointInRoom(world: WalkWorld, center: Vec2, radius = BODY_RADIUS): Vec2 | null {
  if (canStand(world, center, radius)) return center;
  for (let r = 100; r <= 2000; r += 100) {
    for (let a = 0; a < 16; a++) {
      const pt = { x: center.x + Math.cos((a / 16) * Math.PI * 2) * r, y: center.y + Math.sin((a / 16) * Math.PI * 2) * r };
      if (canStand(world, pt, radius)) return pt;
    }
  }
  return null;
}
