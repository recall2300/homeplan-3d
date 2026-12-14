/**
 * 사용자가 실제 집에서 잰 실측값 (채팅으로 받은 값 = 기준값).
 *
 * 기본 도면(평면도 이미지 추정)과 각 기기에 저장된 도면 모두에 시작 시 적용한다.
 * - 이미 같은 값이 실측으로 반영돼 있으면 건드리지 않음 (멱등)
 * - 다르면 실측 자동 반영(`solveMeasurements`)으로 형상을 맞춤 — 앱에서 직접 입력한 것과 같은 방식
 * 새 실측값을 받으면 `USER_MEASUREMENTS`에 추가하고 테스트를 갱신한다.
 */
import { applySolve, type SizeTarget, solveMeasurements } from './measure-solver';
import type { Project, Room } from './project';
import { roomPolygon, roomSize } from '../models/room';
import { syncWallLengths } from '../models/wall';
import { fitFixturesToWalls } from './fit-fixtures';

/** 방은 고유 id로 지정 (이름을 바꿔도 적용되도록) */
interface RoomDim {
  room: string;
  /** w = 안쪽 가로(x), d = 안쪽 세로(y) */
  dim: 'w' | 'd';
  value: number;
}

/** 받은 순서대로 적용 (앞의 값이 뒤의 값보다 먼저 고정됨) */
export const USER_MEASUREMENTS: RoomDim[] = [
  { room: 'room_master', dim: 'w', value: 3590 },
  { room: 'room_master', dim: 'd', value: 2970 },
  { room: 'room_balcony', dim: 'w', value: 2450 },
  { room: 'room_balcony', dim: 'd', value: 1040 },
  { room: 'room_living', dim: 'w', value: 3870 },
  // 북쪽 벽면(안방 북쪽 벽 줄)~남쪽 창 벽면. 주방 경계를 그 줄로 옮긴 뒤 적용 (alignLivingKitchenBoundary)
  { room: 'room_living', dim: 'd', value: 4120 },
  { room: 'room_bed1', dim: 'w', value: 2680 },
  // 작은방1 2570 · 작은방2(문 쪽) 2620 실측 → 두 방이 같은 벽 줄이라 평균 2595 (사용자 결정)
  { room: 'room_bed1', dim: 'd', value: 2595 },
  { room: 'room_bed2', dim: 'w', value: 2700 },
];

export const USER_CEILINGS: { room: string; value: number }[] = [{ room: 'room_master', value: 2290 }];

/** 실측한 설비: 방 안 모서리(벽면)에 붙여 배치 */
export const USER_FIXTURES: { id: string; name: string; room: string; w: number; d: number; corner: 'ne' }[] = [
  { id: 'fx11', name: '작은방2 붙박이장', room: 'room_bed2', w: 1560, d: 730, corner: 'ne' },
];

/** key 가 메모에 이미 있으면 추가하지 않음. stale 에 맞는 예전 줄은 지움 */
export const USER_MEMOS: { room: string; key: string; text: string; stale?: RegExp }[] = [
  {
    room: 'room_living',
    key: '경계를 안방 북쪽 벽 줄로',
    text: '실측: 가로 3870, 세로 4120(북쪽 벽 줄~남쪽 창 벽면). 주방과의 경계를 안방 북쪽 벽 줄로 맞춤, 안방·발코니 사이 벽 두께 110(추정)으로 안방 2970·발코니 1040과 함께 맞춤(사용자 결정).',
    stale: /^실측[^\n]*4120[^\n]*$/,
  },
  { room: 'room_bed1', key: '2595', text: '세로 실측 2570 / 작은방2 문 쪽 2620 → 두 방 북·남 벽이 같은 줄이라 평균 2595로 맞춤(사용자 결정).' },
  {
    room: 'room_bed2',
    key: '2595',
    text: '가로 실측 2700. 세로는 문 쪽 실측 2620 / 작은방1 2570 → 평균 2595로 맞춤(사용자 결정). 붙박이장 쪽 북쪽 벽은 외벽(200)이라 방 세로가 50 짧게 계산됨. 붙박이장 실측 1560×730.',
  },
];

const findRoom = (p: Project, id: string): Room | undefined => p.rooms.find((r) => r.id === id);

