import { furnitureParts } from '../furniture/shapes';
/**
 * 파라메트릭(Procedural) 가구 모델 — 실제 제품의 모서리 곡률·부품 구조를 재현.
 * - 로컬 좌표(mm): x = 가로(-w/2..w/2), y = 높이(0..h), z = 깊이(-d/2..d/2), +z = 앞 (shapes.ts 와 같음)
 * - 원점 = 바닥면 중심, 모든 부품은 등록 치수(w×d×h) 상자 안 (tests/procedural.test.ts 검사)
 * - 치수가 바뀌면 부품 길이만 늘고 줄어든다 (두께·모서리 반경 등은 실제 값 유지 → 비균등 스케일 왜곡 없음)
 * - 재질 슬롯별로 지오메트리를 합쳐 가구 1개 = 그리기 호출 몇 번 (UV 는 m 단위 박스 투영 → 실제 크기 질감)
 * DOM 비의존 (Three 지오메트리만) → node 에서 테스트 가능
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MatKind } from './materials3d';

/** 재질 슬롯: 가구 색(base) 기반 또는 고정 색 */
export interface Slot {
  mat: MatKind;
  color: 'base' | 'baseDark' | 'baseLight' | `#${string}`;
}

export interface ProceduralPart {
  slot: Slot;
  geometry: THREE.BufferGeometry;
}

export interface ProceduralModel {
  parts: ProceduralPart[];
  triangles: number;
}

const slotKey = (s: Slot) => `${s.mat}|${s.color}`;

class Builder {
  private bySlot = new Map<string, { slot: Slot; geos: THREE.BufferGeometry[] }>();

  add(slot: Slot, g: THREE.BufferGeometry, swapUV = false): void {
    let geo = g.index ? g.toNonIndexed() : g;
    if (geo !== g) g.dispose();
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
    geo.clearGroups();
    if (!geo.attributes.normal) geo.computeVertexNormals();
    boxUV(geo, swapUV);
    const k = slotKey(slot);
    let e = this.bySlot.get(k);
    if (!e) this.bySlot.set(k, (e = { slot, geos: [] }));
    e.geos.push(geo);
  }

  /** 둥근 모서리 상자 (x0..x1, y0..y1, z0..z1), r = 모서리 반경 mm */
  rbox(slot: Slot, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, opts: { seg?: number; rotX?: number; swapUV?: boolean } = {}): void {
    const sx = Math.max(1, x1 - x0);
    const sy = Math.max(1, y1 - y0);
    const sz = Math.max(1, z1 - z0);
    const rr = Math.max(0.01, Math.min(r, sx / 2 - 0.01, sy / 2 - 0.01, sz / 2 - 0.01));
    const g = rr < 0.5 ? new THREE.BoxGeometry(sx, sy, sz) : new RoundedBoxGeometry(sx, sy, sz, opts.seg ?? 3, rr);
    if (opts.rotX) g.rotateX(opts.rotX);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.add(slot, g, opts.swapUV);
  }

  /** 세로 원기둥/원뿔대 (반경 rBottom → rTop) */
  cylY(slot: Slot, x: number, z: number, y0: number, y1: number, rBottom: number, rTop = rBottom, seg = 20): void {
    const g = new THREE.CylinderGeometry(rTop, rBottom, Math.max(0.5, y1 - y0), seg);
    g.translate(x, (y0 + y1) / 2, z);
    this.add(slot, g, true);
  }

  /** 회전체: 단면 점 (반경, 높이) 를 y축으로 회전 */
  lathe(slot: Slot, x: number, z: number, profile: [number, number][], seg = 40): void {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
    g.translate(x, 0, z);
    this.add(slot, g);
  }

  /** 두 점 사이 사각 단면 막대 (t×t, 기울어진 다리·별다리) */
  beam(slot: Slot, a: THREE.Vector3, b: THREE.Vector3, tx: number, tz = tx, r = 3): void {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const g = r > 0.5 ? new RoundedBoxGeometry(tx, len, tz, 2, Math.min(r, tx / 2 - 0.01, tz / 2 - 0.01)) : new THREE.BoxGeometry(tx, len, tz);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    this.add(slot, g, true);
  }

