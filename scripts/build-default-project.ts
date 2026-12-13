/**
 * 첨부 평면도(public/assets/floorplan.png)를 분석해 얻은 좌표로 초기 프로젝트 JSON을 생성한다.
 *   node scripts/build-default-project.ts
 * → src/data/default-project.json
 *
 * 축척: 평면도 이미지 약 23 mm/px (침실·거실 폭이 일반 30평대 판상형과 맞도록 추정)
 * 원점: 평면도 외곽 좌상단 (잘라낸 이미지 기준 px (5, 50))
 * 모든 수치는 추정값(status: 'estimated') — 실측 후 앱에서 수정한다.
 *
 * 이 스크립트는 Node의 TypeScript 타입 제거 실행을 위해 외부 import 없이 독립적으로 작성됨.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

type P = [number, number];
type Status = 'unmeasured' | 'estimated' | 'measured';
const M = (value: number, status: Status = 'estimated') => ({ value, status });

const EXT = 200; // 외벽 두께 (추정)
const INT = 100; // 내벽 두께 (추정)
const H = 2300; // 천장/벽 높이 (임시)

// ── 벽 (중심선) ──
const exterior: P[][] = [
  // 외곽 폐곡선
  [
    [0, 750], [4100, 750], [4100, 0], [8200, 0], [8200, 750], [11950, 750], [11950, 4350],
    [12750, 4350], [12750, 5750], [14300, 5750], [14300, 8850], [8350, 8850], [8350, 9000],
    [0, 9000], [0, 750],
  ],
];
const interior: [P, P][] = [
  [[1700, 750], [1700, 4350]], // 드레스룸 | 안방욕실·수납
  [[1700, 1950], [3500, 1950]], // 수납 | 안방욕실
  [[3500, 750], [3500, 4350]], // 안방욕실 | 벽체 수납
  [[4100, 750], [4100, 9000]], // 안방 영역 | 주방·거실
  [[0, 4350], [4100, 4350]], // 드레스룸·욕실 | 안방
  [[0, 7750], [4100, 7750]], // 안방 | 발코니
  [[1250, 7750], [1250, 9000]], // 실외기실 | 발코니
  [[8200, 750], [8200, 4350]], // 주방 | 다용도·공용욕실
  [[8200, 1950], [10450, 1950]], // 다용도 | 공용욕실·샤프트
  [[10000, 1950], [10000, 4350]], // 공용욕실 | 샤프트
  [[10450, 750], [10450, 4350]], // 샤프트 | 현관
  [[8200, 4350], [10450, 4350]], // 공용욕실 | 복도
  [[8350, 5750], [12750, 5750]], // 복도 | 작은방
  [[8350, 5750], [8350, 8850]], // 거실 | 작은방1
  [[11300, 5750], [11300, 8850]], // 작은방1 | 작은방2
];
const virtual: [P, P][] = [
  [[4100, 4150], [8200, 4150]], // 주방 | 거실 (개방)
  [[8350, 4350], [8350, 5750]], // 거실 | 복도 (개방)
  [[10450, 4350], [11950, 4350]], // 현관 | 복도 (단차, 개방)
];

// ── 방 ──
interface RoomDef { id: string; name: string; type: string; poly: P[]; tray?: boolean; memo?: string }
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const roomsDef: RoomDef[] = [
  { id: 'room_kitchen', name: '주방/식당', type: 'kitchen', poly: rect(4100, 0, 8200, 4150) },
  {
    id: 'room_living', name: '거실', type: 'living',
    poly: [[4100, 4150], [8200, 4150], [8200, 4350], [8350, 4350], [8350, 9000], [4100, 9000]],
    // 사진 확인(2026-12): 우물천장, 서쪽 벽 타일 아트월, 창 밖은 난간(확장형)
    tray: true, memo: '사진 확인: 우물천장 있음(높이 미측정), 서쪽(안방 쪽) 벽은 타일 아트월, 거실 창 밖은 난간.',
  },
  { id: 'room_hall', name: '복도', type: 'hallway', poly: rect(8350, 4350, 12750, 5750) },
  { id: 'room_entrance', name: '현관', type: 'entrance', poly: rect(10450, 750, 11950, 4350) },
  { id: 'room_bath', name: '공용 욕실', type: 'bathroom', poly: rect(8200, 1950, 10000, 4350) },
  { id: 'room_utility2', name: '다용도실', type: 'utility', poly: rect(8200, 750, 10450, 1950), memo: '사진 확인: 접이식 유리문, 타일 바닥(주방보다 낮음), 세탁기 자리·수전·가스 계량기.' },
  { id: 'room_master', name: '안방', type: 'bedroom', poly: rect(0, 4350, 4100, 7750) },
  { id: 'room_dress', name: '드레스룸', type: 'dressroom', poly: rect(0, 750, 1700, 4350) },
  { id: 'room_master_bath', name: '안방 욕실', type: 'bathroom', poly: rect(1700, 1950, 3500, 4350) },
  { id: 'room_storage1', name: '대피공간', type: 'utility', poly: rect(1700, 750, 3500, 1950) }, // 사진 확인: 드레스룸 끝 오른쪽 문
  { id: 'room_balcony', name: '발코니', type: 'balcony', poly: rect(1250, 7750, 4100, 9000) },
  { id: 'room_outdoor', name: '실외기실 (추정)', type: 'utility', poly: rect(0, 7750, 1250, 9000) },
  { id: 'room_bed1', name: '작은방 1', type: 'bedroom', poly: rect(8350, 5750, 11300, 8850) },
  { id: 'room_bed2', name: '작은방 2', type: 'bedroom', poly: rect(11300, 5750, 14300, 8850) },
];

// ── 개구부 (from = 경첩 쪽 모서리, toward = 문이 열리는 쪽의 한 점) ──
interface OpeningDef {
  name: string; type: 'door' | 'sliding' | 'window' | 'opening';
  from: P; to: P; toward?: P; height?: number; sill?: number;
}
const openingsDef: OpeningDef[] = [
  { name: '현관문', type: 'door', from: [11950, 2050], to: [11950, 3000], toward: [12400, 2500], height: 2100 },
  { name: '안방 문', type: 'door', from: [4100, 4450], to: [4100, 5350], toward: [3600, 4900] },
  // 사진 확인: 드레스룸 입구는 왼쪽 경첩 문(드레스룸 쪽으로 열림), 안방 욕실 문은 드레스룸 안 입구 옆
  { name: '드레스룸 문', type: 'door', from: [600, 4350], to: [1450, 4350], toward: [1000, 3900] },
  { name: '안방 욕실 문', type: 'door', from: [1700, 4200], to: [1700, 3500], toward: [2150, 3850] },
  { name: '대피공간 문', type: 'door', from: [1700, 1850], to: [1700, 1250], toward: [2100, 1550] },
  { name: '발코니 미닫이문', type: 'sliding', from: [1500, 7750], to: [3800, 7750] },
  { name: '실외기실 문', type: 'door', from: [1250, 7900], to: [1250, 8600], toward: [1700, 8250] },
  // 사진 확인: 다용도실은 싱크대 끝 바로 옆 접이식 유리문 (모델에선 미닫이로 표시)
  { name: '다용도실 접이문', type: 'sliding', from: [8200, 850], to: [8200, 1750] },
  { name: '공용 욕실 문', type: 'door', from: [8400, 4350], to: [9100, 4350], toward: [8750, 3900] },
  { name: '작은방1 문', type: 'door', from: [8450, 5750], to: [9350, 5750], toward: [8900, 6200] },
  { name: '작은방2 문', type: 'door', from: [11400, 5750], to: [12300, 5750], toward: [11850, 6200] },
  // 창문
  { name: '드레스룸 창', type: 'window', from: [600, 750], to: [1400, 750], sill: 900, height: 1200 },
  { name: '대피공간 창', type: 'window', from: [1900, 750], to: [3300, 750], sill: 900, height: 1200 },
  { name: '주방 창', type: 'window', from: [5750, 0], to: [6900, 0], sill: 1000, height: 1000 },
  { name: '다용도실 창', type: 'window', from: [8650, 750], to: [9900, 750], sill: 900, height: 1200 },
  { name: '현관 창', type: 'window', from: [10900, 750], to: [11800, 750], sill: 1100, height: 900 },
  { name: '실외기실 창', type: 'window', from: [200, 9000], to: [1000, 9000], sill: 300, height: 1800 },
  { name: '발코니 창', type: 'window', from: [1450, 9000], to: [3550, 9000], sill: 300, height: 1800 },
  { name: '거실 창', type: 'window', from: [4600, 9000], to: [7700, 9000], sill: 100, height: 2100 },
  { name: '작은방1 창', type: 'window', from: [8850, 8850], to: [10800, 8850], sill: 550, height: 1650 }, // 사진: 바닥 가까이~천장 몰딩 아래까지
  { name: '작은방2 창', type: 'window', from: [11800, 8850], to: [13800, 8850], sill: 600, height: 1600 }, // 사진: 작은방1과 같은 큰 창
];

// ── 고정 설비 (x0,y0,x1,y1 범위) ──
interface FixtureDef { name: string; type: string; r: [number, number, number, number]; z?: number; h: number; color: string }
const SWC = '#c9c9c9';
const fixturesDef: FixtureDef[] = [
  { name: '드레스룸 붙박이장', type: 'closet', r: [100, 850, 550, 4300], h: 2300, color: '#eeebe3' }, // 사진: 흰색 평판 문
  { name: '벽체 수납 (추정)', type: 'closet', r: [3550, 800, 4050, 3950], h: 2300, color: '#d8cdb9' },
  { name: '기둥 (추정)', type: 'column', r: [3550, 3950, 4050, 4300], h: 2300, color: '#9a9a9a' },
  { name: '안방 욕실 샤프트', type: 'pipe', r: [3000, 2000, 3450, 2850], h: 2300, color: '#a7a7a7' },
  { name: '공용 욕실 샤프트', type: 'pipe', r: [10050, 2000, 10400, 2850], h: 2300, color: '#a7a7a7' },
  { name: '주방 샤프트', type: 'pipe', r: [4150, 100, 4850, 750], h: 2300, color: '#a7a7a7' },
  // 주방 사진(2026-12): 싱크대는 후드(쿡탑) 자리부터 시작, 왼쪽은 빈 벽
  { name: '주방 싱크대', type: 'counter', r: [5200, 100, 8150, 700], h: 850, color: '#eeebe3' },
  { name: '아일랜드 (전기레인지)', type: 'counter', r: [5550, 1700, 6250, 2950], h: 900, color: '#efe9d8' },
  { name: '주방 장식장 (유리)', type: 'closet', r: [7400, 3700, 8150, 4100], h: 2300, color: '#eeebe3' },
  { name: '신발장', type: 'closet', r: [10500, 850, 11900, 1250], h: 2300, color: '#d8cdb9' },
  { name: '작은방2 붙박이장', type: 'closet', r: [12450, 5800, 14250, 6400], h: 2300, color: '#eeebe3' }, // 사진: 문 바로 옆~동쪽 벽, 흰 문 3짝, 옆면 거울
  // 사진으로 확인한 스위치 (위치는 사진 기준 추정) — core/fixes.ts PHOTO_SWITCHES와 같은 값
  // 안방 사진(2026-12): 동쪽 벽 문 오른쪽 스위치 2개, 에어컨 배관·콘센트(높은 곳), 낮은 콘센트 / 북쪽 벽 낮은 콘센트
  { name: '안방 스위치 (2개)', type: 'switch', r: [4030, 5480, 4050, 5700], z: 1060, h: 90, color: '#c9c9c9' },
  { name: '안방 에어컨 배관 단자', type: 'aircon', r: [4020, 5880, 4050, 6080], z: 1850, h: 180, color: '#d9d9d6' },
  { name: '안방 에어컨 콘센트', type: 'outlet', r: [4030, 6980, 4050, 7060], z: 2020, h: 90, color: '#e9e9e6' },
  { name: '안방 콘센트 (동쪽 벽)', type: 'outlet', r: [4030, 6180, 4050, 6340], z: 220, h: 80, color: '#e9e9e6' },
  { name: '안방 콘센트 (북쪽 벽)', type: 'outlet', r: [2120, 4400, 2280, 4420], z: 220, h: 80, color: '#e9e9e6' },
  { name: '안방 욕실 스위치 (환기·조명)', type: 'switch', r: [1630, 3250, 1650, 3410], z: 1050, h: 120, color: '#a9a9a9' },
  { name: '대피공간 조명 스위치', type: 'switch', r: [1630, 1950, 1650, 2030], z: 1050, h: 80, color: '#a9a9a9' },
  // ── 주방·거실·다용도실 사진(2026-12) — core/fixes.ts PHOTO_LDK와 같은 값 ──
  // 주방: 서쪽 벽 키큰장(전자레인지 칸), 상부장, 동쪽 냉장고장(빈 칸 2개) + 거실 쪽 유리 장식장
  { name: '주방 키큰장 (전자레인지 칸)', type: 'closet', r: [4150, 800, 4750, 3950], h: 2300, color: '#eeebe3' },
  { name: '주방 상부장 (후드 위)', type: 'closet', r: [5200, 100, 5750, 450], z: 1900, h: 400, color: '#eeebe3' },
  { name: '주방 상부장 (창 오른쪽)', type: 'closet', r: [6950, 100, 7950, 450], z: 1450, h: 850, color: '#eeebe3' },
  { name: '냉장고장 상부장', type: 'closet', r: [7400, 1950, 8150, 3700], z: 1950, h: 350, color: '#eeebe3' },
  { name: '냉장고장 옆판', type: 'closet', r: [7400, 1950, 8150, 2000], h: 1950, color: '#eeebe3' },
  { name: '냉장고장 칸막이', type: 'closet', r: [7400, 2800, 8150, 2850], h: 1950, color: '#eeebe3' },
  { name: '주방 콘센트 (창 아래)', type: 'outlet', r: [6110, 100, 6190, 120], z: 1000, h: 80, color: '#e9e9e6' },
  { name: '주방 콘센트 (상부장 아래)', type: 'outlet', r: [7620, 100, 7780, 120], z: 1050, h: 80, color: '#e9e9e6' },
  { name: '냉장고장 콘센트', type: 'outlet', r: [8130, 2560, 8150, 2640], z: 400, h: 80, color: '#e9e9e6' },
  // 거실: 동쪽 벽(작은방1 쪽) 월패드·스위치·콘센트·TV/랜 단자, 서쪽 아트월 콘센트, 안방 문 옆 스위치·온도조절기
  { name: '거실 월패드 (인터폰)', type: 'other', r: [8280, 6000, 8300, 6250], z: 1400, h: 220, color: '#cfcfcf' },
  { name: '거실 스위치 (월패드 아래)', type: 'switch', r: [8280, 6065, 8300, 6185], z: 1150, h: 90, color: '#c9c9c9' },
  { name: '거실 콘센트 (월패드 쪽)', type: 'outlet', r: [8280, 5960, 8300, 6040], z: 250, h: 80, color: '#e9e9e6' },
  { name: '거실 TV·랜 단자', type: 'lan', r: [8280, 6740, 8300, 6820], z: 250, h: 120, color: '#e9e9e6' },
  { name: '거실 콘센트 (TV 단자 옆)', type: 'outlet', r: [8280, 6830, 8300, 6910], z: 250, h: 120, color: '#e9e9e6' },
  { name: '거실 콘센트 (창 쪽)', type: 'outlet', r: [8280, 8560, 8300, 8640], z: 300, h: 80, color: '#e9e9e6' },
  { name: '거실 콘센트 (아트월)', type: 'outlet', r: [4150, 7020, 4170, 7180], z: 300, h: 80, color: '#e9e9e6' },
  { name: '거실 스위치 (안방 문 옆)', type: 'switch', r: [4150, 4250, 4170, 4370], z: 1150, h: 90, color: '#c9c9c9' },
  { name: '거실 온도조절기', type: 'other', r: [4150, 4130, 4170, 4210], z: 1150, h: 90, color: '#9a9a9a' },
  { name: '거실 콘센트 (안방 문 옆)', type: 'outlet', r: [4150, 4270, 4170, 4350], z: 300, h: 80, color: '#e9e9e6' },
  { name: '복도 스위치 (욕실 문 옆)', type: 'switch', r: [9160, 4400, 9320, 4420], z: 1150, h: 90, color: '#c9c9c9' },
  // 다용도실: 북쪽 벽 가스 계량기, 남쪽 벽 세탁기 수전(위·아래)
  { name: '가스 계량기', type: 'other', r: [10100, 850, 10300, 1000], z: 1450, h: 350, color: '#e8e4d8' },
  { name: '세탁기 수전 (냉·온)', type: 'other', r: [9650, 1820, 9850, 1900], z: 950, h: 150, color: '#b8b8b8' },
  { name: '다용도실 하부 수전', type: 'other', r: [9700, 1820, 9900, 1900], z: 200, h: 150, color: '#b8b8b8' },
  // 작은방1 사진(2026-12): 문 오른쪽 온도조절기·스위치, 서쪽·동쪽 벽 낮은 콘센트(랜·TV 단자 포함)
  { name: '작은방1 온도조절기', type: 'other', r: [9560, 5800, 9660, 5820], z: 1300, h: 100, color: '#b9c0c6' },
  { name: '작은방1 스위치', type: 'switch', r: [9570, 5800, 9650, 5820], z: 1080, h: 80, color: SWC },
  { name: '작은방1 콘센트 (서쪽 벽, 랜·TV 단자)', type: 'outlet', r: [8400, 7820, 8420, 7980], z: 250, h: 90, color: '#e9e9e6' },
  { name: '작은방1 콘센트 (동쪽 벽, 단자)', type: 'outlet', r: [11230, 6920, 11250, 7080], z: 250, h: 90, color: '#e9e9e6' },
  // 작은방2 사진(2026-12): 문과 붙박이장 사이 온도조절기·스위치, 서쪽 벽(문 쪽)·동쪽 벽 콘센트
  { name: '작은방2 온도조절기', type: 'other', r: [12340, 5800, 12430, 5820], z: 1300, h: 90, color: '#b9c0c6' },
  { name: '작은방2 스위치', type: 'switch', r: [12345, 5800, 12425, 5820], z: 1080, h: 80, color: SWC },
  { name: '작은방2 콘센트 (서쪽 벽, 단자)', type: 'outlet', r: [11350, 7520, 11370, 7680], z: 250, h: 90, color: '#e9e9e6' },
  { name: '작은방2 콘센트 (동쪽 벽)', type: 'outlet', r: [14230, 6750, 14250, 6830], z: 250, h: 120, color: '#e9e9e6' },
];

// ───────────────────── 빌드 ─────────────────────
const key = (p: P) => `${Math.round(p[0])},${Math.round(p[1])}`;
const vertexIds = new Map<string, string>();
const vertices: { id: string; x: number; y: number }[] = [];
const vid = (p: P) => {
  const k = key(p);
  let id = vertexIds.get(k);
  if (!id) {
    id = `v${vertices.length + 1}`;
    vertexIds.set(k, id);
    vertices.push({ id, x: p[0], y: p[1] });
  }
  return id;
};

type Seg = { a: P; b: P; kind: 'exterior' | 'interior' | 'virtual' };
const segs: Seg[] = [];
for (const loop of exterior) for (let i = 0; i < loop.length - 1; i++) segs.push({ a: loop[i], b: loop[i + 1], kind: 'exterior' });
for (const [a, b] of interior) segs.push({ a, b, kind: 'interior' });
for (const [a, b] of virtual) segs.push({ a, b, kind: 'virtual' });

// 모든 점 등록
for (const s of segs) { vid(s.a); vid(s.b); }
for (const r of roomsDef) r.poly.forEach(vid);

const onSegInterior = (p: P, a: P, b: P) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
  if (t <= 1e-6 || t >= 1 - 1e-6) return -1;
  const cx = a[0] + t * dx, cy = a[1] + t * dy;
  return Math.hypot(p[0] - cx, p[1] - cy) < 0.5 ? t : -1;
};

// 벽 분할 (T 접합)
const walls: Record<string, unknown>[] = [];
const wallSegs: { id: string; a: P; b: P }[] = [];
for (const s of segs) {
  const pts: { t: number; p: P }[] = [{ t: 0, p: s.a }, { t: 1, p: s.b }];
  for (const vx of vertices) {
    const t = onSegInterior([vx.x, vx.y], s.a, s.b);
    if (t > 0) pts.push({ t, p: [vx.x, vx.y] });
  }
  pts.sort((x, y) => x.t - y.t);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i].p, b = pts[i + 1].p;
    const aId = vid(a), bId = vid(b);
    if (wallSegs.some((w) => (w.a === a && w.b === b) || (key(w.a) === key(b) && key(w.b) === key(a)) || (key(w.a) === key(a) && key(w.b) === key(b)))) continue;
    const id = `w${walls.length + 1}`;
    const L = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
    const t = s.kind === 'exterior' ? EXT : s.kind === 'interior' ? INT : 0;
    walls.push({ id, a: aId, b: bId, kind: s.kind, thickness: M(t), height: M(H), length: M(L) });
    wallSegs.push({ id, a, b });
  }
}

// 방 폴리곤에 경계 위 꼭짓점 삽입
const rooms = roomsDef.map((r) => {
  const ids: string[] = [];
  for (let i = 0; i < r.poly.length; i++) {
    const a = r.poly[i], b = r.poly[(i + 1) % r.poly.length];
    ids.push(vid(a));
    const mids = vertices
      .map((vx) => ({ vx, t: onSegInterior([vx.x, vx.y], a, b) }))
      .filter((x) => x.t > 0)
      .sort((x, y) => x.t - y.t);
    for (const mm of mids) ids.push(mm.vx.id);
  }
  return {
    id: r.id, name: r.name, type: r.type, vertexIds: ids,
    ceilingHeight: M(H),
    trayCeiling: { enabled: !!r.tray, height: M(2400, 'unmeasured'), inset: r.tray ? 500 : 400 },
    innerWidth: M(0, 'unmeasured'),
    innerDepth: M(0, 'unmeasured'),
    measuredArea: M(0, 'unmeasured'),
    ...(r.memo ? { memo: r.memo } : {}),
  };
});

// 개구부 → 벽 찾기
const openings = openingsDef.map((o, i) => {
  const ws = wallSegs.find((w) => {
    const ta = onSegInterior(o.from, w.a, w.b);
    const tb = onSegInterior(o.to, w.a, w.b);
    return ta > 0 && tb > 0;
  });
  if (!ws) throw new Error(`개구부 "${o.name}" 가 놓일 벽을 찾지 못함`);
  const dx = ws.b[0] - ws.a[0], dy = ws.b[1] - ws.a[1];
  const L = Math.hypot(dx, dy);
  const ux = dx / L, uy = dy / L;
  const tf = (o.from[0] - ws.a[0]) * ux + (o.from[1] - ws.a[1]) * uy;
  const tt = (o.to[0] - ws.a[0]) * ux + (o.to[1] - ws.a[1]) * uy;
  const offset = Math.min(tf, tt);
  const width = Math.abs(tt - tf);
  const hinge = tf <= tt ? 'start' : 'end';
  let side: 1 | -1 = 1;
  if (o.toward) {
    const nx = -uy, ny = ux; // +90° 법선
    const mx = (o.from[0] + o.to[0]) / 2, my = (o.from[1] + o.to[1]) / 2;
    side = (o.toward[0] - mx) * nx + (o.toward[1] - my) * ny >= 0 ? 1 : -1;
  }
  const isWin = o.type === 'window';
  return {
    id: `op${i + 1}`, type: o.type, wallId: ws.id, name: o.name,
    offset: M(Math.round(offset)), width: M(Math.round(width)),
    height: M(o.height ?? (isWin ? 1200 : 2100)), sill: M(o.sill ?? (isWin ? 900 : 0)),
    hinge, side,
  };
});

const fixtures = fixturesDef.map((f, i) => ({
  id: `fx${i + 1}`, type: f.type, name: f.name,
  x: (f.r[0] + f.r[2]) / 2, y: (f.r[1] + f.r[3]) / 2, z: f.z ?? 0,
  w: f.r[2] - f.r[0], d: f.r[3] - f.r[1], h: f.h, rotation: 0, color: f.color, status: 'estimated',
}));

const SCALE = 23; // mm/px
const project = {
  schemaVersion: 1,
  id: 'prj_default',
  info: {
    name: '망포동 726 104동',
    address: '망포동 726 104동',
    memo: '평면도 이미지 비율 기반 추정 구조 (약 23mm/px). 모든 치수는 추정값이며 실측 후 수정 필요.',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  },
  units: 'mm',
  defaultCeilingHeight: M(H),
  vertices, walls, rooms, openings, fixtures,
  scenarios: [
    { id: 'sc_a', name: 'A안', furniture: [] },
    { id: 'sc_b', name: 'B안', furniture: [] },
  ],
  activeScenarioId: 'sc_a',
  referenceImage: {
    src: 'assets/floorplan.png',
    x: -5 * SCALE, y: -50 * SCALE, width: 648 * SCALE, height: 462 * SCALE,
    opacity: 0.35, visible: false,
  },
  settings: {
    theme: 'system', gridSize: 500, showGrid: true, snapGrid: true, snapStep: 50, snapWall: true,
    showDimensions: true, showAllWallDims: false, showFurniture: true, showCeiling: false, showWalls: true,
    wallDisplayHeight: null, wallOpacity: 1, clearanceMin: 600,
  },
};

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/default-project.json');
writeFileSync(out, JSON.stringify(project, null, 2) + '\n');
console.log(`생성: ${out}\n꼭짓점 ${vertices.length}, 벽 ${walls.length}, 방 ${rooms.length}, 개구부 ${openings.length}, 설비 ${fixtures.length}`);
