/**
 * 실제 집 사진으로 확인한 구조 보정 (기존 사용자 데이터에 1회 적용, DOM 비의존).
 * - 조건이 맞을 때만 바꾸므로 여러 번 호출해도 안전(멱등).
 * - 꼭짓점/실측값은 건드리지 않고 문 종류·위치·이름만 바꾼다.
 * - 현재 형상(실측 반영으로 기준선이 옮겨졌을 수 있음)을 기준으로 위치를 다시 계산한다.
 */
import { bbox } from './geometry';
import type { Fixture, Opening, Project } from './project';
import { roomPolygon } from '../models/room';
import { wallGeom } from '../models/wall';

const TOL = 1;

/** 사진 확인(2026-12): 드레스룸 입구 문, 안방 욕실 문 위치, 대피공간 */
export function fixDressroomFromPhotos(p: Project): string[] {
  const changes: string[] = [];
  const dress = p.rooms.find((r) => r.id === 'room_dress');
  const bath = p.rooms.find((r) => r.id === 'room_master_bath');
  if (!dress || !bath) return changes;
  const db = bbox(roomPolygon(p, dress));
  const bb = bbox(roomPolygon(p, bath));

  /** 벽 위 두 점(평면 좌표)으로 offset/hinge/side 설정 */
  const place = (o: Opening, wallId: string, hingePt: { x: number; y: number }, endPt: { x: number; y: number }, toward: { x: number; y: number }) => {
    const w = p.walls.find((x) => x.id === wallId)!;
    const g = wallGeom(p, w);
    const along = (q: { x: number; y: number }) => (q.x - g.a.x) * g.dir.x + (q.y - g.a.y) * g.dir.y;
    const th = along(hingePt);
    const te = along(endPt);
    o.wallId = wallId;
    o.offset = { value: Math.round(Math.min(th, te)), status: 'estimated' };
    o.width = { value: Math.round(Math.abs(te - th)), status: o.width.status === 'measured' ? 'estimated' : o.width.status };
    o.hinge = th <= te ? 'start' : 'end';
    const mx = (hingePt.x + endPt.x) / 2;
    const my = (hingePt.y + endPt.y) / 2;
    o.side = (toward.x - mx) * g.normal.x + (toward.y - my) * g.normal.y >= 0 ? 1 : -1;
  };

  // 1) 드레스룸 입구: 문 없는 개구부 → 왼쪽 경첩 문 (드레스룸 쪽으로 열림)
  const entry = p.openings.find((o) => o.id === 'op3');
  if (entry && entry.type === 'opening') {
    const w = p.walls.find((x) => x.id === entry.wallId);
    if (w) {
      const g = wallGeom(p, w);
      if (Math.abs(g.a.y - g.b.y) <= TOL) {
        const y = g.a.y;
        entry.type = 'door';
        entry.name = '드레스룸 문';
        place(entry, w.id, { x: db.minX + 600, y }, { x: db.minX + 1450, y }, { x: db.minX + 1000, y: y - 450 });
        changes.push('드레스룸 입구를 문(드레스룸 쪽으로 열림)으로 변경');
      }
    }
  }

  // 2) 안방 욕실 문: 안방 벽 → 드레스룸 안, 입구 바로 옆 (욕실 쪽으로 열림)
  const bathDoor = p.openings.find((o) => o.id === 'op4');
  if (bathDoor) {
    const x = bb.minX;
    const hingeY = bb.maxY - 150;
    const endY = hingeY - 700;
    const target = p.walls.find((w) => {
      if (w.kind === 'virtual') return false;
      const g = wallGeom(p, w);
      const ys = [g.a.y, g.b.y].sort((a, b) => a - b);
      return Math.abs(g.a.x - x) <= TOL && Math.abs(g.b.x - x) <= TOL && ys[0] <= endY + TOL && ys[1] >= hingeY - TOL;
    });
    if (target && bathDoor.wallId !== target.id) {
      place(bathDoor, target.id, { x, y: hingeY }, { x, y: endY }, { x: x + 450, y: (hingeY + endY) / 2 });
      changes.push('안방 욕실 문을 드레스룸 안쪽(입구 옆)으로 이동');
    }
  }

  // 3) 안방 수납(추정) → 대피공간
  const storage = p.rooms.find((r) => r.id === 'room_storage1');
  if (storage && storage.name === '안방 수납 (추정)') {
    storage.name = '대피공간';
    storage.type = 'utility';
    for (const o of p.openings) {
      if (o.name === '안방 수납 문') o.name = '대피공간 문';
      if (o.name === '안방 수납 창') o.name = '대피공간 창';
    }
    changes.push('‘안방 수납’을 ‘대피공간’으로 변경');
  }
  // 4) 드레스룸 붙박이장: 사진상 흰색 평판 문
  const closet = p.fixtures.find((f) => f.name === '드레스룸 붙박이장' && f.color.toLowerCase() === '#d8cdb9');
  if (closet) {
    closet.color = '#eeebe3';
    changes.push('드레스룸 붙박이장 색을 흰색으로');
  }
  // 5) 사진으로 확인한 스위치 (같은 이름이 없을 때만 추가, 현재 방 위치 기준)
  const master = p.rooms.find((r) => r.id === 'room_master');
  if (master) {
    const mb = bbox(roomPolygon(p, master));
    const add = (name: string, x0: number, y0: number, x1: number, y1: number, h: number, color: string, type: Fixture['type'] = 'switch', z = 1050) => {
      if (p.fixtures.some((f) => f.name === name)) return false;
      let n = 1;
      while (p.fixtures.some((f) => f.id === `fx_ph${n}`)) n++;
      p.fixtures.push({
        id: `fx_ph${n}`, type, name, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z,
        w: x1 - x0, d: y1 - y0, h, rotation: 0, color, status: 'estimated', memo: '사진 기준 위치(추정)',
      });
      return true;
    };
    // 이전 보정에서 넣은 1개짜리 → 사진상 2개 스위치로 교체
    const old = p.fixtures.find((f) => f.name === '안방 조명 스위치' && f.status !== 'measured');
    if (old) {
      Object.assign(old, { name: '안방 스위치 (2개)', x: mb.maxX - 60, y: mb.minY + 1240, z: 1060, w: 20, d: 220, h: 90 });
      changes.push('안방 스위치를 2개로 수정');
    }
    const added = [
      add('안방 스위치 (2개)', mb.maxX - 70, mb.minY + 1130, mb.maxX - 50, mb.minY + 1350, 90, '#c9c9c9', 'switch', 1060),
      add('안방 에어컨 배관 단자', mb.maxX - 80, mb.minY + 1530, mb.maxX - 50, mb.minY + 1730, 180, '#d9d9d6', 'aircon', 1850),
      add('안방 에어컨 콘센트', mb.maxX - 70, mb.minY + 2630, mb.maxX - 50, mb.minY + 2710, 90, '#e9e9e6', 'outlet', 2020),
      add('안방 콘센트 (동쪽 벽)', mb.maxX - 70, mb.minY + 1830, mb.maxX - 50, mb.minY + 1990, 80, '#e9e9e6', 'outlet', 220),
      add('안방 콘센트 (북쪽 벽)', mb.minX + 2120, mb.minY + 50, mb.minX + 2280, mb.minY + 70, 80, '#e9e9e6', 'outlet', 220),
      add('안방 욕실 스위치 (환기·조명)', bb.minX - 70, bb.maxY - 1100, bb.minX - 50, bb.maxY - 940, 120, '#a9a9a9'),
      add('대피공간 조명 스위치', bb.minX - 70, bb.minY, bb.minX - 50, bb.minY + 80, 80, '#a9a9a9'),
    ].filter(Boolean).length;
    if (added) changes.push(`사진에서 확인한 스위치·콘센트 ${added}개 추가`);
  }
  return changes;
}

