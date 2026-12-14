/**
 * 실측값 자동 반영 (DOM 비의존 순수 로직).
 *
 * 직교 평면도에서 꼭짓점의 x 좌표들(세로 기준선)과 y 좌표들(가로 기준선)을 각각 풀어,
 * - 실측 완료된 벽 길이, 방 안쪽 가로/세로를 정확히 맞추고
 * - 남는 차이는 추정 구간에만 나눠 흡수한다 (구간 길이에 비례, 원래 비율 최대 유지).
 * 우선 목표(방금 입력한 값)를 가장 먼저 지키고, 실측값끼리 모순되면 고치지 않고 conflicts 로 보고한다.
 *
 * 수학: 기준선 사이 간격 g 에 대해 min Σ (g_k - g0_k)² / g0_k  s.t.  A g = b
 *       → g = g0 + C Aᵀ λ,  (A C Aᵀ) λ = b - A g0,  C = diag(g0)
 */
import type { Vec2 } from './geometry';
import { type Measured, type Project, cloneProject } from './project';
import { roomPolygon, roomSize } from '../models/room';
import { fitFixturesToWalls } from './fit-fixtures';
import { type VertexMoves, applyVertexMoves, syncWallLengths, wallGeom } from '../models/wall';

export type SizeTarget =
  | { kind: 'wall'; id: string; value: number }
  | { kind: 'roomW' | 'roomD'; id: string; value: number };

export interface SolveConflict {
  label: string;
  target: number;
  /** 다른 실측값들로 계산되는 값 */
  actual: number;
}

export interface SolveResult {
  ok: boolean;
  /** 실패 이유 (ok=false) */
  error?: string;
  moves: VertexMoves;
  conflicts: SolveConflict[];
  /** 평면 좌표 변환 (설비·개구부 위치 이동용) */
  map: (pt: Vec2) => Vec2;
  /** 반영된 실측 조건 수 */
  applied: number;
  /** 직교가 아니어서 자동 반영에서 제외된 실측 벽 */
  skipped: string[];
}

const TOL = 1; // mm: 같은 기준선으로 보는 거리
const MIN_GAP = 20; // mm: 기준선 간격 최소값 (이보다 작아지면 형상이 뒤집힘)
const MAX_LEN = 50000; // mm: 한 치수의 상한 (오타 방지)

interface Axis {
  lines: number[]; // 정렬된 기준선 좌표
  index: (v: number) => number;
}

function buildAxis(values: number[]): Axis {
  const sorted = [...values].sort((a, b) => a - b);
  const lines: number[] = [];
  for (const v of sorted) if (!lines.length || v - lines[lines.length - 1] > TOL) lines.push(v);
  const index = (v: number) => {
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid] + TOL < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return { lines, index };
}

interface Row {
  lo: number; // 간격 인덱스 [lo, hi)
  hi: number;
  value: number; // 기준선 사이 목표 거리
  label: string;
}

