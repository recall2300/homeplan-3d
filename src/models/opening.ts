import { type Polygon, type Vec2, add, scale, sectorPolygon, sub } from '../core/geometry';
import { type Opening, type Project, m, uid } from '../core/project';
import { wallGeom } from './wall';

export interface OpeningGeom {
  start: Vec2; // 벽 중심선 위 시작 모서리
  end: Vec2;
  dir: Vec2;
  normal: Vec2; // 열림 방향 법선 (side 반영)
  thickness: number;
}

export function openingGeom(p: Project, o: Opening): OpeningGeom | null {
  const w = p.walls.find((x) => x.id === o.wallId);
  if (!w) return null;
  const g = wallGeom(p, w);
  const start = add(g.a, scale(g.dir, o.offset.value));
  const end = add(g.a, scale(g.dir, o.offset.value + o.width.value));
  return { start, end, dir: g.dir, normal: scale(g.normal, o.side), thickness: w.thickness.value };
}

export interface DoorSwing {
  hinge: Vec2; // 벽면 위 경첩
  closed: Vec2; // 닫힌 문 끝
  open: Vec2; // 90° 열린 문 끝
  radius: number;
  startAngle: number; // rad
  sweep: number; // rad (±π/2)
}

/** 여닫이문의 열림 호 정보 */
export function doorSwing(p: Project, o: Opening): DoorSwing | null {
  if (o.type !== 'door') return null;
  const g = openingGeom(p, o);
  if (!g) return null;
  const face = scale(g.normal, g.thickness / 2);
  const hingeC = o.hinge === 'start' ? g.start : g.end;
  const otherC = o.hinge === 'start' ? g.end : g.start;
  const hinge = add(hingeC, face);
  const closed = add(otherC, face);
  const r = o.width.value;
  const open = add(hinge, scale(g.normal, r));
  const cd = sub(closed, hinge);
  const startAngle = Math.atan2(cd.y, cd.x);
  const endAngle = Math.atan2(g.normal.y, g.normal.x);
  let sweep = endAngle - startAngle;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  return { hinge, closed, open, radius: r, startAngle, sweep };
}

/** 문이 열리는 데 필요한 공간 (부채꼴 다각형, 볼록) */
export function doorSwingPolygon(p: Project, o: Opening): Polygon | null {
  const s = doorSwing(p, o);
  if (!s) return null;
  return sectorPolygon(s.hinge, s.radius, s.startAngle, s.sweep, 10);
}

/** 문 열림에 필요한 면적 (㎡) — 사분원 */
export function doorClearanceArea(o: Opening): number {
  if (o.type !== 'door') return 0;
  return (Math.PI * o.width.value ** 2) / 4 / 1_000_000;
}

export function createOpening(
  wallId: string,
  type: Opening['type'],
  offset: number,
  width: number,
): Opening {
  const isWindow = type === 'window';
  return {
    id: uid(isWindow ? 'win' : 'door'),
    type,
    wallId,
    offset: m(Math.round(offset), 'unmeasured'),
    width: m(width, 'unmeasured'),
    height: m(isWindow ? 1200 : 2100, 'unmeasured'),
    sill: m(isWindow ? 900 : 0, 'unmeasured'),
    hinge: 'start',
    side: 1,
  };
}