// ───────────── 주방·거실·다용도실 사진(2026-12) ─────────────

type Box = { minX: number; minY: number; maxX: number; maxY: number };
/** 기본 도면에서의 방 경계 (중심선 기준) — 사용자의 현재 방 경계와의 차이만큼 옮겨서 배치 */
const DEFAULT_BOX: Record<string, Box> = {
  room_kitchen: { minX: 4100, minY: 0, maxX: 8200, maxY: 4150 },
  room_living: { minX: 4100, minY: 4150, maxX: 8350, maxY: 9000 },
  room_hall: { minX: 8350, minY: 4350, maxX: 12750, maxY: 5750 },
  room_utility2: { minX: 8200, minY: 750, maxX: 10450, maxY: 1950 },
  room_bed1: { minX: 8350, minY: 5750, maxX: 11300, maxY: 8850 },
  room_bed2: { minX: 11300, minY: 5750, maxX: 14300, maxY: 8850 },
};

interface PhotoFixture {
  room: keyof typeof DEFAULT_BOX;
  /** 어느 쪽 경계를 기준으로 옮길지 (가까운 벽) */
  ax: 'min' | 'max';
  ay: 'min' | 'max';
  name: string;
  type: Fixture['type'];
  /** 기본 도면 좌표 [x0, y0, x1, y1] — scripts/build-default-project.ts 와 같은 값 */
  r: [number, number, number, number];
  z: number;
  h: number;
  color: string;
}