  /** 수평 타원판 (반경 rx·rz, 두께 y0..y1) — 타원 상판·선반 */
  ellipse(slot: Slot, x: number, z: number, y0: number, y1: number, rx: number, rz: number, seg = 64, swapUV = false): void {
    const g = new THREE.CylinderGeometry(1, 1, Math.max(0.5, y1 - y0), seg);
    g.scale(rx, 1, rz);
    g.computeVertexNormals();
    g.translate(x, (y0 + y1) / 2, z);
    this.add(slot, g, swapUV);
  }

  /** 두 점 사이 둥근 막대 (반경 ra → rb) — 기울어진 원목 다리·가로대 */
  rod(slot: Slot, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb = ra, seg = 16): void {
    const dir = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(rb, ra, dir.length(), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    const mid = a.clone().add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    this.add(slot, g, true);
  }

  sphere(slot: Slot, x: number, y: number, z: number, r: number): void {
    const g = new THREE.SphereGeometry(r, 12, 8);
    g.translate(x, y, z);
    this.add(slot, g);
  }

  finish(): ProceduralModel {
    const parts: ProceduralPart[] = [];
    let triangles = 0;
    for (const { slot, geos } of this.bySlot.values()) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) geos.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      triangles += merged.attributes.position.count / 3;
      parts.push({ slot, geometry: merged });
    }
    return { parts, triangles };
  }
}

/** 박스 투영 UV (m 단위): 법선의 주축에 따라 나머지 두 축 좌표를 사용 → 실제 크기 기준 질감 배율 */
function boxUV(g: THREE.BufferGeometry, swap: boolean): void {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * 0.001;
    const y = pos.getY(i) * 0.001;
    const z = pos.getZ(i) * 0.001;
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) [u, v] = [x, z];
    else if (ax >= az) [u, v] = [z, y];
    else [u, v] = [x, y];
    if (swap) [u, v] = [v, u];
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const S = {
  base: (mat: MatKind): Slot => ({ mat, color: 'base' }),
  fixed: (mat: MatKind, color: `#${string}`): Slot => ({ mat, color }),
};

type BuildFn = (b: Builder, w: number, d: number, h: number) => void;