/** 실측값 적용. 바뀐 항목 설명을 반환 (없으면 빈 배열) */
export function applyUserMeasurements(p: Project): string[] {
  const changed: string[] = [];
  // 공개 사이트에 주소가 보이지 않게 (사용자 결정: 이름 '우리집')
  // (예전 기본 이름은 'OO동 지번 OOO동' 형태 → 이 형태면 바꿈)
  const addr = /\S+동\s*\d+[\s-]*\d*\s*\d+동/;
  if (addr.test(p.info.name) || addr.test(p.info.address)) {
    if (addr.test(p.info.name)) p.info.name = '우리집';
    if (addr.test(p.info.address)) p.info.address = '';
    changed.push('이름을 우리집으로');
  }
  if (alignLivingKitchenBoundary(p)) changed.push('주방·거실 경계를 안방 북쪽 벽 줄로');
  if (balconyWallThickness(p)) changed.push('안방·발코니 사이 벽 두께 110');
  for (const m of USER_MEASUREMENTS) {
    const r = findRoom(p, m.room);
    if (!r) continue;
    const field = m.dim === 'w' ? r.innerWidth : r.innerDepth;
    const size = roomSize(p, r);
    const cur = m.dim === 'w' ? size.innerWidth : size.innerDepth;
    if (field.status === 'measured' && field.value === m.value && Math.abs(cur - m.value) < 1) continue;
    const target: SizeTarget = { kind: m.dim === 'w' ? 'roomW' : 'roomD', id: r.id, value: m.value };
    const res = solveMeasurements(p, target);
    if (!res.ok) continue; // 구조상 맞출 수 없음: 데이터를 억지로 바꾸지 않음
    applySolve(p, res, target, 'measured');
    changed.push(`${r.name} ${m.dim === 'w' ? '가로' : '세로'} ${m.value.toLocaleString('ko-KR')}`);
  }
  for (const c of USER_CEILINGS) {
    const r = findRoom(p, c.room);
    if (!r || (r.ceilingHeight.status === 'measured' && r.ceilingHeight.value === c.value)) continue;
    r.ceilingHeight = { value: c.value, status: 'measured' };
    changed.push(`${r.name} 천장 ${c.value.toLocaleString('ko-KR')}`);
  }
  for (const f of USER_FIXTURES) {
    const fx = p.fixtures.find((x) => x.id === f.id) ?? p.fixtures.find((x) => x.name === f.name);
    const r = findRoom(p, f.room);
    if (!fx || !r) continue;
    const poly = roomPolygon(p, r);
    const maxX = Math.max(...poly.map((q) => q.x));
    const minY = Math.min(...poly.map((q) => q.y));
    // 붙는 벽의 두께 (가구 폭 구간에 걸친 벽 중 가장 두꺼운 것)
    const vmap = new Map(p.vertices.map((v) => [v.id, v]));
    let tEast = 0;
    let tNorth = 0;
    for (const w of p.walls) {
      const a = vmap.get(w.a);
      const b = vmap.get(w.b);
      if (!a || !b || w.kind === 'virtual') continue;
      if (Math.abs(a.x - maxX) < 1 && Math.abs(b.x - maxX) < 1 && Math.max(a.y, b.y) > minY && Math.min(a.y, b.y) < minY + f.d) {
        tEast = Math.max(tEast, w.thickness.value);
      }
      if (Math.abs(a.y - minY) < 1 && Math.abs(b.y - minY) < 1 && Math.max(a.x, b.x) > maxX - f.w && Math.min(a.x, b.x) < maxX) {
        tNorth = Math.max(tNorth, w.thickness.value);
      }
    }
    const x = maxX - tEast / 2 - f.w / 2;
    const y = minY + tNorth / 2 + f.d / 2;
    if (fx.w === f.w && fx.d === f.d && fx.status === 'measured' && Math.abs(fx.x - x) < 1 && Math.abs(fx.y - y) < 1 && fx.rotation === 0) continue;
    Object.assign(fx, { w: f.w, d: f.d, x, y, rotation: 0, status: 'measured' });
    changed.push(`${f.name} ${f.w.toLocaleString('ko-KR')}×${f.d}`);
  }
  const fitted = fitFixturesToWalls(p);
  if (fitted.length) changed.push(`벽에 박힌 설비 ${fitted.length}개 맞춤`);
  for (const mm of USER_MEMOS) {
    const r = findRoom(p, mm.room);
    if (!r || (r.memo ?? '').includes(mm.key)) continue;
    const kept = (r.memo ?? '')
      .split('\n')
      .filter((line) => line.trim() && !(mm.stale && mm.stale.test(line.trim())))
      .join('\n');
    r.memo = kept ? `${kept}\n${mm.text}` : mm.text;
  }
  return changed;
}