const C = '#eeebe3';
const OUT = '#e9e9e6';
const SW = '#c9c9c9';
/** 주방 묶음 (키큰장이 없을 때 한 번 추가) */
const PHOTO_KITCHEN: PhotoFixture[] = [
  { room: 'room_kitchen', ax: 'min', ay: 'max', name: '주방 키큰장 (전자레인지 칸)', type: 'closet', r: [4150, 800, 4750, 3950], z: 0, h: 2300, color: C },
  { room: 'room_kitchen', ax: 'min', ay: 'min', name: '주방 상부장 (후드 위)', type: 'closet', r: [5200, 100, 5750, 450], z: 1900, h: 400, color: C },
  { room: 'room_kitchen', ax: 'max', ay: 'min', name: '주방 상부장 (창 오른쪽)', type: 'closet', r: [6950, 100, 7950, 450], z: 1450, h: 850, color: C },
  { room: 'room_kitchen', ax: 'max', ay: 'max', name: '냉장고장 상부장', type: 'closet', r: [7400, 1950, 8150, 3700], z: 1950, h: 350, color: C },
  { room: 'room_kitchen', ax: 'max', ay: 'max', name: '냉장고장 옆판', type: 'closet', r: [7400, 1950, 8150, 2000], z: 0, h: 1950, color: C },
  { room: 'room_kitchen', ax: 'max', ay: 'max', name: '냉장고장 칸막이', type: 'closet', r: [7400, 2800, 8150, 2850], z: 0, h: 1950, color: C },
  { room: 'room_kitchen', ax: 'min', ay: 'min', name: '주방 콘센트 (창 아래)', type: 'outlet', r: [6110, 100, 6190, 120], z: 1000, h: 80, color: OUT },
  { room: 'room_kitchen', ax: 'max', ay: 'min', name: '주방 콘센트 (상부장 아래)', type: 'outlet', r: [7620, 100, 7780, 120], z: 1050, h: 80, color: OUT },
  { room: 'room_kitchen', ax: 'max', ay: 'max', name: '냉장고장 콘센트', type: 'outlet', r: [8130, 2560, 8150, 2640], z: 400, h: 80, color: OUT },
];
/** 거실(+복도) 묶음 (월패드가 없을 때 한 번 추가) */
const PHOTO_LIVING: PhotoFixture[] = [
  { room: 'room_living', ax: 'max', ay: 'min', name: '거실 월패드 (인터폰)', type: 'other', r: [8280, 6000, 8300, 6250], z: 1400, h: 220, color: '#cfcfcf' },
  { room: 'room_living', ax: 'max', ay: 'min', name: '거실 스위치 (월패드 아래)', type: 'switch', r: [8280, 6065, 8300, 6185], z: 1150, h: 90, color: SW },
  { room: 'room_living', ax: 'max', ay: 'min', name: '거실 콘센트 (월패드 쪽)', type: 'outlet', r: [8280, 5960, 8300, 6040], z: 250, h: 80, color: OUT },
  { room: 'room_living', ax: 'max', ay: 'min', name: '거실 TV·랜 단자', type: 'lan', r: [8280, 6740, 8300, 6820], z: 250, h: 120, color: OUT },
  { room: 'room_living', ax: 'max', ay: 'min', name: '거실 콘센트 (TV 단자 옆)', type: 'outlet', r: [8280, 6830, 8300, 6910], z: 250, h: 120, color: OUT },
  { room: 'room_living', ax: 'max', ay: 'max', name: '거실 콘센트 (창 쪽)', type: 'outlet', r: [8280, 8560, 8300, 8640], z: 300, h: 80, color: OUT },
  { room: 'room_living', ax: 'min', ay: 'max', name: '거실 콘센트 (아트월)', type: 'outlet', r: [4150, 7020, 4170, 7180], z: 300, h: 80, color: OUT },
  { room: 'room_living', ax: 'min', ay: 'min', name: '거실 스위치 (안방 문 옆)', type: 'switch', r: [4150, 4250, 4170, 4370], z: 1150, h: 90, color: SW },
  { room: 'room_living', ax: 'min', ay: 'min', name: '거실 온도조절기', type: 'other', r: [4150, 4130, 4170, 4210], z: 1150, h: 90, color: '#9a9a9a' },
  { room: 'room_living', ax: 'min', ay: 'min', name: '거실 콘센트 (안방 문 옆)', type: 'outlet', r: [4150, 4270, 4170, 4350], z: 300, h: 80, color: OUT },
  { room: 'room_hall', ax: 'min', ay: 'min', name: '복도 스위치 (욕실 문 옆)', type: 'switch', r: [9160, 4400, 9320, 4420], z: 1150, h: 90, color: SW },
];
/** 다용도실 묶음 (가스 계량기가 없을 때 한 번 추가) */
const PHOTO_UTILITY: PhotoFixture[] = [
  { room: 'room_utility2', ax: 'max', ay: 'min', name: '가스 계량기', type: 'other', r: [10100, 850, 10300, 1000], z: 1450, h: 350, color: '#e8e4d8' },
  { room: 'room_utility2', ax: 'max', ay: 'max', name: '세탁기 수전 (냉·온)', type: 'other', r: [9650, 1820, 9850, 1900], z: 950, h: 150, color: '#b8b8b8' },
  { room: 'room_utility2', ax: 'max', ay: 'max', name: '다용도실 하부 수전', type: 'other', r: [9700, 1820, 9900, 1900], z: 200, h: 150, color: '#b8b8b8' },
];