const BUILDERS: Record<string, BuildFn> = {
  // 지누스 얼티마 30cm 유로탑: 니트 원단 본체 + 회색 띠 + 위 패드 (모서리 둥글게 부풂)
  'mattress-king': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const top = Math.min(80, h * 0.3);
    const knit = S.base('fabric');
    b.rbox(knit, -W, 0, -D, W, h - top - 20, D, 30);
    b.rbox(S.fixed('fabric', '#8d8c88'), -W + 1, h - top - 24, -D + 1, W - 1, h - top + 2, D - 1, 10);
    b.rbox(knit, -W + 12, h - top - 4, -D + 12, W - 12, h, D - 12, 38, { seg: 4 });
    // 앞(발쪽) 옆면: 세로 퀼팅선 7줄 + 브랜드 라벨 (shapes.ts 와 같은 위치, 표면에서 2~3mm)
    const seam = S.fixed('fabric', '#dcd6cb');
    for (let i = 1; i < 8; i++) {
      const x = -W + (w / 8) * i;
      b.rbox(seam, x - 3, 15, D - 1, x + 3, h - top - 35, D + 2, 1);
    }
    b.rbox(S.fixed('fabric', '#5a5d61'), W - 260, h - top - 110, D - 1, W - 190, h - top - 40, D + 3, 3);
  },

  // 한샘 포엠 호텔침대 킹 기본형+서랍: 원목 무늬 평상형 받침(245) + 통판 헤드보드(912, 헤드 조명 바) + 한쪽 서랍 2개(손잡이 홈)
  // 폭이 1650 보다 크면 오른쪽에 멀티 패널(선반 2단·콘센트·조명) — shapes.ts 와 같은 규칙
  'bed-poem-king': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const oak = S.base('oak');
    const dark = S.fixed('paintMatte', '#2e2a26');
    const lightBar = S.fixed('plastic', '#f3efe6');
    const headT = Math.min(60, d * 0.05);
    const base = Math.min(245, h * 0.3);
    const leg = 15;
    const top = 25;
    const z0 = -D + headT;
    const panelW = Math.max(0, w - 1650);
    const R = W - panelW; // 침대 본체 오른쪽 끝
    b.rbox(oak, -W, 0, -D, R, h, z0, 8); // 헤드보드
    b.rbox(lightBar, -W + 60, h - 90, z0 - 1, R - 60, h - 78, z0 + 5, 3); // 헤드 조명 바
    b.rbox(oak, -W, base - top, z0, R, base, D, 5); // 상판
    b.rbox(oak, -W, leg, D - 25, R, base - top, D, 4); // 발쪽 판
    b.rbox(oak, -W, leg, z0, -W + 25, base - top, D - 25, 3); // 서랍 없는 옆판
    b.rbox(dark, R - 40, leg, z0, R - 26, base - top, D - 25, 1); // 서랍 뒤 몸통 (틈 사이로 어둡게)
    b.rbox(dark, -W + 25, leg, z0, R - 40, leg + 18, D - 25, 1); // 바닥 받침
    for (const sx of [-1, 1]) for (const sz of [0, 1]) {
      const x = sx < 0 ? -W + 35 : R - 65;
      const z = sz === 0 ? z0 + 20 : D - 55;
      b.rbox(dark, x, 0, z, x + 30, leg, z + 30, 2);
    }
    // 서랍 2개: 앞판 + 위쪽 손잡이 홈 (앞판보다 12mm 들어간 띠)
    const len = (d - headT - 25 - 30) / 2;
    const groove = 22;
    for (let i = 0; i < 2; i++) {
      const za = z0 + 15 + len * i;
      const zb = za + len - 8;
      b.rbox(oak, R - 25, leg + 8, za, R, base - top - 3 - groove, zb, 3);
      b.rbox(oak, R - 25, base - top - 3 - groove, za, R - 12, base - top - 3, zb, 1);
    }
    if (panelW > 40) {
      b.rbox(oak, R, 0, -D, W, h, z0, 8);
      for (const k of [0.32, 0.55]) b.rbox(oak, R + 25, h * k, z0, W - 25, h * k + 22, z0 + 180, 3); // 선반
      const cx = R + panelW / 2;
      b.rbox(S.fixed('plastic', '#1b1c1e'), cx - 55, base + 120, z0, cx + 55, base + 190, z0 + 8, 4); // 콘센트·USB
      b.rbox(lightBar, R + 30, h - 90, z0 - 1, W - 30, h - 78, z0 + 5, 3);
    }
  },

  // 이케아 란스크로나 3인: 금속 다리 150, 좌석 440, 팔걸이 폭 120, 두툼한 방석 2 + 뒤로 기운 등쿠션 2
  'sofa-landskrona': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const cloth = S.base('fabric');
    const legH = Math.min(150, h * 0.2);
    const arm = Math.min(120, w * 0.08);
    const seatTop = Math.min(440, h * 0.57);
    const back = Math.min(200, d * 0.25);
    const armTop = Math.min(620, h * 0.8);
    const inner = w - arm * 2;
    b.rbox(cloth, -W + 4, legH, -D + 4, W - 4, seatTop - 110, D - 4, 25); // 받침
    b.rbox(cloth, -W + 4, legH, -D, W - 4, h - 120, -D + 90, 35); // 등판
    b.rbox(cloth, -W, legH, -D, -W + arm, armTop, D, 45, { seg: 4 }); // 팔걸이
    b.rbox(cloth, W - arm, legH, -D, W, armTop, D, 45, { seg: 4 });
    const tilt = (8 * Math.PI) / 180;
    for (let i = 0; i < 2; i++) {
      const x0 = -W + arm + (inner / 2) * i + 6;
      const x1 = -W + arm + (inner / 2) * (i + 1) - 6;
      b.rbox(cloth, x0, seatTop - 115, -D + back, x1, seatTop, D - 8, 45, { seg: 4 }); // 방석
      // 등쿠션: 위가 뒤로 8° 기움
      const cy0 = seatTop;
      const cy1 = h - 18;
      const cz = -D + 90 + 80;
      b.rbox(cloth, x0, cy0, cz - 75, x1, cy1, cz + 75, 60, { seg: 4, rotX: -tilt }); // 상자 중심 기준 회전
    }
    const chrome = S.fixed('chrome', '#d9dadc');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (W - 60);
      const z = sz * (D - 60);
      b.cylY(chrome, x, z, 0, legH, 16, 22, 16);
    }
  },

  // 이케아 쉬비크 3인 (그란/봄스타드 블랙): 2280×950×830, 좌석 높이 450·깊이 600, 넓은 상자형 팔걸이 240,
  // 가죽 방석 2 + 등쿠션 2(살짝 뒤로 기움), 안쪽으로 들어간 검은 발 (좌석 = 천연가죽, 몸통 = 인조가죽)
  'sofa-jesto-4': (b, w, d, h) => {
    for (const p of furnitureParts('sofa-jesto-4', w, d, h)) {
      const foot = p.tone === 'metal';
      const mat = foot ? S.fixed('plastic', '#272423') : S.base('leather');
      const radius = foot ? 4 : p.sy > h * 0.4 || p.tone === 'light' ? 74 : 30;
      b.rbox(mat, p.x-p.sx/2, p.y-p.sy/2, p.z-p.sz/2, p.x+p.sx/2, p.y+p.sy/2, p.z+p.sz/2, radius, { seg: 4 });
    }
  },
  'sofa-kivik': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const frame = S.base('leatherFaux');
    const hide = S.base('leather');
    const foot = 20;
    const arm = Math.min(240, w * 0.11);
    const armTop = Math.min(640, h * 0.77);
    const seatTop = Math.min(450, h * 0.54);
    const seatT = 160;
    const backFrame = Math.min(150, d * 0.16);
    const cushFront = Math.min(350, d * 0.37); // 등쿠션 앞면 (여기서 앞까지 = 좌석 깊이 600)
    const inner = w - arm * 2;
    b.rbox(frame, -W + arm - 10, foot, -D + 6, W - arm + 10, seatTop - seatT, D - 6, 12); // 좌석 받침
    b.rbox(frame, -W + arm - 10, foot, -D, W - arm + 10, armTop, -D + backFrame, 15); // 낮은 등판
    b.rbox(frame, -W, foot, -D, -W + arm, armTop, D, 22, { seg: 3 }); // 팔걸이 (상자형)
    b.rbox(frame, W - arm, foot, -D, W, armTop, D, 22, { seg: 3 });
    const tilt = (6 * Math.PI) / 180;
    for (let i = 0; i < 2; i++) {
      const x0 = -W + arm + (inner / 2) * i + 4;
      const x1 = -W + arm + (inner / 2) * (i + 1) - 4;
      b.rbox(hide, x0, seatTop - seatT, -D + backFrame, x1, seatTop, D - 4, 40, { seg: 4 }); // 방석
      const cz0 = -D + backFrame - 30;
      b.rbox(hide, x0, seatTop - 10, cz0, x1, h - 14, -D + cushFront, 55, { seg: 4, rotX: -tilt }); // 등쿠션
    }
    const black = S.fixed('plastic', '#151515');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (W - 90);
      const z = sz * (D - 90);
      b.rbox(black, x - 30, 0, z - 30, x + 30, foot + 2, z + 30, 3);
    }
  },

  // 이케아 스톡홀름 커피테이블 180×59 (호두나무무늬목): 타원 상판(높이 400) + 바깥으로 벌어진 원목 다리 4 + 등나무 엮음 선반(높이 240)
  'table-stockholm': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const wood = S.base('walnut');
    const topT = Math.min(30, h * 0.08);
    b.ellipse(wood, 0, 0, h - topT, h, W, D, 64, true); // 결 방향 = 긴 쪽
    const shelfY = Math.min(240, h * 0.6);
    const legTop = (sx: number, sz: number) => new THREE.Vector3(sx * Math.max(W * 0.4, W - 260), h - topT, sz * Math.max(D * 0.4, D - 75));
    const legFoot = (sx: number, sz: number) => new THREE.Vector3(sx * Math.max(W * 0.45, W - 205), 4, sz * Math.max(D * 0.45, D - 40)); // 기운 다리 끝면이 바닥 아래로 나가지 않게 4mm
    const at = (sx: number, sz: number, y: number) => legFoot(sx, sz).lerp(legTop(sx, sz), y / (h - topT));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.rod(wood, legFoot(sx, sz), legTop(sx, sz), 17, 22);
    // 선반: 다리 사이 가로대(앞뒤 길게·양끝 짧게) + 등나무 엮음 판
    const ry = shelfY - 12;
    for (const sz of [-1, 1]) b.rod(wood, at(-1, sz, ry), at(1, sz, ry), 12);
    for (const sx of [-1, 1]) b.rod(wood, at(sx, -1, ry), at(sx, 1, ry), 12);
    const sxr = at(1, 1, ry).x;
    const szr = at(1, 1, ry).z;
    b.ellipse(S.fixed('fabric', '#a07a4c'), 0, 0, shelfY - 20, shelfY - 6, sxr + 20, szr - 6, 48);
  },

  // 삼성 QNF95 KQ75QNF95AFXKR 스탠드형: 패널 1670×957.4×27.7, 전체 높이 1017.2, 스탠드 발 폭 416.9·깊이 301.2
  // 패널은 발 앞쪽에 서고 목이 뒤로 뻗음 (shapes.ts 와 같은 배치). 알루미늄 테두리 + 반사 유리 화면
  'tv-qnf95-75': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const panelT = 28;
    const footW = Math.min(417, w);
    const panelH = Math.min(957, h);
    const panelBottom = Math.max(0, h - panelH);
    const pz = Math.min(D, Math.max(-D + panelT, D - 85)); // 패널 앞면
    const stand = S.fixed('aluminium', '#4a4c4f');
    if (panelBottom > 5) {
      b.rbox(stand, -footW / 2, 0, -D, footW / 2, 22, D, 8); // 스탠드 발 (얇은 판)
      b.rbox(stand, -85, 18, pz - panelT - 120, 85, panelBottom + 60, pz - panelT, 10); // 목
    }
    b.rbox(S.fixed('plastic', '#1c1d1f'), -W + 2, panelBottom + 2, pz - panelT, W - 2, h - 2, pz - 4, 5); // 뒷판
    b.rbox(S.fixed('aluminium', '#3d3e40'), -W, panelBottom, pz - 7, W, h, pz - 1, 3); // 테두리
    b.rbox(S.base('screen'), -W + 5, panelBottom + 5, pz - 3, W - 5, h - 5, pz, 1); // 화면
  },

  // 이케아 칼락스 4×3 + 하부프레임 + 드뢰나 4: 바깥판 38(모서리 살짝 둥금), 칸막이 15
  'kallax-4x3': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const white = S.base('paintMatte');
    const base = Math.min(170, h * 0.15);
    const t = 38;
    const ti = 15;
    const cols = 4;
    const rows = 3;
    b.rbox(white, -W + 20, base - 40, -D + 20, W - 20, base, D - 20, 2);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx < 0 ? -W + 30 : W - 70;
      const z = sz < 0 ? -D + 30 : D - 70;
      b.rbox(white, x, 0, z, x + 40, base - 40, z + 40, 3);
    }
    b.rbox(white, -W, base, -D, W, base + t, D, 3);
    b.rbox(white, -W, h - t, -D, W, h, D, 3);
    b.rbox(white, -W, base, -D, -W + t, h, D, 3);
    b.rbox(white, W - t, base, -D, W, h, D, 3);
    b.rbox(white, -W + t, base + t, -D, W - t, h - t, -D + 6, 0); // 뒷면
    const cw = (w - t * 2) / cols;
    const ch = (h - base - t * 2) / rows;
    for (let i = 1; i < cols; i++) {
      const x = -W + t + cw * i;
      b.rbox(white, x - ti / 2, base + t, -D, x + ti / 2, h - t, D, 1.5);
    }
    for (let j = 1; j < rows; j++) {
      const y = base + t + ch * j;
      b.rbox(white, -W + t, y - ti / 2, -D, W - t, y + ti / 2, D, 1.5);
    }
    // 드뢰나(패브릭 수납함) + 앞면 손잡이 구멍
    for (let i = 0; i < cols; i++) {
      const x0 = -W + t + cw * i + ti / 2 + 6;
      const x1 = -W + t + cw * (i + 1) - ti / 2 - 6;
      const y0 = base + t + 4;
      const y1 = base + t + ch - ti / 2 - 6;
      b.rbox(S.base('fabric'), x0, y0, -D + 30, x1, y1, D - 8, 12);
      const cx = (x0 + x1) / 2;
      b.rbox(S.fixed('paintMatte', '#3a3835'), cx - 45, y1 - 70, D - 9, cx + 45, y1 - 40, D - 7, 12);
    }
  },

  // 이케아 우테스펠라레 160×80: 상판(모서리 둥금) + 분체도장 사각 파이프 다리(양쪽 ㄷ자 프레임) + 가로대
  'desk-utespelare': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const top = Math.min(25, h * 0.05);
    const metal = S.fixed('powderMetal', '#8e9398');
    const legT = 40;
    b.rbox(S.base('oak'), -W, h - top, -D, W, h, D, 8);
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? -W + 60 : W - 60 - legT;
      b.rbox(metal, x0, 0, -D + 40, x0 + legT, h - top, -D + 40 + legT, 4, { swapUV: true });
      b.rbox(metal, x0, 0, D - 40 - legT, x0 + legT, h - top, D - 40, 4, { swapUV: true });
      b.rbox(metal, x0, h - top - 50, -D + 40, x0 + legT, h - top, D - 40, 4);
      b.rbox(metal, x0 - 5, 0, -D + 30, x0 + legT + 5, 12, -D + 50 + legT, 3); // 수평 조절발
      b.rbox(metal, x0 - 5, 0, D - 50 - legT, x0 + legT + 5, 12, D - 30, 3);
    }
    b.rbox(metal, -W + 60, h - top - 90, -D + 60, W - 60, h - top - 60, -D + 90, 4);
    // 케이블 트레이 (상판 아래 뒤쪽, 검은 그물망 바구니: 바닥 + 앞 테두리)
    const tray = S.fixed('powderMetal', '#26272a');
    b.rbox(tray, -W + 120, h - top - 150, -D + 35, W - 120, h - top - 142, -D + 150, 2);
    b.rbox(tray, -W + 120, h - top - 150, -D + 142, W - 120, h - top - 95, -D + 150, 2);
  },

  // 거실장 후보 (일룸 레가토 2000 AV장 / 슈퍼홈 그란데W 2000): 다리 60 + 몸통 + 상판 + 도어 4짝 (shapes.ts 와 같은 배치)
  // 레가토 = 다크우드 몸통 + 가운데 그레이매트 도어 2, 슈퍼홈 = 월넛
  'tvstand-legato-candidate': (b, w, d, h) => tvStand(b, w, d, h, true),
  'tvstand-superhome-candidate': (b, w, d, h) => tvStand(b, w, d, h, false),

  // 리바트하움 뉴 테크닉: 5발 받침 + 바퀴 + 크롬 가스실린더 + 패브릭 좌판 + 메시 등받이 + 헤드레스트 + 팔걸이
  'chair-livart-technic': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const black = S.fixed('plastic', '#1e1f21');
    const cloth = S.base('fabric');
    const seatH = Math.min(480, h * 0.38);
    const R = Math.min(W, D) - 32;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const tip = new THREE.Vector3(Math.sin(a) * R, 62, Math.cos(a) * R);
      b.beam(black, new THREE.Vector3(Math.sin(a) * 30, 95, Math.cos(a) * 30), tip, 42, 28, 6);
      b.sphere(black, tip.x, 26, tip.z, 26); // 바퀴
    }
    b.cylY(black, 0, 0, 60, 120, 45, 40);
    b.cylY(S.fixed('chrome', '#dadbdd'), 0, 0, 120, seatH - 80, 15);
    b.cylY(black, 0, 0, 120, 230, 24);
    b.rbox(black, -110, seatH - 100, -120, 110, seatH - 60, 120, 10); // 틸팅 장치
    b.rbox(cloth, -W + 70, seatH - 70, -D + 60, W - 70, seatH, D - 20, 35, { seg: 4 }); // 좌판
    // 등받이 지지대 + 메시 등받이 (살짝 뒤로 기울어진 판) + 헤드레스트
    b.rbox(black, -35, seatH - 60, -D + 20, 35, seatH + 140, -D + 55, 10);
    const back = S.fixed('fabric', '#26282b');
    b.rbox(back, -W + 100, seatH + 90, -D + 12, W - 100, h - 170, -D + 52, 30, { seg: 4 });
    b.rbox(black, -W + 90, seatH + 80, -D + 8, W - 90, seatH + 110, -D + 56, 12); // 허리 지지대
    b.rbox(back, -W + 180, h - 140, -D + 4, W - 180, h, -D + 50, 22, { seg: 4 });
    b.rbox(black, -18, h - 190, -D + 2, 18, h - 120, -D + 20, 6);
    // 팔걸이
    for (const sx of [-1, 1]) {
      const x = sx * (W - 38); // 팔걸이 바깥 = 등록 폭 705
      b.rbox(black, x - 18, seatH - 50, -40, x + 18, seatH + 200, 0, 6);
      b.rbox(S.fixed('leatherFaux', '#1a1b1d'), x - 38, seatH + 200, -D + 130, x + 38, seatH + 228, D - 110, 12);
    }
  },

  // 삼성 비스포크 AI 스팀 울트라: 유광 스테이션 탑 + 물통 창 + 경사판 + 원형 본체(라이다)
  'robot-steam-ultra': (b, w, d, h) => {
    const W = w / 2;
    const D = d / 2;
    const tower = Math.min(250, d * 0.5);
    const robot = Math.min(359, w - 20, d - tower);
    const gloss = S.base('paintGloss');
    b.rbox(gloss, -W, 0, -D, W, h, -D + tower, 28, { seg: 4 }); // 스테이션 몸체
    b.rbox(S.fixed('plastic', '#cfd0cd'), -W + 14, h - 26, -D + 14, W - 14, h, -D + tower - 14, 10); // 윗면 덮개
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? -W + 30 : 8;
      const x1 = sx < 0 ? -8 : W - 30;
      b.rbox(S.fixed('plastic', '#7c8187'), x0, h * 0.35, -D + tower, x1, h - 60, -D + tower + 4, 8); // 물통 창
    }
    b.rbox(S.fixed('plastic', '#d9d9d5'), -W + 4, 0, -D + tower - 20, W - 4, 20, D, 6); // 경사판
    const rr = robot / 2;
    const y0 = 20;
    const y1 = Math.min(120, h);
    b.lathe(S.fixed('paintGloss', '#dcdbd6'), 0, D - rr, [
      [0, y0], [rr - 12, y0], [rr - 2, y0 + 8], [rr, y0 + 22], [rr, y1 - 24], [rr - 4, y1 - 8], [rr - 16, y1 - 1], [0, y1 - 1],
    ]);
    b.cylY(S.fixed('plastic', '#2a2b2d'), 0, D - rr - rr * 0.35, y1 - 2, Math.min(y1 + 14, h), 42, 38, 24); // 라이다
  },
};

