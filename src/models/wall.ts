import {
  type Vec2,
  add,
  dist,
  distPointSegment,
  dot,
  lerp,
  normalize,
  perp,
  scale,
  sub,
  thickSegment,
  type Polygon,
} from '../core/geometry';
import { type Opening, type Project, type Vertex, type Wall, m, uid } from '../core/project';

export interface WallGeom {
  a: Vec2;
  b: Vec2;
  dir: Vec2; // a→b 단위 벡터
  normal: Vec2; // +90° 법선
  length: number;
}

export function getVertex(p: Project, id: string): Vertex {
  const vx = p.vertices.find((x) => x.id === id);
  if (!vx) throw new Error(`꼭짓점을 찾을 수 없음: ${id}`);
  return vx;
}

export function wallGeom(p: Project, w: Wall, vmap?: Map<string, Vertex>): WallGeom {
  const a = vmap ? vmap.get(w.a)! : getVertex(p, w.a);
  const b = vmap ? vmap.get(w.b)! : getVertex(p, w.b);
  const A = { x: a.x, y: a.y };
  const B = { x: b.x, y: b.y };
  const dir = normalize(sub(B, A));
  return { a: A, b: B, dir, normal: perp(dir), length: dist(A, B) };
}

export function wallLength(p: Project, w: Wall): number {
  return wallGeom(p, w).length;
}

export function wallsAtVertex(p: Project, vertexId: string): Wall[] {
  return p.walls.filter((w) => w.a === vertexId || w.b === vertexId);
}

export function openingsOnWall(p: Project, wallId: string): Opening[] {
  return p.openings.filter((o) => o.wallId === wallId).sort((a, b) => a.offset.value - b.offset.value);
}

/** 벽 전체 사각형 (모서리를 t/2만큼 연장하면 L자 모서리가 깔끔하게 채워짐) */
export function wallPolygon(p: Project, w: Wall, extend = false): Polygon {
  const g = wallGeom(p, w);
  return thickSegment(g.a, g.b, w.thickness.value, extend ? w.thickness.value / 2 : 0);
}

export interface WallPiece {
  u0: number; // 벽 시작점 기준 거리
  u1: number;
  z0: number;
  z1: number;
}

/**
 * 3D용 벽 조각: 개구부를 피해 상자 조각으로 분할 (CSG 불필요).
 * height: 렌더링에 사용할 벽 높이 (시각화 높이 옵션 반영)
 */
export function wallPieces3D(p: Project, w: Wall, height: number): WallPiece[] {
  const g = wallGeom(p, w);
  const L = g.length;
  const ops = openingsOnWall(p, w.id);
  const pieces: WallPiece[] = [];
  let cursor = 0;
  for (const o of ops) {
    const s = Math.max(0, Math.min(L, o.offset.value));
    const e = Math.max(0, Math.min(L, o.offset.value + o.width.value));
    if (e <= s) continue;
    if (s > cursor) pieces.push({ u0: cursor, u1: s, z0: 0, z1: height });
    const bottom = Math.min(height, o.type === 'window' ? o.sill.value : 0);
    const top = Math.min(height, bottom + o.height.value);
    if (bottom > 0) pieces.push({ u0: s, u1: e, z0: 0, z1: bottom });
    if (top < height) pieces.push({ u0: s, u1: e, z0: top, z1: height });
    cursor = Math.max(cursor, e);
  }
  if (cursor < L) pieces.push({ u0: cursor, u1: L, z0: 0, z1: height });
  return pieces;
}

/** 2D용: 모든 개구부를 비운 벽 실체 구간 [u0,u1] */
export function wallSolidRanges(p: Project, w: Wall, includeTypes?: Opening['type'][]): [number, number][] {
  const g = wallGeom(p, w);
  const L = g.length;
  const ops = openingsOnWall(p, w.id).filter((o) => !includeTypes || includeTypes.includes(o.type));
  const res: [number, number][] = [];
  let cursor = 0;
  for (const o of ops) {
    const s = Math.max(0, Math.min(L, o.offset.value));
    const e = Math.max(0, Math.min(L, o.offset.value + o.width.value));
    if (s > cursor) res.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < L) res.push([cursor, L]);
  return res;
}