/** 방 이동량(현재 경계 - 기본 경계)을 반영한 사각형 */
function placeRect(p: Project, room: string, ax: 'min' | 'max', ay: 'min' | 'max', r: [number, number, number, number]) {
  const rm = p.rooms.find((x) => x.id === room);
  const def = DEFAULT_BOX[room];
  if (!rm || !def) return null;
  const b = bbox(roomPolygon(p, rm));
  const dx = ax === 'min' ? b.minX - def.minX : b.maxX - def.maxX;
  const dy = ay === 'min' ? b.minY - def.minY : b.maxY - def.maxY;
  const [x0, y0, x1, y1] = [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, d: y1 - y0 };
}

function addPhotoFixtures(p: Project, list: PhotoFixture[]): number {
  let n = 0;
  for (const f of list) {
    if (p.fixtures.some((x) => x.name === f.name)) continue;
    const g = placeRect(p, f.room, f.ax, f.ay, f.r);
    if (!g) continue;
    let k = 1;
    while (p.fixtures.some((x) => x.id === `fx_ph${k}`)) k++;
    p.fixtures.push({
      id: `fx_ph${k}`, type: f.type, name: f.name, ...g, z: f.z, h: f.h,
      rotation: 0, color: f.color, status: 'estimated', memo: '사진 기준 위치(추정)',
    });
    n++;
  }
  return n;
}

/** 이미 있는 설비를 사진 기준 위치·이름으로 고침 (실측값은 건드리지 않음) */
function reshapeFixture(p: Project, f: Fixture, room: string, ax: 'min' | 'max', ay: 'min' | 'max', r: [number, number, number, number], name: string, color: string) {
  const g = placeRect(p, room, ax, ay, r);
  if (!g) return false;
  Object.assign(f, g, { name, color });
  return true;
}