// 오늘의집 레이어 페이브 클라우드 천연가죽 소파 (3인 W2100 / 4인 W2850, D1050, H760): 모듈 2·3개, 넓은 팔걸이(370),
// 팔걸이·등받이 위를 감싸는 두툼한 가죽 롤, 바깥 몸통 = PVC, 앉는 면·안쪽 = 천연가죽, 좌석 깊이 680
function paveCloud(b: Builder, w: number, d: number, h: number): void {
  const W = w / 2;
  const D = d / 2;
  const hide = S.base('leather');
  const pvc = S.base('leatherFaux');
  const foot = 30;
  const arm = Math.min(370, w * 0.18);
  const back = Math.min(370, d * 0.35); // 1050 - 좌석 깊이 680
  const seatTop = Math.min(430, h * 0.57);
  const seatBase = seatTop - 150;
  const shellTop = h - 90;
  const roll = 110;
  const n = w > 2500 ? 3 : 2;
  for (const sx of [-1, 1]) {
    const xo = sx * W;
    const xi = sx * (W - arm);
    const [a0, a1] = sx < 0 ? [xo + 25, xi] : [xi, xo - 25];
    b.rbox(pvc, a0, foot, -D + 25, a1, shellTop, D - 10, 30); // 팔걸이 몸통 (PVC)
    const [r0, r1] = sx < 0 ? [xo, xi] : [xi, xo];
    b.rbox(hide, r0, h - roll, -D, r1, h, D, 50, { seg: 4 }); // 팔걸이 위 가죽 롤 (바깥으로 살짝 넘침)
    const [f0, f1] = sx < 0 ? [xi - 70, xi] : [xi, xi + 70];
    b.rbox(hide, f0, seatBase, -D + back - 60, f1, h - roll + 20, D - 30, 30); // 팔걸이 안쪽 가죽면
  }
  b.rbox(pvc, -W + arm - 10, foot, -D + 25, W - arm + 10, shellTop, -D + back - 60, 30); // 등받이 몸통
  b.rbox(hide, -W + arm - 10, h - roll, -D, W - arm + 10, h, -D + back - 30, 50, { seg: 4 }); // 등받이 위 가죽 롤
  b.rbox(pvc, -W + arm - 10, foot, -D + back - 70, W - arm + 10, seatBase, D - 25, 20); // 좌석 받침
  const inner = w - arm * 2;
  const tilt = (7 * Math.PI) / 180;
  for (let i = 0; i < n; i++) {
    const x0 = -W + arm + (inner / n) * i + 4;
    const x1 = -W + arm + (inner / n) * (i + 1) - 4;
    b.rbox(hide, x0, seatBase, -D + back, x1, seatTop, D - 12, 55, { seg: 4 }); // 방석 (구스)
    b.rbox(hide, x0, seatTop - 10, -D + back - 130, x1, h - roll + 30, -D + back + 10, 60, { seg: 4, rotX: -tilt }); // 등쿠션
  }
  const black = S.fixed('plastic', '#161616');
  const xs = [-W + 90, W - 90];
  for (let i = 1; i < n; i++) xs.push(-W + arm + (inner / n) * i);
  for (const x of xs) for (const z of [-D + 90, D - 90]) b.cylY(black, x, z, 0, foot + 2, 22, 22, 12);
}
for (const size of ['3', '4']) for (const color of ['white', 'black', 'tan']) BUILDERS[`sofa-pave-cloud-${size}-${color}`] = paveCloud;

