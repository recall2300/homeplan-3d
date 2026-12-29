/**
 * 사용자가 실제 집에서 잰 실측값 (채팅으로 받은 값 = 기준값).
 *
 * 기본 도면(평면도 이미지 추정)과 각 기기에 저장된 도면 모두에 시작 시 적용한다.
 * - 이미 같은 값이 실측으로 반영돼 있으면 건드리지 않음 (멱등)
 * - 다르면 실측 자동 반영(`solveMeasurements`)으로 형상을 맞춤 — 앱에서 직접 입력한 것과 같은 방식
 * 새 실측값을 받으면 `USER_MEASUREMENTS`에 추가하고 테스트를 갱신한다.
 */
import { applySolve, type SizeTarget, solveMeasurements } from './measure-solver';
import type { Fixture, Furniture, Project, Room } from './project';
import { activeScenario } from './project';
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

/** 실측한 문·창 (받은 순서대로). eastGap 이 있으면 그 방 동쪽 벽면에서 gap 만큼 띄움(가로 벽만), 없으면 지금 가운데 위치 유지 */
export const USER_OPENINGS: { id: string; name: string; width: number; height?: number; sill?: number; headroom?: number; eastGap?: { room: string; gap: number } }[] = [
  // 창 아래 250 + 창 2100 + 창 위 100 = 커튼박스 안쪽 천장 2450 (사진: 창 위는 평천장보다 움푹 들어간 커튼박스)
  // 양옆 벽: TV 쪽(동) 450 + 창 3000 + 소파 쪽(서) 420 = 거실 가로 실측 3870
  { id: 'op19', name: '거실 창', width: 3000, height: 2100, sill: 250, headroom: 100, eastGap: { room: 'room_living', gap: 450 } },
];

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
  {
    room: 'room_living',
    key: 'TV 쪽 벽 450',
    text: '남쪽 창 실측: 폭 3000, 높이 2100, 바닥~창 250, 창~커튼박스 천장 100(→ 커튼박스 안 높이 2450), TV 쪽 벽 450·소파 쪽 벽 420. 창 위는 평천장보다 들어간 커튼박스(사진). 지금은 블라인드가 달려 있고, 떼고 커튼을 달 예정. 평천장 높이는 미실측.',
    stale: /^남쪽 창 실측[^\n]*커튼박스[^\n]*$/,
  },
  { room: 'room_bed1', key: '2595', text: '세로 실측 2570 / 작은방2 문 쪽 2620 → 두 방 북·남 벽이 같은 줄이라 평균 2595로 맞춤(사용자 결정).' },
  {
    room: 'room_bed2',
    key: '2595',
    text: '가로 실측 2700. 세로는 문 쪽 실측 2620 / 작은방1 2570 → 평균 2595로 맞춤(사용자 결정). 붙박이장 쪽 북쪽 벽은 외벽(200)이라 방 세로가 50 짧게 계산됨. 붙박이장 실측 1560×730.',
  },
];

const findRoom = (p: Project, id: string): Room | undefined => p.rooms.find((r) => r.id === id);

// ───────────── 주방 실측 (2026-12-23, 사진에 적어 보내준 값) ─────────────
/** 아일랜드: 길이 1160 · 폭 680 · 높이 860 (중심은 그대로) */
export const ISLAND_MEASURED = { name: '아일랜드 (전기레인지)', w: 680, d: 1160, h: 860 };
/** 냉장고장: 같은 크기 두 칸, 칸마다 폭 1060 · 깊이 620 · 높이 1900 (위치는 다용도실 문 옆 벽으로 추정) */
export const FRIDGE_BAY = { width: 1060, depth: 620, height: 1900, panel: 20 };
const BAY_MEMO = '실측: 냉장고장 두 칸, 칸마다 폭 1060·깊이 620·높이 1900 (사용자). 위치는 다용도실 문 옆 벽으로 추정';

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
function setFixture(f: Fixture, g: Partial<Fixture>): boolean {
  const same = (Object.keys(g) as (keyof Fixture)[]).every((k) => (typeof g[k] === 'number' ? near(f[k] as number, g[k] as number) : f[k] === g[k]));
  if (same) return false;
  Object.assign(f, g);
  return true;
}

