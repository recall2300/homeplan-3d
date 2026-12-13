/**
 * 구조 제약 검사 및 변경 영향 분석.
 * 원칙: 충돌을 발견해도 데이터를 임의로 수정하지 않고 경고만 반환한다.
 */
import { applyVertexMoves, openingsOnWall, type VertexMoves, wallLength } from '../models/wall';
import { roomAreaM2, roomSize } from '../models/room';
import { cloneProject, type Project } from './project';

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  message: string;
  refs: { kind: 'wall' | 'room' | 'opening' | 'furniture' | 'fixture' | 'vertex'; id: string }[];
}

export interface WallChange {
  id: string;
  before: number;
  after: number;
  measured: boolean;
}

export interface RoomChange {
  id: string;
  name: string;
  areaBefore: number;
  areaAfter: number;
  widthBefore: number;
  widthAfter: number;
  depthBefore: number;
  depthAfter: number;
}

export interface Impact {
  movedVertices: number;
  walls: WallChange[];
  rooms: RoomChange[];
  /** 변경 후 새로 생기는 문제 (실측값 불일치, 개구부 초과 등) */
  conflicts: Issue[];
}

/** 꼭짓점 이동 계획이 구조에 미치는 영향 (원본은 변경하지 않음) */
export function analyzeMoves(p: Project, moves: VertexMoves): Impact {
  const after = cloneProject(p);
  applyVertexMoves(after, moves);
  const walls: WallChange[] = [];
  for (const w of p.walls) {
    const before = wallLength(p, w);
    const w2 = after.walls.find((x) => x.id === w.id)!;
    const a = wallLength(after, w2);
    if (Math.abs(a - before) > 0.5) {
      walls.push({ id: w.id, before, after: a, measured: w.length.status === 'measured' });
    }
  }
  const rooms: RoomChange[] = [];
  for (const r of p.rooms) {
    const r2 = after.rooms.find((x) => x.id === r.id)!;
    const s1 = roomSize(p, r);
    const s2 = roomSize(after, r2);
    const a1 = roomAreaM2(p, r);
    const a2 = roomAreaM2(after, r2);
    if (
      Math.abs(a1 - a2) > 0.001 ||
      Math.abs(s1.innerWidth - s2.innerWidth) > 0.5 ||
      Math.abs(s1.innerDepth - s2.innerDepth) > 0.5
    ) {
      rooms.push({
        id: r.id,
        name: r.name,
        areaBefore: a1,
        areaAfter: a2,
        widthBefore: s1.innerWidth,
        widthAfter: s2.innerWidth,
        depthBefore: s1.innerDepth,
        depthAfter: s2.innerDepth,
      });
    }
  }
  const beforeIssues = new Set(structureIssues(p).map((i) => i.message));
  const conflicts = structureIssues(after).filter((i) => !beforeIssues.has(i.message));
  // 실측 완료된 벽의 길이가 바뀌는 경우 명시적으로 경고
  for (const wc of walls) {
    if (wc.measured) {
      const msg = `실측 완료된 벽의 길이가 ${Math.round(wc.before)} → ${Math.round(wc.after)} mm 로 바뀝니다`;
      if (!conflicts.some((c) => c.message.includes(wc.id) || c.message === msg)) {
        conflicts.push({ severity: 'warning', message: msg, refs: [{ kind: 'wall', id: wc.id }] });
      }
    }
  }
  return { movedVertices: moves.size, walls, rooms, conflicts };
}

