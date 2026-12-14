/**
 * 벽에 박힌 설비를 벽면 안쪽으로 맞춤 (DOM 비의존 순수 로직).
 *
 * 실측값 반영으로 방이 줄면 설비는 위치만 옮겨지고 크기는 그대로라 벽을 뚫을 수 있다.
 * - 추정값(estimated/unmeasured) 설비만, 축 정렬(0/90/180/270°)일 때만 조정
 * - 벽을 뚫은 쪽 끝만 벽면까지 줄임 (반대쪽 끝은 그대로 → 다른 벽에 붙어 있던 면 유지)
 * - 너무 많이 줄어야 하면(절반 이하) 건드리지 않음 → 사용자 확인 필요
 * - 콘센트·스위치·랜·얇은 벽걸이(두께 60 이하), 배관·기둥, 중심이 벽 속인 벽체 수납은 제외 (원래 벽과 겹침)
 */
import type { Fixture, Project } from './project';
import { wallCollisionPolygons } from '../models/wall';

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const SKIP = new Set(['outlet', 'lan', 'switch', 'pipe', 'column']);
const TOL = 1; // mm: 이 이하 겹침은 접촉

function fixtureBox(f: Fixture): Box | null {
  const r = ((Math.round(f.rotation) % 360) + 360) % 360;
  if (r % 90 !== 0) return null;
  const swap = r === 90 || r === 270;
  const hw = (swap ? f.d : f.w) / 2;
  const hd = (swap ? f.w : f.d) / 2;
  return { minX: f.x - hw, maxX: f.x + hw, minY: f.y - hd, maxY: f.y + hd };
}

function setBox(f: Fixture, b: Box): void {
  const r = ((Math.round(f.rotation) % 360) + 360) % 360;
  const swap = r === 90 || r === 270;
  const bw = Math.round(b.maxX - b.minX);
  const bd = Math.round(b.maxY - b.minY);
  f.x = (b.minX + b.maxX) / 2;
  f.y = (b.minY + b.maxY) / 2;
  f.w = swap ? bd : bw;
  f.d = swap ? bw : bd;
}

/** 축 정렬 직사각형 벽 조각들 */
function wallBoxes(p: Project): Box[] {
  const out: Box[] = [];
  for (const w of p.walls) {
    if (w.kind === 'virtual') continue;
    for (const poly of wallCollisionPolygons(p, w)) {
      const xs = poly.map((q) => q.x);
      const ys = poly.map((q) => q.y);
      const b = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
      // 기울어진 벽(축 정렬이 아님)은 제외
      const axis = poly.every((q) => (Math.abs(q.x - b.minX) < 0.5 || Math.abs(q.x - b.maxX) < 0.5) && (Math.abs(q.y - b.minY) < 0.5 || Math.abs(q.y - b.maxY) < 0.5));
      if (axis) out.push(b);
    }
  }
  return out;
}

/** 벽면 맞춤 대상: 추정 크기의 바닥/벽 붙박이 설비 */
export function isFittable(f: Fixture): boolean {
  return !SKIP.has(f.type) && f.status !== 'measured' && Math.min(f.w, f.d) > 60;
}

/** 조정한 설비 이름 목록 */
export function fitFixturesToWalls(p: Project): string[] {
  const walls = wallBoxes(p);
  const changed: string[] = [];
  for (const f of p.fixtures) {
    if (!isFittable(f)) continue;
    const orig = fixtureBox(f);
    if (!orig) continue;
    if (walls.some((w) => f.x > w.minX && f.x < w.maxX && f.y > w.minY && f.y < w.maxY)) continue; // 벽 속 수납
    const b = { ...orig };
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (const w of walls) {
        const ox = Math.min(b.maxX, w.maxX) - Math.max(b.minX, w.minX);
        const oy = Math.min(b.maxY, w.maxY) - Math.max(b.minY, w.minY);
        if (ox <= TOL || oy <= TOL) continue;
        const vertical = w.maxX - w.minX < w.maxY - w.minY;
        if (vertical) {
          if ((b.minX + b.maxX) / 2 < (w.minX + w.maxX) / 2) b.maxX = w.minX;
          else b.minX = w.maxX;
        } else if ((b.minY + b.maxY) / 2 < (w.minY + w.maxY) / 2) b.maxY = w.minY;
        else b.minY = w.maxY;
        moved = true;
      }
      if (!moved) break;
    }
    const ow = orig.maxX - orig.minX;
    const od = orig.maxY - orig.minY;
    const nw = b.maxX - b.minX;
    const nd = b.maxY - b.minY;
    if (Math.abs(nw - ow) < 0.5 && Math.abs(nd - od) < 0.5) continue;
    if (nw < ow * 0.5 || nd < od * 0.5 || nw < 50 || nd < 50) continue; // 너무 많이 줄어듦: 그대로 둠
    setBox(f, b);
    changed.push(f.name);
  }
  return changed;
}