/** 주방 아일랜드·냉장고장 실측 반영 (멱등). 냉장고장 끝의 유리 장식장 자리는 두 번째 칸이 차지 → 끝 옆판으로 바꿈 */
function applyKitchenMeasured(p: Project): string[] {
  const changed: string[] = [];
  const island = p.fixtures.find((f) => f.name === ISLAND_MEASURED.name);
  if (island && setFixture(island, { w: ISLAND_MEASURED.w, d: ISLAND_MEASURED.d, h: ISLAND_MEASURED.h, status: 'measured' })) {
    changed.push('아일랜드 1,160×680×860');
  }
  const kitchen = findRoom(p, 'room_kitchen');
  const side = p.fixtures.find((f) => f.name === '냉장고장 옆판');
  const divider = p.fixtures.find((f) => f.name === '냉장고장 칸막이');
  const upper = p.fixtures.find((f) => f.name === '냉장고장 상부장');
  if (!kitchen || !side || !divider || !upper) return changed;
  const poly = roomPolygon(p, kitchen);
  const maxX = Math.max(...poly.map((q) => q.x));
  const vmap = new Map(p.vertices.map((v) => [v.id, v]));
  let t = 100;
  for (const w of p.walls) {
    const a = vmap.get(w.a);
    const b = vmap.get(w.b);
    if (!a || !b || w.kind === 'virtual') continue;
    if (near(a.x, maxX) && near(b.x, maxX) && Math.min(a.y, b.y) <= side.y && Math.max(a.y, b.y) >= side.y) t = w.thickness.value;
  }
  const face = maxX - t / 2;
  const { width, depth, height, panel } = FRIDGE_BAY;
  const x = face - depth / 2;
  // 이미 반영됐으면 옆판 시작점이 기준, 아니면 지금 옆판의 북쪽 끝
  const y0 = side.status === 'measured' ? side.y - panel / 2 : side.y - side.d / 2;
  const ceil = kitchen.ceilingHeight.value;
  const panelAt = (i: number) => y0 + panel / 2 + i * (width + panel);
  const g = { x, w: depth, d: panel, z: 0, h: height, rotation: 0, status: 'measured' as const, memo: BAY_MEMO };
  let any = false;
  any = setFixture(side, { ...g, y: panelAt(0) }) || any;
  any = setFixture(divider, { ...g, y: panelAt(1) }) || any;
  let end = p.fixtures.find((f) => f.name === '냉장고장 끝 옆판');
  const glass = p.fixtures.find((f) => f.name === '주방 장식장 (유리)' && f.status !== 'measured');
  if (!end && glass) {
    glass.name = '냉장고장 끝 옆판';
    end = glass;
  }
  if (end) any = setFixture(end, { ...g, y: panelAt(2) }) || any;
  const total = 2 * width + 3 * panel;
  any = setFixture(upper, { x, y: y0 + total / 2, w: depth, d: total, z: height, h: Math.max(ceil - height, 100), rotation: 0, status: 'measured', memo: BAY_MEMO }) || any;
  if (any) changed.push('냉장고장 두 칸 1,060×620×1,900');
  return changed;
}