/** 간격 구간 [lo,hi) 합 = value 조건들을 풀어 새 기준선 좌표 반환 */
function solveAxis(axis: Axis, rows: Row[]): { lines: number[]; conflicts: SolveConflict[]; applied: number } | { error: string } {
  const n = axis.lines.length - 1;
  if (n <= 0) return { lines: axis.lines.slice(), conflicts: [], applied: 0 };
  const g0 = axis.lines.slice(1).map((v, i) => v - axis.lines[i]);
  // 1) 우선순위 순서로 조건을 받아들이며 독립/모순 판정 (가우스 소거, 행 = 0/1 벡터)
  const basis: { vec: number[]; rhs: number; pivot: number }[] = [];
  const accepted: Row[] = [];
  const conflicts: SolveConflict[] = [];
  for (const r of rows) {
    const vec = new Array(n).fill(0);
    for (let k = r.lo; k < r.hi; k++) vec[k] = 1;
    let rhs = r.value;
    for (const b of basis) {
      const f = vec[b.pivot];
      if (Math.abs(f) > 1e-9) {
        for (let k = 0; k < n; k++) vec[k] -= f * b.vec[k];
        rhs -= f * b.rhs;
      }
    }
    let pivot = -1;
    for (let k = 0; k < n; k++) if (Math.abs(vec[k]) > 1e-9 && (pivot < 0 || Math.abs(vec[k]) > Math.abs(vec[pivot]))) pivot = k;
    if (pivot < 0) {
      // 앞선 조건들로 이미 결정됨: 값이 다르면 모순
      if (Math.abs(rhs) > TOL) conflicts.push({ label: r.label, target: r.value, actual: r.value - rhs });
      continue;
    }
    const pv = vec[pivot];
    for (let k = 0; k < n; k++) vec[k] /= pv;
    rhs /= pv;
    for (const b of basis) {
      const f = b.vec[pivot];
      if (Math.abs(f) > 1e-9) {
        for (let k = 0; k < n; k++) b.vec[k] -= f * vec[k];
        b.rhs -= f * rhs;
      }
    }
    basis.push({ vec, rhs, pivot });
    accepted.push(r);
  }
  // 2) 가중 최소 변경 해: (A C Aᵀ) λ = b - A g0
  const m = accepted.length;
  const g = g0.slice();
  if (m) {
    const M: number[][] = Array.from({ length: m }, () => new Array(m + 1).fill(0));
    for (let i = 0; i < m; i++) {
      const a = accepted[i];
      let ag0 = 0;
      for (let k = a.lo; k < a.hi; k++) ag0 += g0[k];
      M[i][m] = a.value - ag0;
      for (let j = 0; j < m; j++) {
        const b = accepted[j];
        let s = 0;
        for (let k = Math.max(a.lo, b.lo); k < Math.min(a.hi, b.hi); k++) s += g0[k];
        M[i][j] = s;
      }
    }
    const lambda = gaussSolve(M);
    for (let k = 0; k < n; k++) {
      let s = 0;
      for (let i = 0; i < m; i++) if (k >= accepted[i].lo && k < accepted[i].hi) s += lambda[i];
      g[k] = g0[k] + g0[k] * s;
    }
  }
  for (let k = 0; k < n; k++) {
    if (g[k] < MIN_GAP) {
      return { error: `실측값대로 맞추면 ${Math.round(axis.lines[k])}~${Math.round(axis.lines[k + 1])} 구간이 ${Math.round(g[k])}mm 가 되어 구조가 뒤집힙니다. 입력값이나 다른 실측값을 확인하세요.` };
    }
  }
  const lines = [axis.lines[0]];
  for (let k = 0; k < n; k++) lines.push(lines[k] + g[k]);
  return { lines, conflicts, applied: m };
}

function gaussSolve(M: number[][]): number[] {
  const m = M.length;
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k <= m; k++) M[c][k] /= d;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f) for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[m]);
}

/** 원래 기준선 → 새 기준선 구간별 선형 변환 */
function axisMapper(oldL: number[], newL: number[]): (v: number) => number {
  return (v: number) => {
    if (oldL.length === 1) return v + (newL[0] - oldL[0]);
    if (v <= oldL[0]) return v + (newL[0] - oldL[0]);
    const last = oldL.length - 1;
    if (v >= oldL[last]) return v + (newL[last] - oldL[last]);
    let k = 0;
    while (k < last - 1 && v > oldL[k + 1]) k++;
    const t = (v - oldL[k]) / (oldL[k + 1] - oldL[k] || 1);
    return newL[k] + t * (newL[k + 1] - newL[k]);
  };
}

/**
 * 실측값(과 우선 목표)을 모두 만족하도록 꼭짓점 이동을 계산.
 * priority 가 있으면 같은 대상의 기존 실측 조건 대신 priority 값을 가장 먼저 적용한다.
 */