/** 충돌 검사용 벽 다각형: 문/개구부 부분은 통과 가능, 창문은 벽 유지 */
export function wallCollisionPolygons(p: Project, w: Wall): Polygon[] {
  if (w.kind === 'virtual') return [];
  const g = wallGeom(p, w);
  return wallSolidRanges(p, w, ['door', 'sliding', 'opening']).map(([u0, u1]) =>
    thickSegment(add(g.a, scale(g.dir, u0)), add(g.a, scale(g.dir, u1)), w.thickness.value),
  );
}

/** 좌표에 가장 가까운 벽 (거리 tol 이내) */
export function findWallNear(p: Project, pt: Vec2, tol: number, includeVirtual = true): Wall | null {
  let best: Wall | null = null;
  let bestD = tol;
  for (const w of p.walls) {
    if (!includeVirtual && w.kind === 'virtual') continue;
    const g = wallGeom(p, w);
    const d = distPointSegment(pt, g.a, g.b);
    if (d <= bestD) {
      bestD = d;
      best = w;
    }
  }
  return best;
}

export function findVertexNear(p: Project, pt: Vec2, tol: number): Vertex | null {
  let best: Vertex | null = null;
  let bestD = tol;
  for (const vx of p.vertices) {
    const d = dist(pt, vx);
    if (d <= bestD) {
      bestD = d;
      best = vx;
    }
  }
  return best;
}

// ───────────────────────── 꼭짓점 이동 계획 ─────────────────────────

/** 꼭짓점 id → 새 좌표 */
export type VertexMoves = Map<string, Vec2>;

export type StretchMode = 'stretch' | 'vertex';

/**
 * 벽 길이 변경 계획.
 * - anchor: 고정할 끝점 ('a' 이면 b가 움직임)
 * - mode 'vertex': 반대쪽 끝 꼭짓점만 이동 (연결된 벽이 기울 수 있음)
 * - mode 'stretch': 벽 방향으로 이동 끝점 너머의 모든 꼭짓점을 함께 이동 (직교 구조 유지, CAD의 stretch)
 */
export function planWallLength(
  p: Project,
  wallId: string,
  newLength: number,
  anchor: 'a' | 'b',
  mode: StretchMode,
): VertexMoves {
  const w = p.walls.find((x) => x.id === wallId);
  if (!w) throw new Error('벽 없음');
  const g = wallGeom(p, w);
  const delta = newLength - g.length;
  const moves: VertexMoves = new Map();
  if (Math.abs(delta) < 0.01 || g.length < 1e-6) return moves;
  // 움직이는 끝의 바깥 방향
  const outward = anchor === 'a' ? g.dir : scale(g.dir, -1);
  const movingId = anchor === 'a' ? w.b : w.a;
  const movingPt = anchor === 'a' ? g.b : g.a;
  if (mode === 'vertex') {
    moves.set(movingId, add(movingPt, scale(outward, delta)));
    return moves;
  }
  return stretchMoves(p, movingPt, outward, delta);
}

/**
 * 기준점(origin)에서 방향(outward) 쪽에 있는 모든 꼭짓점을 delta만큼 이동.
 * 기준선 위(허용오차 1mm)의 꼭짓점도 포함된다.
 */
export function stretchMoves(p: Project, origin: Vec2, outward: Vec2, delta: number, tol = 1): VertexMoves {
  const moves: VertexMoves = new Map();
  const th = dot(origin, outward) - tol;
  const shift = scale(outward, delta);
  for (const vx of p.vertices) {
    if (dot(vx, outward) >= th) moves.set(vx.id, add(vx, shift));
  }
  return moves;
}

/** 이동 계획 적용 (고정 설비도 같은 영역이면 함께 이동하도록 선택 가능) */
export function applyVertexMoves(p: Project, moves: VertexMoves): void {
  for (const vx of p.vertices) {
    const n = moves.get(vx.id);
    if (n) {
      vx.x = round01(n.x);
      vx.y = round01(n.y);
    }
  }
}

const round01 = (x: number) => Math.round(x * 10) / 10;

/** 벽 기록 길이(length.value)를 형상과 동기화. 실측 완료된 값은 유지(충돌 검사 대상) */
export function syncWallLengths(p: Project): void {
  for (const w of p.walls) {
    if (w.length.status !== 'measured') w.length.value = Math.round(wallLength(p, w));
  }
}

// ───────────────────────── 구조 편집 ─────────────────────────