/** 현재 구조의 문제 목록 */
export function structureIssues(p: Project): Issue[] {
  const issues: Issue[] = [];
  const vids = new Set(p.vertices.map((v) => v.id));
  const wallIds = new Set(p.walls.map((w) => w.id));

  for (const w of p.walls) {
    if (!vids.has(w.a) || !vids.has(w.b)) {
      issues.push({ severity: 'error', message: `벽 ${w.id}: 존재하지 않는 꼭짓점 참조`, refs: [{ kind: 'wall', id: w.id }] });
      continue;
    }
    const L = wallLength(p, w);
    if (L < 1) {
      issues.push({ severity: 'error', message: `길이가 0인 벽이 있습니다 (${w.id})`, refs: [{ kind: 'wall', id: w.id }] });
    }
    if (w.length.status === 'measured' && Math.abs(L - w.length.value) > 1) {
      issues.push({
        severity: 'warning',
        message: `벽 실측 ${Math.round(w.length.value).toLocaleString()}mm인데 도면은 ${Math.round(L).toLocaleString()}mm — 다른 실측값과 함께 맞출 수 없습니다. 줄자로 다시 재거나, 틀린 쪽을 ‘추정값’으로 바꾸세요`,
        refs: [{ kind: 'wall', id: w.id }],
      });
    }
    const ops = openingsOnWall(p, w.id);
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      if (o.offset.value < -0.5 || o.offset.value + o.width.value > L + 0.5) {
        issues.push({
          severity: 'warning',
          message: `${o.name ?? (o.type === 'window' ? '창문' : '문')}: 벽 길이(${Math.round(L).toLocaleString()}mm) 밖으로 나가 있습니다 — 실측한 위치·폭이 벽과 맞지 않습니다. 벽 길이나 위치·폭을 다시 확인하세요`,
          refs: [{ kind: 'opening', id: o.id }],
        });
      }
      const next = ops[i + 1];
      if (next && o.offset.value + o.width.value > next.offset.value + 0.5) {
        issues.push({
          severity: 'warning',
          message: `같은 벽의 개구부가 서로 겹칩니다`,
          refs: [
            { kind: 'opening', id: o.id },
            { kind: 'opening', id: next.id },
          ],
        });
      }
      if (w.kind !== 'virtual' && o.sill.value + o.height.value > w.height.value + 0.5) {
        issues.push({
          severity: 'warning',
          message: `${o.name ?? '개구부'}의 상단(${o.sill.value + o.height.value}mm)이 벽 높이(${w.height.value}mm)보다 높습니다`,
          refs: [{ kind: 'opening', id: o.id }],
        });
      }
    }
  }
  for (const o of p.openings) {
    if (!wallIds.has(o.wallId)) {
      issues.push({ severity: 'error', message: `개구부 ${o.id}: 존재하지 않는 벽 참조`, refs: [{ kind: 'opening', id: o.id }] });
    }
  }
  for (const r of p.rooms) {
    const missing = r.vertexIds.filter((id) => !vids.has(id));
    if (missing.length) {
      issues.push({ severity: 'error', message: `${r.name}: 존재하지 않는 꼭짓점 참조`, refs: [{ kind: 'room', id: r.id }] });
      continue;
    }
    if (r.vertexIds.length < 3) {
      issues.push({ severity: 'error', message: `${r.name}: 꼭짓점이 3개 미만입니다`, refs: [{ kind: 'room', id: r.id }] });
      continue;
    }
    const s = roomSize(p, r);
    if (r.innerWidth.status === 'measured' && Math.abs(s.innerWidth - r.innerWidth.value) > 1) {
      issues.push({
        severity: 'warning',
        message: `${r.name}: 실측 가로 ${Math.round(r.innerWidth.value).toLocaleString()}mm인데 도면은 ${Math.round(s.innerWidth).toLocaleString()}mm — 다른 실측값과 함께 맞출 수 없습니다. 줄자로 다시 확인하세요`,
        refs: [{ kind: 'room', id: r.id }],
      });
    }
    if (r.innerDepth.status === 'measured' && Math.abs(s.innerDepth - r.innerDepth.value) > 1) {
      issues.push({
        severity: 'warning',
        message: `${r.name}: 실측 세로 ${Math.round(r.innerDepth.value).toLocaleString()}mm인데 도면은 ${Math.round(s.innerDepth).toLocaleString()}mm — 다른 실측값과 함께 맞출 수 없습니다. 줄자로 다시 확인하세요`,
        refs: [{ kind: 'room', id: r.id }],
      });
    }
    if (r.measuredArea.value > 0) {
      const a = roomAreaM2(p, r);
      if (Math.abs(a - r.measuredArea.value) / r.measuredArea.value > 0.03) {
        issues.push({
          severity: 'warning',
          message: `${r.name}: 입력 면적 ${r.measuredArea.value.toFixed(2)}㎡ 와 형상 면적 ${a.toFixed(2)}㎡ 차이가 3% 이상입니다`,
          refs: [{ kind: 'room', id: r.id }],
        });
      }
    }
    if (r.trayCeiling.enabled && r.trayCeiling.height.value <= r.ceilingHeight.value) {
      issues.push({
        severity: 'warning',
        message: `${r.name}: 우물천장 높이가 기본 천장 높이 이하입니다`,
        refs: [{ kind: 'room', id: r.id }],
      });
    }
  }
  return issues;
}