// ───────────── 삼성 가전 (2026-11-30 구매 내역 메일) — 한 번만 배치 ─────────────
const APPLIANCE_KEY = '삼성 가전 배치(2026-12-23)';
/** 냉장고·세탁건조기·정수기·인덕션·로봇청소기를 실제 자리(추정)에 한 번 놓음. 지운 뒤 다시 넣지 않도록 주방 메모에 표시 */
function placeAppliancesOnce(p: Project): string[] {
  const kitchen = findRoom(p, 'room_kitchen');
  const util = findRoom(p, 'room_utility2');
  if (!kitchen || !util || (kitchen.memo ?? '').includes(APPLIANCE_KEY)) return [];
  const sc = activeScenario(p);
  if (!sc) return [];
  const fx = (name: string) => p.fixtures.find((f) => f.name === name);
  const side = fx('냉장고장 옆판');
  const island = fx(ISLAND_MEASURED.name);
  const counter = fx('주방 싱크대');
  const tap = fx('세탁기 수전 (냉·온)');
  const kPoly = roomPolygon(p, kitchen);
  const uPoly = roomPolygon(p, util);
  const face = Math.max(...kPoly.map((q) => q.x)) - 50;
  const mk = (id: string, presetKey: string, name: string, w: number, d: number, h: number, x: number, y: number, z: number, rotation: number, color: string, clearanceCheck = true): Furniture => ({
    id, presetKey, name, brand: '삼성', w, d, h, x, y, z, rotation, color, memo: '위치 추정 (2026-11-30 구매 내역 메일)', locked: false, clearanceCheck, ignoreCollisionWith: [],
  });
  const list: Furniture[] = [];
  if (side) list.push(mk('fu_appl_fridge', 'fridge-rm70f63r2w', '냉장고 (비스포크 AI 키친핏 Max RM70F63R2W)', 912, 697, 1853, face - 15 - 697 / 2, side.y + FRIDGE_BAY.panel / 2 + FRIDGE_BAY.width / 2, 0, 90, '#f1f0ec'));
  if (tap) list.push(mk('fu_appl_washer', 'washer-combo-wd90h25', '세탁건조기 (비스포크 AI 콤보 WD90H25AHTN1)', 686, 875, 1110, tap.x, tap.y - tap.d / 2 - 20 - 875 / 2, 0, 180, '#a9adb0'));
  if (counter) list.push(mk('fu_appl_purifier', 'purifier-rwp70f15', '정수기 (비스포크 AI RWP70F15BNWF)', 170, 480, 500, counter.x + counter.w / 2 - 300, counter.y - counter.d / 2 + 30 + 240, counter.h, 0, '#f3f2ee', false));
  if (island) list.push(mk('fu_appl_induction', 'induction-nz63db607', '인덕션 (비스포크 AI NZ63DB607CFH)', 590, 520, 10, island.x, island.y, island.h, 90, '#ecebe7', false));
  const uMinX = Math.min(...uPoly.map((q) => q.x));
  const uMaxY = Math.max(...uPoly.map((q) => q.y));
  if (!sc.furniture.some((f) => f.presetKey === 'robot-steam-ultra')) {
    list.push(mk('fu_appl_robot', 'robot-steam-ultra', '로봇청소기 (비스포크 AI 스팀 VR70F00SGGS)', 444, 510, 520, uMinX + 50 + 30 + 222, uMaxY - 50 - 30 - 255, 0, 180, '#e9e9e6', false));
  }
  const added = list.filter((f) => !sc.furniture.some((x) => x.id === f.id));
  sc.furniture.push(...added);
  kitchen.memo = kitchen.memo ? `${kitchen.memo}\n${APPLIANCE_KEY}: 가전 ${added.length}개` : `${APPLIANCE_KEY}: 가전 ${added.length}개`;
  return added.length ? [`삼성 가전 ${added.length}개 배치`] : [];
}