export function solveMeasurements(p: Project, priority?: SizeTarget, nameOf?: (t: SizeTarget) => string): SolveResult {
  const vmap = new Map(p.vertices.map((v) => [v.id, v]));
  const ax = buildAxis(p.vertices.map((v) => v.x));
  const ay = buildAxis(p.vertices.map((v) => v.y));
  const rowsX: Row[] = [];
  const rowsY: Row[] = [];
  const skipped: string[] = [];
  const label = (t: SizeTarget) =>
    nameOf?.(t) ?? (t.kind === 'wall' ? `벽 ${t.id}` : `${p.rooms.find((r) => r.id === t.id)?.name ?? t.id} ${t.kind === 'roomW' ? '가로' : '세로'}`);

  const addTarget = (t: SizeTarget): boolean => {
    if (t.kind === 'wall') {
      const w = p.walls.find((x) => x.id === t.id);
      if (!w) return false;
      const g = wallGeom(p, w, vmap);
      const horiz = Math.abs(g.a.y - g.b.y) <= TOL;
      const vert = Math.abs(g.a.x - g.b.x) <= TOL;
      if (!horiz && !vert) {
        skipped.push(label(t));
        return false;
      }
      const axis = horiz ? ax : ay;
      const i = axis.index(horiz ? g.a.x : g.a.y);
      const j = axis.index(horiz ? g.b.x : g.b.y);
      if (i === j) return false;
      (horiz ? rowsX : rowsY).push({ lo: Math.min(i, j), hi: Math.max(i, j), value: t.value, label: label(t) });
      return true;
    }
    const r = p.rooms.find((x) => x.id === t.id);
    if (!r || roomPolygon(p, r, vmap).length < 3) return false;
    const s = roomSize(p, r);
    const isW = t.kind === 'roomW';
    const axis = isW ? ax : ay;
    const lo = axis.index(isW ? s.minX : s.minY);
    const hi = axis.index(isW ? s.maxX : s.maxY);
    if (lo === hi) return false;
    const wallHalf = isW ? (s.tLeft + s.tRight) / 2 : (s.tTop + s.tBottom) / 2;
    (isW ? rowsX : rowsY).push({ lo, hi, value: t.value + wallHalf, label: label(t) });
    return true;
  };

  const identityMap = (pt: Vec2) => pt;
  if (priority && (!(priority.value > 0) || priority.value > MAX_LEN)) {
    return { ok: false, error: `${Math.round(priority.value).toLocaleString()}mm 는 집 치수로 맞지 않는 값입니다 (최대 ${MAX_LEN.toLocaleString()}mm). 입력값을 확인하세요.`, moves: new Map(), conflicts: [], map: identityMap, applied: 0, skipped };
  }
  const same = (a: SizeTarget, b?: SizeTarget) => !!b && a.kind === b.kind && a.id === b.id;
  if (priority) addTarget(priority);
  for (const w of p.walls) {
    const t: SizeTarget = { kind: 'wall', id: w.id, value: w.length.value };
    if (w.length.status === 'measured' && !same(t, priority)) addTarget(t);
  }
  for (const r of p.rooms) {
    const tw: SizeTarget = { kind: 'roomW', id: r.id, value: r.innerWidth.value };
    const td: SizeTarget = { kind: 'roomD', id: r.id, value: r.innerDepth.value };
    if (r.innerWidth.status === 'measured' && !same(tw, priority)) addTarget(tw);
    if (r.innerDepth.status === 'measured' && !same(td, priority)) addTarget(td);
  }

  const identity = (pt: Vec2) => pt;
  const sx = solveAxis(ax, rowsX);
  if ('error' in sx) return { ok: false, error: sx.error, moves: new Map(), conflicts: [], map: identity, applied: 0, skipped };
  const sy = solveAxis(ay, rowsY);
  if ('error' in sy) return { ok: false, error: sy.error, moves: new Map(), conflicts: [], map: identity, applied: 0, skipped };

  const mx = axisMapper(ax.lines, sx.lines);
  const my = axisMapper(ay.lines, sy.lines);
  const moves: VertexMoves = new Map();
  for (const v of p.vertices) {
    const nx = sx.lines[ax.index(v.x)];
    const ny = sy.lines[ay.index(v.y)];
    // 기준선에 묶인 꼭짓점은 기준선 위치로 (1mm 이내 오차 정리)
    if (Math.abs(nx - v.x) > 0.05 || Math.abs(ny - v.y) > 0.05) moves.set(v.id, { x: nx, y: ny });
  }
  return {
    ok: true,
    moves,
    conflicts: [...sx.conflicts, ...sy.conflicts],
    map: (pt) => ({ x: mx(pt.x), y: my(pt.y) }),
    applied: sx.applied + sy.applied,
    skipped,
  };
}