function tvStand(b: Builder, w: number, d: number, h: number, legato: boolean): void {
  const W = w / 2;
  const D = d / 2;
  const wood = S.base('walnut');
  const legH = 60;
  b.rbox(wood, -W, legH, -D, W, h - 25, D - 6, 3);
  b.rbox(S.base('walnut'), -W, h - 25, -D, W, h, D, 4); // 상판
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (W - 50 - 17.5);
    const z = sz * (D - 50 - 17.5);
    b.cylY(S.fixed('powderMetal', '#2a2622'), x, z, 0, legH, 16, 18, 16);
  }
  const doors = 4;
  const dw = (w - 40) / doors;
  for (let i = 0; i < doors; i++) {
    const x0 = -W + 20 + dw * i + 5;
    const gray = legato && (i === 1 || i === 2);
    b.rbox(gray ? S.fixed('paintMatte', '#6f7173') : wood, x0, legH + 20, D - 6, x0 + dw - 10, h - 45, D, 2);
  }
}

export function hasProcedural(presetKey: string): boolean {
  return presetKey in BUILDERS;
}

/** 파라메트릭 모델 생성 (없으면 null). 지오메트리 단위는 mm */
export function buildProcedural(presetKey: string, w: number, d: number, h: number): ProceduralModel | null {
  const fn = BUILDERS[presetKey];
  if (!fn) return null;
  const b = new Builder();
  fn(b, w, d, h);
  return b.finish();
}