// ───────────── 에어드레서 (2026-12-29 주문) — 현관 쪽 작은방 2에 한 번만 배치 ─────────────
const AIRDRESSER_KEY = '에어드레서 배치(2026-12-29)';
/** 작은방 2 서쪽 벽, 방문이 열리는 범위 바로 남쪽(정면은 방 안쪽 = 동쪽). 지운 뒤 다시 넣지 않도록 방 메모에 표시 */
const AIRDRESSER = {
  name: '에어드레서 (비스포크 AI 대용량 DF90H24R5C, 크리스탈 미러)',
  color: '#b8bdc2',
  memo: '크리스탈 미러(거울 문) · 595×595×1960, 91kg · 위치 추정 (2026-12-29 주문)',
};
function placeAirdresserOnce(p: Project): string[] {
  const room = findRoom(p, 'room_bed2');
  const sc = activeScenario(p);
  if (!room || !sc) return [];
  // 처음 배치본(색 미확인, 흰색)을 모델명 확인 값(크리스탈 미러)으로 — 사용자가 바꾼 색·이름은 그대로
  const old = sc.furniture.find((f) => f.id === 'fu_appl_airdresser' && f.color === '#ecebe6');
  if (old) {
    Object.assign(old, AIRDRESSER);
    return ['에어드레서 색상: 크리스탈 미러'];
  }
  if ((room.memo ?? '').includes(AIRDRESSER_KEY)) return [];
  const poly = roomPolygon(p, room);
  const west = Math.min(...poly.map((q) => q.x)) + 50; // 작은방1 사이 벽 100
  const north = Math.min(...poly.map((q) => q.y)) + 50;
  const W = 595;
  const id = 'fu_appl_airdresser';
  if (!sc.furniture.some((f) => f.id === id || f.presetKey === 'airdresser-df90h24r5c')) {
    sc.furniture.push({
      id, presetKey: 'airdresser-df90h24r5c', brand: '삼성', ...AIRDRESSER,
      w: W, d: W, h: 1960, x: west + 20 + W / 2, y: north + 900 + 150 + W / 2, z: 0, rotation: 270, locked: false, clearanceCheck: true, ignoreCollisionWith: [],
    });
  }
  room.memo = room.memo ? `${room.memo}\n${AIRDRESSER_KEY}` : AIRDRESSER_KEY;
  return ['에어드레서 배치 (작은방 2)'];
}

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
  for (const m of USER_OPENINGS) {
    const o = p.openings.find((x) => x.id === m.id);
    const w = o && p.walls.find((x) => x.id === o.wallId);
    if (!o || !w) continue;
    for (const [field, label] of [['height', '높이'], ['sill', '창턱']] as const) {
      const v = m[field];
      if (v == null || (o[field].status === 'measured' && o[field].value === v)) continue;
      o[field] = { value: v, status: 'measured' };
      changed.push(`${o.name ?? m.name} ${label} ${v.toLocaleString('ko-KR')}`);
    }
    // 창 위 커튼박스까지 벽을 올림 (실측 벽 높이는 건드리지 않음)
    const top = o.sill.value + o.height.value + (m.headroom ?? 0);
    if (w.height.status !== 'measured' && w.height.value < top) {
      w.height = { value: top, status: w.height.status };
      changed.push(`${o.name ?? m.name} 벽 높이 ${top.toLocaleString('ko-KR')}(커튼박스)`);
    }
    let center = o.offset.value + o.width.value / 2;
    const room = m.eastGap ? findRoom(p, m.eastGap.room) : undefined;
    const wa = p.vertices.find((v) => v.id === w.a);
    const wb = p.vertices.find((v) => v.id === w.b);
    const placed = !!room && !!wa && !!wb && Math.abs(wa.y - wb.y) < 1;
    if (placed) {
      const z = roomSize(p, room);
      center = Math.abs(z.maxX - z.tRight / 2 - m.eastGap!.gap - m.width / 2 - wa.x);
    }
    const wallLen = wa && wb ? Math.hypot(wb.x - wa.x, wb.y - wa.y) : w.length.value;
    const offset = Math.round(Math.max(0, Math.min(center - m.width / 2, wallLen - m.width)));
    if (o.width.status !== 'measured' || o.width.value !== m.width) {
      o.width = { value: m.width, status: 'measured' };
      o.offset = { value: offset, status: o.offset.status };
      changed.push(`${o.name ?? m.name} 폭 ${m.width.toLocaleString('ko-KR')}`);
    }
    if (placed && (o.offset.status !== 'measured' || Math.abs(o.offset.value - offset) > 1)) {
      o.offset = { value: offset, status: 'measured' };
      changed.push(`${o.name ?? m.name} 위치 (동쪽 벽에서 ${m.eastGap!.gap})`);
    }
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
  changed.push(...applyKitchenMeasured(p));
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
  changed.push(...placeAppliancesOnce(p));
  changed.push(...placeAirdresserOnce(p));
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