/**
 * 계산 결과를 프로젝트에 적용 (store.commit 안에서 호출).
 * - 꼭짓점 이동, 고정 설비 위치 변환
 * - 문·창문: 벽을 따라 중심 위치를 변환 (위치가 실측 완료면 유지), 벽 안으로 제한
 * - 우선 목표 값을 기록, 실측이 아닌 벽 길이 기록 갱신
 * 가구는 옮기지 않는다 (배치 검증 경고로만 안내).
 */
export function applySolve(p: Project, r: SolveResult, priority?: SizeTarget, priorityStatus?: Measured['status']): void {
  const before = cloneProject(p);
  const openingCenters = new Map<string, Vec2>();
  for (const o of p.openings) {
    const w = p.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const g = wallGeom(before, w);
    const c = o.offset.value + o.width.value / 2;
    openingCenters.set(o.id, r.map({ x: g.a.x + g.dir.x * c, y: g.a.y + g.dir.y * c }));
  }
  applyVertexMoves(p, r.moves);
  for (const fx of p.fixtures) {
    const rot = ((Math.round(fx.rotation) % 360) + 360) % 360;
    const small = fx.type === 'outlet' || fx.type === 'lan' || fx.type === 'switch';
    if (fx.status === 'measured' || small || rot % 90 !== 0) {
      // 크기 고정: 중심만 이동
      const n = r.map({ x: fx.x, y: fx.y });
      fx.x = Math.round(n.x);
      fx.y = Math.round(n.y);
      continue;
    }
    // 추정 크기 설비: 양 끝을 각각 옮겨 공간이 줄면 같이 줄어듦 (벽을 뚫지 않게)
    const swap = rot === 90 || rot === 270;
    const hw = (swap ? fx.d : fx.w) / 2;
    const hd = (swap ? fx.w : fx.d) / 2;
    const a = r.map({ x: fx.x - hw, y: fx.y - hd });
    const b = r.map({ x: fx.x + hw, y: fx.y + hd });
    const bw = Math.round(b.x - a.x);
    const bd = Math.round(b.y - a.y);
    fx.x = Math.round((a.x + b.x) / 2);
    fx.y = Math.round((a.y + b.y) / 2);
    fx.w = swap ? bd : bw;
    fx.d = swap ? bw : bd;
  }
  for (const o of p.openings) {
    const w = p.walls.find((x) => x.id === o.wallId);
    const c = openingCenters.get(o.id);
    if (!w || !c) continue;
    const g = wallGeom(p, w);
    if (o.offset.status !== 'measured') {
      const along = (c.x - g.a.x) * g.dir.x + (c.y - g.a.y) * g.dir.y;
      o.offset.value = Math.round(along - o.width.value / 2);
    }
    if (o.offset.status !== 'measured' && o.width.value <= g.length) {
      o.offset.value = Math.max(0, Math.min(Math.round(g.length - o.width.value), o.offset.value));
    }
  }
  if (priority) {
    if (priority.kind === 'wall') {
      const w = p.walls.find((x) => x.id === priority.id);
      if (w) w.length = { value: Math.round(priority.value), status: priorityStatus ?? w.length.status };
    } else {
      const room = p.rooms.find((x) => x.id === priority.id);
      if (room) {
        const key = priority.kind === 'roomW' ? 'innerWidth' : 'innerDepth';
        room[key] = { value: Math.round(priority.value), status: priorityStatus ?? room[key].status };
      }
    }
  }
  fitOpeningsToWalls(p);
  fitFixturesToWalls(p);
  syncWallLengths(p);
  for (const room of p.rooms) {
    const s = roomSize(p, room);
    if (room.innerWidth.status !== 'measured') room.innerWidth.value = Math.round(s.innerWidth);
    if (room.innerDepth.status !== 'measured') room.innerDepth.value = Math.round(s.innerDepth);
  }
}

