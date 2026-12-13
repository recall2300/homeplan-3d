/** 순수 기하 계산 (mm 단위). DOM/Three.js 의존 없음 → 테스트 용이 */

export interface Vec2 {
  x: number;
  y: number;
}

export type Polygon = Vec2[];

export const EPS = 1e-6;

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

export function normalize(a: Vec2): Vec2 {
  const l = len(a);
  return l < EPS ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

/** 법선: 방향 벡터를 +90° 회전 (화면 좌표에서는 시계 방향) */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

export function rotate(p: Vec2, deg: number): Vec2 {
  const r = deg2rad(deg);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** 각도를 [0, 360) 범위로 정규화 */
export function normAngle(deg: number): number {
  const a = deg % 360;
  return a < 0 ? a + 360 : a;
}

/** 부호 있는 면적 (화면 좌표 y-down에서 양수 = 시계 방향) */
export function signedArea(poly: Polygon): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export const polygonArea = (poly: Polygon): number => Math.abs(signedArea(poly));

export function polygonCentroid(poly: Polygon): Vec2 {
  const a = signedArea(poly);
  if (Math.abs(a) < EPS) {
    const n = poly.length || 1;
    return {
      x: poly.reduce((s, p) => s + p.x, 0) / n,
      y: poly.reduce((s, p) => s + p.y, 0) / n,
    };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function bbox(points: Vec2[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/** 점이 다각형 내부에 있는지 (ray casting). 경계 위는 결과가 불확정 → onBoundary 별도 사용 */
export function pointInPolygon(p: Vec2, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** 경계 포함 내부 판정 */
export function pointInPolygonInclusive(p: Vec2, poly: Polygon, tol = 0.5): boolean {
  if (pointInPolygon(p, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    if (distPointSegment(p, poly[i], poly[(i + 1) % poly.length]) <= tol) return true;
  }
  return false;
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < EPS) return { ...a };
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return lerp(a, b, t);
}

export function distPointSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return dist(p, closestPointOnSegment(p, a, b));
}

/** 선분 교차 (끝점 접촉 포함) */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const on = (p: Vec2, q: Vec2, r: Vec2) =>
    Math.min(p.x, q.x) - EPS <= r.x &&
    r.x <= Math.max(p.x, q.x) + EPS &&
    Math.min(p.y, q.y) - EPS <= r.y &&
    r.y <= Math.max(p.y, q.y) + EPS;
  if (Math.abs(d1) < EPS && on(a, b, c)) return true;
  if (Math.abs(d2) < EPS && on(a, b, d)) return true;
  if (Math.abs(d3) < EPS && on(c, d, a)) return true;
  if (Math.abs(d4) < EPS && on(c, d, b)) return true;
  return false;
}

/** 두 선분 사이 최근접 점 쌍 */
export function closestPointsSegments(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
): { p: Vec2; q: Vec2; dist: number } {
  if (segmentsIntersect(a, b, c, d)) {
    // 교차점 근사: 아무 공통점 (거리 0)
    const p = closestPointOnSegment(c, a, b);
    return { p, q: p, dist: 0 };
  }
  const cands = [
    { p: a, q: closestPointOnSegment(a, c, d) },
    { p: b, q: closestPointOnSegment(b, c, d) },
    { p: closestPointOnSegment(c, a, b), q: c },
    { p: closestPointOnSegment(d, a, b), q: d },
  ];
  let best = cands[0];
  let bestD = dist(best.p, best.q);
  for (const c2 of cands) {
    const dd = dist(c2.p, c2.q);
    if (dd < bestD) {
      best = c2;
      bestD = dd;
    }
  }
  return { p: best.p, q: best.q, dist: bestD };
}

/**
 * 두 다각형 사이 최소 거리와 최근접 점 (겹치면 0).
 */
export function polygonDistance(
  A: Polygon,
  B: Polygon,
): { dist: number; p: Vec2; q: Vec2 } {
  let best = { dist: Infinity, p: A[0], q: B[0] };
  for (let i = 0; i < A.length; i++) {
    const a1 = A[i];
    const a2 = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const r = closestPointsSegments(a1, a2, B[j], B[(j + 1) % B.length]);
      if (r.dist < best.dist) best = r;
    }
  }
  if (best.dist > 0) {
    // 한쪽이 다른 쪽 내부에 완전히 포함된 경우
    if (pointInPolygon(A[0], B) || pointInPolygon(B[0], A)) {
      return { dist: 0, p: A[0], q: A[0] };
    }
  }
  return best;
}

/**
 * 볼록 다각형 SAT 충돌 판정.
 * 반환값: 겹침 깊이(> tol 이면 충돌). 분리되어 있으면 0 이하.
 * 접촉(면이 맞닿음)은 충돌로 보지 않는다.
 */
export function convexOverlapDepth(A: Polygon, B: Polygon): number {
  let minOverlap = Infinity;
  const polys = [A, B];
  for (const P of polys) {
    for (let i = 0; i < P.length; i++) {
      const e = sub(P[(i + 1) % P.length], P[i]);
      if (len(e) < EPS) continue;
      const axis = normalize(perp(e));
      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of A) {
        const d = dot(p, axis);
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of B) {
        const d = dot(p, axis);
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return overlap;
      if (overlap < minOverlap) minOverlap = overlap;
    }
  }
  return minOverlap;
}

export function convexPolygonsOverlap(A: Polygon, B: Polygon, tol = 0.5): boolean {
  return convexOverlapDepth(A, B) > tol;
}

/** 회전된 직사각형(OBB) 꼭짓점. rotation은 도(°), 화면 기준 시계 방향 */
export function rectCorners(cx: number, cy: number, w: number, d: number, rotation: number): Polygon {
  const hw = w / 2;
  const hd = d / 2;
  const local = [v(-hw, -hd), v(hw, -hd), v(hw, hd), v(-hw, hd)];
  return local.map((p) => add(rotate(p, rotation), v(cx, cy)));
}

/** 두께가 있는 선분을 직사각형 다각형으로 */
export function thickSegment(a: Vec2, b: Vec2, thickness: number, extendEnds = 0): Polygon {
  const dir = normalize(sub(b, a));
  const n = scale(perp(dir), thickness / 2);
  const a2 = sub(a, scale(dir, extendEnds));
  const b2 = add(b, scale(dir, extendEnds));
  return [add(a2, n), add(b2, n), sub(b2, n), sub(a2, n)];
}

/** 부채꼴(볼록, 각도 ≤ 180°) 다각형 근사. 문 열림 영역 */
export function sectorPolygon(
  center: Vec2,
  radius: number,
  startAngleRad: number,
  sweepRad: number,
  segments = 8,
): Polygon {
  const pts: Polygon = [{ ...center }];
  for (let i = 0; i <= segments; i++) {
    const t = startAngleRad + (sweepRad * i) / segments;
    pts.push(v(center.x + radius * Math.cos(t), center.y + radius * Math.sin(t)));
  }
  return pts;
}

/** 수직 구간 [a1,a2]와 [b1,b2] 겹침 여부 (접촉 제외) */
export function rangesOverlap(a1: number, a2: number, b1: number, b2: number, tol = 0.5): boolean {
  return Math.min(a2, b2) - Math.max(a1, b1) > tol;
}

export function snapTo(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.round(value / step) * step;
}

/** mm² → ㎡ */
export const mm2ToM2 = (a: number): number => a / 1_000_000;
/** ㎡ → 평 */
export const m2ToPyeong = (a: number): number => a / 3.305785;

export function formatMm(v: number): string {
  return `${Math.round(v).toLocaleString('ko-KR')}`;
}
