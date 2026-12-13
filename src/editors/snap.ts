/** 스냅 계산 (순수 함수) */
import { type Vec2, add, dot, scale, snapTo } from '../core/geometry';
import type { Furniture, Project } from '../core/project';
import { furnitureCorners } from '../models/furniture';
import { wallGeom } from '../models/wall';

/**
 * 가구를 가까운 벽면에 붙이는 이동량 계산.
 * 벽 방향과 평행한 가구 변만 대상으로 하고, 가장 가까운 벽면 1개 + 그와 직교하는 벽면 1개까지 적용.
 */
export function wallSnapOffset(p: Project, f: Pick<Furniture, 'x' | 'y' | 'w' | 'd' | 'rotation'>, threshold: number): Vec2 {
  let total: Vec2 = { x: 0, y: 0 };
  let usedNormal: Vec2 | null = null;
  for (let pass = 0; pass < 2; pass++) {
    const corners = furnitureCorners({ ...f, x: f.x + total.x, y: f.y + total.y });
    let best: { shift: Vec2; abs: number; normal: Vec2 } | null = null;
    for (const w of p.walls) {
      if (w.kind === 'virtual') continue;
      const g = wallGeom(p, w);
      if (g.length < 1) continue;
      const n = g.normal;
      if (usedNormal && Math.abs(dot(n, usedNormal)) > 0.1) continue; // 두 번째는 직교 벽만
      // 가구 변이 벽과 평행해야 함
      const rr = ((f.rotation % 90) + 90) % 90;
      const wa = ((Math.atan2(g.dir.y, g.dir.x) * 180) / Math.PI + 360) % 90;
      const angDiff = Math.min(Math.abs(rr - wa), 90 - Math.abs(rr - wa));
      if (angDiff > 1) continue;
      // 벽 방향 투영 범위가 겹쳐야 함
      const us = corners.map((c) => dot(c, g.dir));
      const u0 = dot(g.a, g.dir);
      const u1 = dot(g.b, g.dir);
      const wMin = Math.min(u0, u1) - w.thickness.value / 2;
      const wMax = Math.max(u0, u1) + w.thickness.value / 2;
      if (Math.max(...us) < wMin || Math.min(...us) > wMax) continue;
      const ns = corners.map((c) => dot(c, n));
      const fMin = Math.min(...ns);
      const fMax = Math.max(...ns);
      const c0 = dot(g.a, n);
      const faceA = c0 + w.thickness.value / 2; // +n 쪽 면
      const faceB = c0 - w.thickness.value / 2; // -n 쪽 면
      const cands = [faceA - fMin, faceB - fMax];
      for (const d of cands) {
        if (Math.abs(d) <= threshold && (!best || Math.abs(d) < best.abs)) {
          best = { shift: scale(n, d), abs: Math.abs(d), normal: n };
        }
      }
    }
    if (!best) break;
    total = add(total, best.shift);
    usedNormal = best.normal;
  }
  return total;
}

/** 꼭짓점 드래그 스냅: 격자 + 다른 꼭짓점과 x/y 정렬 */
export function snapVertex(p: Project, vertexId: string, pt: Vec2, step: number, alignTol: number): Vec2 {
  let x = step > 0 ? snapTo(pt.x, step) : pt.x;
  let y = step > 0 ? snapTo(pt.y, step) : pt.y;
  let bx = alignTol;
  let by = alignTol;
  for (const v of p.vertices) {
    if (v.id === vertexId) continue;
    const dx = Math.abs(v.x - pt.x);
    const dy = Math.abs(v.y - pt.y);
    if (dx < bx) {
      bx = dx;
      x = v.x;
    }
    if (dy < by) {
      by = dy;
      y = v.y;
    }
  }
  return { x, y };
}

/** 측정/벽 그리기용 점 스냅: 꼭짓점 > 격자 */
export function snapPoint(p: Project, pt: Vec2, step: number, tol: number): { pt: Vec2; snapped: boolean } {
  let best: Vec2 | null = null;
  let bd = tol;
  for (const v of p.vertices) {
    const d = Math.hypot(v.x - pt.x, v.y - pt.y);
    if (d < bd) {
      bd = d;
      best = { x: v.x, y: v.y };
    }
  }
  if (best) return { pt: best, snapped: true };
  if (step > 0) return { pt: { x: snapTo(pt.x, step), y: snapTo(pt.y, step) }, snapped: false };
  return { pt, snapped: false };
}