/** 사진 확인(2026-12): 주방·거실·다용도실 — 붙박이장·싱크대·아일랜드, 다용도실 접이문, 우물천장, 콘센트·스위치 */
export function fixLivingKitchenFromPhotos(p: Project): string[] {
  const changes: string[] = [];

  // 1) 주방 붙박이장(평면도 추정) → 냉장고장 끝 유리 장식장 (나머지 냉장고장 부품은 아래에서 추가)
  const oldCloset = p.fixtures.find((f) => f.name === '주방 붙박이장' && f.status !== 'measured');
  if (oldCloset && reshapeFixture(p, oldCloset, 'room_kitchen', 'max', 'max', [7400, 3700, 8150, 4100], '주방 장식장 (유리)', C)) {
    changes.push('주방 붙박이장을 냉장고장·유리 장식장으로');
  }
  // 2) 싱크대: 평면도 길이(3300) 그대로면 → 후드 자리부터 시작하도록
  const counter = p.fixtures.find((f) => f.name === '주방 싱크대' && f.status !== 'measured' && Math.round(f.w) === 3300 && Math.round(f.d) === 600);
  if (counter && reshapeFixture(p, counter, 'room_kitchen', 'max', 'min', [5200, 100, 8150, 700], '주방 싱크대', C)) {
    changes.push('싱크대 길이 수정');
  }
  // 3) 아일랜드
  const island = p.fixtures.find((f) => f.name === '아일랜드/식탁 (평면도 표기)' && f.status !== 'measured');
  if (island && reshapeFixture(p, island, 'room_kitchen', 'min', 'min', [5550, 1700, 6250, 2950], '아일랜드 (전기레인지)', '#efe9d8')) {
    changes.push('아일랜드 크기·위치 수정');
  }

  // 4) 다용도실 문: 여닫이(추정) → 싱크대 끝 바로 옆 접이식 유리문
  const ut = p.rooms.find((r) => r.id === 'room_utility2');
  const door = p.openings.find((o) => o.name === '다용도실 문' && o.type === 'door');
  if (ut && door) {
    const ub = bbox(roomPolygon(p, ut));
    const x = ub.minX;
    const y0 = ub.minY + 100;
    const y1 = ub.minY + 1000;
    const target = p.walls.find((w) => {
      if (w.kind === 'virtual') return false;
      const g = wallGeom(p, w);
      const ys = [g.a.y, g.b.y].sort((a, b) => a - b);
      return Math.abs(g.a.x - x) <= TOL && Math.abs(g.b.x - x) <= TOL && ys[0] <= y0 + TOL && ys[1] >= y1 - TOL;
    });
    if (target) {
      const g = wallGeom(p, target);
      const along = (yy: number) => (x - g.a.x) * g.dir.x + (yy - g.a.y) * g.dir.y;
      const t0 = along(y0);
      const t1 = along(y1);
      door.wallId = target.id;
      door.type = 'sliding';
      door.name = '다용도실 접이문';
      door.offset = { value: Math.round(Math.min(t0, t1)), status: 'estimated' };
      door.width = { value: Math.round(Math.abs(t1 - t0)), status: 'estimated' };
      door.hinge = t0 <= t1 ? 'start' : 'end';
      door.side = 1;
      changes.push('다용도실 문을 접이식(미닫이로 표시)으로 옮김');
    }
  }
  // 5) 방 이름·메모
  if (ut && ut.name === '다용도실 (추정)') {
    ut.name = '다용도실';
    ut.memo ??= '사진 확인: 접이식 유리문, 타일 바닥(주방보다 낮음), 세탁기 자리·수전·가스 계량기.';
    changes.push('‘다용도실 (추정)’ 확인');
  }
  // 6) 거실 우물천장 (월패드가 아직 없을 때 = 처음 한 번만. 사용자가 끈 설정을 다시 켜지 않도록)
  const living = p.rooms.find((r) => r.id === 'room_living');
  const firstLiving = !p.fixtures.some((f) => f.name === '거실 월패드 (인터폰)');
  if (living && firstLiving) {
    if (!living.trayCeiling.enabled) {
      living.trayCeiling.enabled = true;
      living.trayCeiling.inset = 500;
      if (living.trayCeiling.height.value <= living.ceilingHeight.value) {
        living.trayCeiling.height = { value: living.ceilingHeight.value + 100, status: 'unmeasured' };
      }
      changes.push('거실 우물천장 표시');
    }
    living.memo ??= '사진 확인: 우물천장 있음(높이 미측정), 서쪽(안방 쪽) 벽은 타일 아트월, 거실 창 밖은 난간.';
  }

  // 7) 설비 추가 (묶음별로 처음 한 번)
  let added = 0;
  if (!p.fixtures.some((f) => f.name === PHOTO_KITCHEN[0].name)) added += addPhotoFixtures(p, PHOTO_KITCHEN);
  if (firstLiving) added += addPhotoFixtures(p, PHOTO_LIVING);
  if (!p.fixtures.some((f) => f.name === PHOTO_UTILITY[0].name)) added += addPhotoFixtures(p, PHOTO_UTILITY);
  if (added) changes.push(`사진에서 확인한 수납장·콘센트·스위치 등 ${added}개 추가`);
  return changes;
}