/**
 * 문·창문을 벽 안에 맞춤 (실측 완료 값은 유지).
 * 위치가 추정값이면 벽 안으로 옮기고, 그래도 벽보다 넓으면 폭(추정값일 때만)을 벽에 맞게 줄인다.
 * 반환: 바뀐 개구부 이름 목록
 */
export function fitOpeningsToWalls(p: Project): string[] {
  const changed: string[] = [];
  const MARGIN = 50;
  for (const o of p.openings) {
    const w = p.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const L = wallGeom(p, w).length;
    if (o.offset.value >= -0.5 && o.offset.value + o.width.value <= L + 0.5) continue;
    const before = `${o.offset.value}/${o.width.value}`;
    if (o.width.value > L - MARGIN * 2 && o.width.status !== 'measured') {
      o.width = { value: Math.max(300, Math.round(L - MARGIN * 2)), status: o.width.status };
    }
    if (o.offset.status !== 'measured') {
      o.offset = { value: Math.round(Math.max(0, Math.min(L - o.width.value, o.offset.value))), status: o.offset.status };
    }
    if (`${o.offset.value}/${o.width.value}` !== before) changed.push(o.name ?? (o.type === 'window' ? '창문' : '문'));
  }
  return changed;
}

/** 도면과 다른 '실측 완료' 치수 목록 */
export function measurementMismatches(p: Project): string[] {
  const out: string[] = [];
  for (const w of p.walls) {
    if (w.length.status === 'measured' && Math.abs(wallGeom(p, w).length - w.length.value) > 1) out.push(`벽 ${w.id}`);
  }
  for (const r of p.rooms) {
    if (roomPolygon(p, r).length < 3) continue;
    const s = roomSize(p, r);
    if (r.innerWidth.status === 'measured' && Math.abs(s.innerWidth - r.innerWidth.value) > 1) out.push(`${r.name} 가로`);
    if (r.innerDepth.status === 'measured' && Math.abs(s.innerDepth - r.innerDepth.value) > 1) out.push(`${r.name} 세로`);
  }
  return out;
}

/**
 * 앱을 열 때 정리: 도면과 다른 실측값을 반영하고 문·창문을 벽에 맞춘다.
 * 아무것도 할 게 없으면 null. 적용은 호출 측에서 store.commit 안에서 apply() 호출.
 */
export function planReconcile(p: Project): { summary: string[]; apply: (q: Project) => void } | null {
  const mism = measurementMismatches(p);
  const solve = mism.length ? solveMeasurements(p) : null;
  const useSolve = !!solve && solve.ok && solve.moves.size > 0;
  const outOfRange = (q: Project) =>
    q.openings.filter((o) => {
      const w = q.walls.find((x) => x.id === o.wallId);
      if (!w) return false;
      const L = wallGeom(q, w).length;
      return o.offset.value < -0.5 || o.offset.value + o.width.value > L + 0.5;
    });
  const badBefore = outOfRange(p).map((o) => o.id);
  const probe = cloneProject(p);
  if (useSolve) applySolve(probe, solve!);
  fitOpeningsToWalls(probe);
  const stillBad = new Set(outOfRange(probe).map((o) => o.id));
  const fitted = badBefore.filter((id) => !stillBad.has(id)).map((id) => {
    const o = p.openings.find((x) => x.id === id)!;
    return o.name ?? (o.type === 'window' ? '창문' : '문');
  });
  const summary: string[] = [];
  if (useSolve) summary.push(`실측값 ${mism.length}개를 도면에 반영`);
  if (fitted.length) summary.push(`${[...new Set(fitted)].join(', ')} 위치·폭을 벽에 맞춤`);
  if (!summary.length) return null;
  return {
    summary,
    apply: (q) => {
      if (useSolve) applySolve(q, solve!);
      fitOpeningsToWalls(q);
    },
  };
}
