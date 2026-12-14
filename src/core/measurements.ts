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

interface RoomDim {
  room: string;
  /** w = 안쪽 가로(x), d = 안쪽 세로(y) */
  dim: 'w' | 'd';
  value: number;
}

/** 받은 순서대로 적용 (앞의 값이 뒤의 값보다 먼저 고정됨) */
export const USER_MEASUREMENTS: RoomDim[] = [
  { room: '안방', dim: 'w', value: 3590 },
  { room: '안방', dim: 'd', value: 2970 },
  { room: '발코니', dim: 'w', value: 2450 },
  { room: '발코니', dim: 'd', value: 1040 },
  { room: '거실', dim: 'w', value: 3870 },
  { room: '작은방 1', dim: 'w', value: 2680 },
  // 작은방1 2570 · 작은방2(문 쪽) 2620 실측 → 두 방이 같은 벽 줄이라 평균 2595 (사용자 결정)
  { room: '작은방 1', dim: 'd', value: 2595 },
  { room: '작은방 2', dim: 'w', value: 2700 },
];

export const USER_CEILINGS: { room: string; value: number }[] = [{ room: '안방', value: 2290 }];

/** 실측한 설비: 방 안 모서리(벽면)에 붙여 배치 */
export const USER_FIXTURES: { name: string; room: string; w: number; d: number; corner: 'ne' }[] = [
  { name: '작은방2 붙박이장', room: '작은방 2', w: 1560, d: 730, corner: 'ne' },
];

/** key 가 메모에 이미 있으면 추가하지 않음 */
export const USER_MEMOS: { room: string; key: string; text: string }[] = [
  {
    room: '거실',
    key: '4120',
    text: '실측: 가로 3870, 세로 4120(북쪽 벽면~남쪽 창 벽면). 안방 2970·발코니 1040 실측과 10mm 차이(오차 범위). 주방과의 경계(점선)는 임의 구분이라 방 세로는 더 길게 표시됨.',
  },
  { room: '작은방 1', key: '2595', text: '세로 실측 2570 / 작은방2 문 쪽 2620 → 두 방 북·남 벽이 같은 줄이라 평균 2595로 맞춤(사용자 결정).' },
  {
    room: '작은방 2',
    key: '2595',
    text: '가로 실측 2700. 세로는 문 쪽 실측 2620 / 작은방1 2570 → 평균 2595로 맞춤(사용자 결정). 붙박이장 쪽 북쪽 벽은 외벽(200)이라 방 세로가 50 짧게 계산됨. 붙박이장 실측 1560×730.',
  },
];

const findRoom = (p: Project, name: string): Room | undefined => p.rooms.find((r) => r.name === name);

/** 실측값 적용. 바뀐 항목 설명을 반환 (없으면 빈 배열) */
export function applyUserMeasurements(p: Project): string[] {
  const changed: string[] = [];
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
    changed.push(`${m.room} ${m.dim === 'w' ? '가로' : '세로'} ${m.value.toLocaleString('ko-KR')}`);
  }
  for (const c of USER_CEILINGS) {
    const r = findRoom(p, c.room);
    if (!r || (r.ceilingHeight.status === 'measured' && r.ceilingHeight.value === c.value)) continue;
    r.ceilingHeight = { value: c.value, status: 'measured' };
    changed.push(`${c.room} 천장 ${c.value.toLocaleString('ko-KR')}`);
  }
  for (const f of USER_FIXTURES) {
    const fx = p.fixtures.find((x) => x.name === f.name);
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
  for (const mm of USER_MEMOS) {
    const r = findRoom(p, mm.room);
    if (!r || (r.memo ?? '').includes(mm.key)) continue;
    r.memo = r.memo ? `${r.memo.trim()}\n${mm.text}` : mm.text;
  }
  return changed;
}