/**
 * 주방·거실 경계(벽 없는 점선)를 안방 북쪽 벽 줄로 내림 (사용자 결정: 거실 세로 = 그 줄~남쪽 창 벽).
 * 경계 양 끝점을 바로 남쪽의 거실 꼭짓점(안방 북쪽 벽 줄 위)에 합친다. 이미 맞으면 아무것도 안 함.
 */
export function alignLivingKitchenBoundary(p: Project): boolean {
  const living = findRoom(p, 'room_living');
  const kitchen = findRoom(p, 'room_kitchen');
  const master = findRoom(p, 'room_master');
  if (!living || !kitchen || !master) return false;
  const vmap = new Map(p.vertices.map((v) => [v.id, v]));
  const lineY = Math.min(...roomPolygon(p, master).map((q) => q.y));
  const boundary = p.walls.find(
    (w) => w.kind === 'virtual' && living.vertexIds.includes(w.a) && living.vertexIds.includes(w.b) && kitchen.vertexIds.includes(w.a) && kitchen.vertexIds.includes(w.b),
  );
  if (!boundary) return false;
  const ends = [boundary.a, boundary.b];
  const merges = new Map<string, string>();
  for (const id of ends) {
    const v = vmap.get(id)!;
    if (v.y >= lineY - 1) return false; // 이미 맞음
    const i = living.vertexIds.indexOf(id);
    const n = living.vertexIds.length;
    const nb = [living.vertexIds[(i + 1) % n], living.vertexIds[(i - 1 + n) % n]].filter((x) => !ends.includes(x));
    const target = nb.map((x) => vmap.get(x)!).find((q) => Math.abs(q.x - v.x) < 1 && Math.abs(q.y - lineY) < 1);
    if (!target) return false;
    merges.set(id, target.id);
  }
  const mapId = (id: string) => merges.get(id) ?? id;
  for (const w of p.walls) {
    w.a = mapId(w.a);
    w.b = mapId(w.b);
  }
  const removed = new Set(p.walls.filter((w) => w.a === w.b).map((w) => w.id));
  if (p.openings.some((o) => removed.has(o.wallId))) return false; // 문이 걸린 벽은 건드리지 않음 (이 집에는 없음)
  p.walls = p.walls.filter((w) => !removed.has(w.id));
  for (const r of p.rooms) {
    const ids = r.vertexIds.map(mapId);
    r.vertexIds = ids.filter((id, i) => id !== ids[(i - 1 + ids.length) % ids.length]);
  }
  p.vertices = p.vertices.filter((v) => !merges.has(v.id));
  syncWallLengths(p);
  return true;
}

/** 안방·발코니 사이 벽 두께 100(추정) → 110: 안방 2970 + 벽 + 발코니 1040 = 거실 세로 4120 (사용자 결정) */
export function balconyWallThickness(p: Project): boolean {
  const master = findRoom(p, 'room_master');
  const balcony = findRoom(p, 'room_balcony');
  if (!master || !balcony) return false;
  let changed = false;
  for (const w of p.walls) {
    const shared = master.vertexIds.includes(w.a) && master.vertexIds.includes(w.b) && balcony.vertexIds.includes(w.a) && balcony.vertexIds.includes(w.b);
    if (!shared || w.kind === 'virtual' || w.thickness.status === 'measured' || w.thickness.value === 110) continue;
    w.thickness = { value: 110, status: 'estimated' };
    changed = true;
  }
  return changed;
}

/** 채팅으로 받은 기준 실측값인지 (앱에서 바꿔도 다시 열면 이 값으로 돌아감 → 편집 잠금용) */
export function userMeasuredValue(roomId: string, what: 'w' | 'd' | 'ceiling'): number | null {
  if (what === 'ceiling') return USER_CEILINGS.find((c) => c.room === roomId)?.value ?? null;
  return USER_MEASUREMENTS.find((m) => m.room === roomId && m.dim === what)?.value ?? null;
}
