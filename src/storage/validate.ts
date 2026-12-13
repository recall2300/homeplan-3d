/** 불러온 JSON 유효성 검사 (외부 라이브러리 없이 필요한 범위만 검사) */
import type { Project } from '../core/project';

export interface ValidationReport {
  ok: boolean;
  errors: string[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isMeasured = (x: unknown) =>
  isObj(x) && isNum(x.value) && ['unmeasured', 'estimated', 'measured'].includes(x.status as string);

export function validateProject(data: unknown): ValidationReport {
  const errors: string[] = [];
  const err = (m: string) => {
    if (errors.length < 30) errors.push(m);
  };
  if (!isObj(data)) return { ok: false, errors: ['최상위 값이 객체가 아닙니다'] };
  const d = data;
  if (!isNum(d.schemaVersion)) err('schemaVersion 이 없습니다');
  if (!isStr(d.id)) err('id 가 없습니다');
  if (!isObj(d.info) || !isStr(d.info.name)) err('info.name 이 없습니다');
  if (!isMeasured(d.defaultCeilingHeight)) err('defaultCeilingHeight 형식 오류');
  for (const key of ['vertices', 'walls', 'rooms', 'openings', 'fixtures', 'scenarios'] as const) {
    if (!Array.isArray(d[key])) err(`${key} 배열이 없습니다`);
  }
  if (errors.length) return { ok: false, errors };

  const ids = new Set<string>();
  const dup = (id: unknown, where: string) => {
    if (!isStr(id)) {
      err(`${where}: id 누락`);
      return;
    }
    if (ids.has(id)) err(`${where}: 중복 id ${id}`);
    ids.add(id);
  };
  const vids = new Set<string>();
  (d.vertices as unknown[]).forEach((v, i) => {
    if (!isObj(v) || !isNum(v.x) || !isNum(v.y)) err(`vertices[${i}] 좌표 오류`);
    else {
      dup(v.id, `vertices[${i}]`);
      vids.add(v.id as string);
    }
  });
  const wids = new Set<string>();
  (d.walls as unknown[]).forEach((w, i) => {
    if (!isObj(w)) return err(`walls[${i}] 형식 오류`);
    dup(w.id, `walls[${i}]`);
    wids.add(w.id as string);
    if (!vids.has(w.a as string) || !vids.has(w.b as string)) err(`walls[${i}] 꼭짓점 참조 오류`);
    if (!isMeasured(w.thickness) || !isMeasured(w.height) || !isMeasured(w.length)) err(`walls[${i}] 치수 형식 오류`);
  });
  (d.rooms as unknown[]).forEach((r, i) => {
    if (!isObj(r) || !Array.isArray(r.vertexIds)) return err(`rooms[${i}] 형식 오류`);
    dup(r.id, `rooms[${i}]`);
    if (!isStr(r.name)) err(`rooms[${i}] 이름 없음`);
    if ((r.vertexIds as unknown[]).some((id) => !vids.has(id as string))) err(`rooms[${i}] 꼭짓점 참조 오류`);
    if (!isMeasured(r.ceilingHeight)) err(`rooms[${i}] 천장 높이 형식 오류`);
  });
  (d.openings as unknown[]).forEach((o, i) => {
    if (!isObj(o)) return err(`openings[${i}] 형식 오류`);
    dup(o.id, `openings[${i}]`);
    if (!wids.has(o.wallId as string)) err(`openings[${i}] 벽 참조 오류`);
    for (const k of ['offset', 'width', 'height', 'sill']) if (!isMeasured(o[k])) err(`openings[${i}].${k} 형식 오류`);
  });
  (d.fixtures as unknown[]).forEach((f, i) => {
    if (!isObj(f)) return err(`fixtures[${i}] 형식 오류`);
    dup(f.id, `fixtures[${i}]`);
    for (const k of ['x', 'y', 'z', 'w', 'd', 'h', 'rotation']) if (!isNum(f[k])) err(`fixtures[${i}].${k} 숫자 아님`);
  });
  const sids = new Set<string>();
  (d.scenarios as unknown[]).forEach((s, i) => {
    if (!isObj(s) || !Array.isArray(s.furniture)) return err(`scenarios[${i}] 형식 오류`);
    dup(s.id, `scenarios[${i}]`);
    sids.add(s.id as string);
    const fids = new Set<string>();
    (s.furniture as unknown[]).forEach((f, j) => {
      if (!isObj(f)) return err(`scenarios[${i}].furniture[${j}] 형식 오류`);
      if (!isStr(f.id)) err(`scenarios[${i}].furniture[${j}] id 누락`);
      else if (fids.has(f.id)) err(`scenarios[${i}].furniture[${j}] 중복 id`);
      else fids.add(f.id);
      for (const k of ['x', 'y', 'z', 'w', 'd', 'h', 'rotation']) {
        if (!isNum(f[k])) err(`scenarios[${i}].furniture[${j}].${k} 숫자 아님`);
      }
    });
  });
  if ((d.scenarios as unknown[]).length === 0) err('시나리오가 하나 이상 필요합니다');
  if (!sids.has(d.activeScenarioId as string)) err('activeScenarioId 가 시나리오에 없습니다');
  if (!isObj(d.settings)) err('settings 형식 오류');
  return { ok: errors.length === 0, errors };
}

export function assertProject(data: unknown): Project {
  const r = validateProject(data);
  if (!r.ok) throw new ProjectValidationError(r.errors);
  return data as Project;
}

export class ProjectValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(`프로젝트 데이터가 올바르지 않습니다:\n- ${errors.join('\n- ')}`);
  }
}