/** 작은방1 묶음 (스위치가 없을 때 한 번 추가) */
const PHOTO_BED1: PhotoFixture[] = [
  { room: 'room_bed1', ax: 'min', ay: 'min', name: '작은방1 스위치', type: 'switch', r: [9570, 5800, 9650, 5820], z: 1080, h: 80, color: SW },
  { room: 'room_bed1', ax: 'min', ay: 'min', name: '작은방1 온도조절기', type: 'other', r: [9560, 5800, 9660, 5820], z: 1300, h: 100, color: '#b9c0c6' },
  { room: 'room_bed1', ax: 'min', ay: 'max', name: '작은방1 콘센트 (서쪽 벽, 랜·TV 단자)', type: 'outlet', r: [8400, 7820, 8420, 7980], z: 250, h: 90, color: OUT },
  { room: 'room_bed1', ax: 'max', ay: 'min', name: '작은방1 콘센트 (동쪽 벽, 단자)', type: 'outlet', r: [11230, 6920, 11250, 7080], z: 250, h: 90, color: OUT },
];

/** 사진 확인(2026-12): 작은방1 — 큰 창(바닥 가까이~천장 아래), 스위치·온도조절기·콘센트 */
export function fixBed1FromPhotos(p: Project): string[] {
  const changes: string[] = [];
  const win = p.openings.find((o) => o.name === '작은방1 창' && o.type === 'window');
  if (win && win.sill.status !== 'measured' && win.height.status !== 'measured' && win.sill.value === 900 && win.height.value === 1200) {
    win.sill = { value: 550, status: 'estimated' };
    win.height = { value: 1650, status: 'estimated' };
    changes.push('작은방1 창 높이 수정');
  }
  if (!p.fixtures.some((f) => f.name === PHOTO_BED1[0].name)) {
    const n = addPhotoFixtures(p, PHOTO_BED1);
    if (n) changes.push(`작은방1 스위치·콘센트 등 ${n}개 추가`);
  }
  return changes;
}

/** 작은방2 묶음 (스위치가 없을 때 한 번 추가) */
const PHOTO_BED2: PhotoFixture[] = [
  { room: 'room_bed2', ax: 'min', ay: 'min', name: '작은방2 스위치', type: 'switch', r: [12345, 5800, 12425, 5820], z: 1080, h: 80, color: SW },
  { room: 'room_bed2', ax: 'min', ay: 'min', name: '작은방2 온도조절기', type: 'other', r: [12340, 5800, 12430, 5820], z: 1300, h: 90, color: '#b9c0c6' },
  { room: 'room_bed2', ax: 'min', ay: 'max', name: '작은방2 콘센트 (서쪽 벽, 단자)', type: 'outlet', r: [11350, 7520, 11370, 7680], z: 250, h: 90, color: OUT },
  { room: 'room_bed2', ax: 'max', ay: 'min', name: '작은방2 콘센트 (동쪽 벽)', type: 'outlet', r: [14230, 6750, 14250, 6830], z: 250, h: 120, color: OUT },
];

/** 사진 확인(2026-12): 작은방2 — 붙박이장(문 옆~동쪽 벽, 흰색), 큰 창, 스위치·온도조절기·콘센트 */
export function fixBed2FromPhotos(p: Project): string[] {
  const changes: string[] = [];
  const closet = p.fixtures.find((f) => f.name === '작은방2 붙박이장' && f.status !== 'measured' && Math.round(f.w) === 1450 && Math.round(f.d) === 650);
  if (closet && reshapeFixture(p, closet, 'room_bed2', 'max', 'min', [12450, 5800, 14250, 6400], '작은방2 붙박이장', C)) {
    closet.memo ??= '사진 확인: 흰 문 3짝, 문 쪽 옆면은 거울';
    changes.push('작은방2 붙박이장 크기·색 수정');
  }
  const win = p.openings.find((o) => o.name === '작은방2 창' && o.type === 'window');
  if (win && win.sill.status !== 'measured' && win.height.status !== 'measured' && win.sill.value === 900 && win.height.value === 1200) {
    win.sill = { value: 600, status: 'estimated' };
    win.height = { value: 1600, status: 'estimated' };
    changes.push('작은방2 창 높이 수정');
  }
  if (!p.fixtures.some((f) => f.name === PHOTO_BED2[0].name)) {
    const n = addPhotoFixtures(p, PHOTO_BED2);
    if (n) changes.push(`작은방2 스위치·콘센트 등 ${n}개 추가`);
  }
  return changes;
}

/** 시작 시 적용하는 사진 기준 보정 전체 */
export function applyPhotoFixes(p: Project): string[] {
  return [...fixDressroomFromPhotos(p), ...fixLivingKitchenFromPhotos(p), ...fixBed1FromPhotos(p), ...fixBed2FromPhotos(p)];
}