/** 벽을 offset 위치에서 분할. 새 꼭짓점 id 반환. 방 폴리곤에도 꼭짓점을 삽입하고 개구부를 재배정 */
export function splitWall(p: Project, wallId: string, offset: number): string | null {
  const w = p.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const g = wallGeom(p, w);
  if (offset <= 1 || offset >= g.length - 1) return null;
  const pt = lerp(g.a, g.b, offset / g.length);
  const nv: Vertex = { id: uid('v'), x: round01(pt.x), y: round01(pt.y) };
  p.vertices.push(nv);
  const w2: Wall = {
    ...JSON.parse(JSON.stringify(w)),
    id: uid('w'),
    a: nv.id,
    b: w.b,
  };
  w.b = nv.id;
  w.length = m(Math.round(offset), w.length.status === 'measured' ? 'estimated' : w.length.status);
  w2.length = m(Math.round(g.length - offset), w.length.status);
  p.walls.push(w2);
  for (const o of p.openings) {
    if (o.wallId !== w.id) continue;
    if (o.offset.value >= offset) {
      o.wallId = w2.id;
      o.offset.value = o.offset.value - offset;
    }
  }
  insertVertexIntoRooms(p, g.a, g.b, w.a, w2.b, nv.id);
  return nv.id;
}

/** 두 꼭짓점 사이 변을 가진 방 폴리곤에 새 꼭짓점 삽입 */
function insertVertexIntoRooms(p: Project, _a: Vec2, _b: Vec2, aId: string, bId: string, newId: string): void {
  for (const r of p.rooms) {
    const ids = r.vertexIds;
    for (let i = 0; i < ids.length; i++) {
      const j = (i + 1) % ids.length;
      if ((ids[i] === aId && ids[j] === bId) || (ids[i] === bId && ids[j] === aId)) {
        ids.splice(i + 1, 0, newId);
        break;
      }
    }
  }
}

/**
 * 두 점 사이에 벽 추가. 기존 꼭짓점과 가까우면 재사용, 기존 벽 위의 점이면 그 벽을 분할(T 접합).
 */
export function addWall(
  p: Project,
  from: Vec2,
  to: Vec2,
  opts: { thickness: number; height: number; kind: Wall['kind'] },
  snapTol = 30,
): Wall | null {
  if (dist(from, to) < 10) return null;
  const aId = ensureVertexAt(p, from, snapTol);
  const bId = ensureVertexAt(p, to, snapTol);
  if (aId === bId) return null;
  if (p.walls.some((w) => (w.a === aId && w.b === bId) || (w.a === bId && w.b === aId))) return null;
  const wall: Wall = {
    id: uid('w'),
    a: aId,
    b: bId,
    kind: opts.kind,
    thickness: m(opts.kind === 'virtual' ? 0 : opts.thickness, 'unmeasured'),
    height: m(opts.height, 'estimated'),
    length: m(0, 'unmeasured'),
  };
  p.walls.push(wall);
  wall.length.value = Math.round(wallLength(p, wall));
  return wall;
}

function ensureVertexAt(p: Project, pt: Vec2, tol: number): string {
  const ex = findVertexNear(p, pt, tol);
  if (ex) return ex.id;
  const w = findWallNear(p, pt, tol);
  if (w) {
    const g = wallGeom(p, w);
    const off = dot(sub(pt, g.a), g.dir);
    const id = splitWall(p, w.id, off);
    if (id) return id;
  }
  const nv: Vertex = { id: uid('v'), x: round01(pt.x), y: round01(pt.y) };
  p.vertices.push(nv);
  return nv.id;
}

/** 벽 삭제: 벽 위 개구부 삭제, 어디에도 쓰이지 않는 꼭짓점 정리 */
export function deleteWall(p: Project, wallId: string): void {
  p.walls = p.walls.filter((w) => w.id !== wallId);
  p.openings = p.openings.filter((o) => o.wallId !== wallId);
  removeOrphanVertices(p);
}

export function removeOrphanVertices(p: Project): void {
  const used = new Set<string>();
  for (const w of p.walls) {
    used.add(w.a);
    used.add(w.b);
  }
  for (const r of p.rooms) r.vertexIds.forEach((id) => used.add(id));
  p.vertices = p.vertices.filter((vx) => used.has(vx.id));
}

/** 벽 면(두께 반영)의 두 선분 */
export function wallFaces(p: Project, w: Wall): [Vec2, Vec2][] {
  const g = wallGeom(p, w);
  const n = scale(g.normal, w.thickness.value / 2);
  return [
    [add(g.a, n), add(g.b, n)],
    [sub(g.a, n), sub(g.b, n)],
  ];
}
