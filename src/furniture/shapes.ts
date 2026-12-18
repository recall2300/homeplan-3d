/**
 * 3D 가구 형태 (DOM/Three 비의존 순수 데이터).
 * 가구 치수(w, d, h) 상자 안에 들어가는 부품(상자/원기둥) 목록을 만든다.
 * 로컬 좌표(mm): x = 가로(-w/2..w/2), y = 높이(0..h), z = 깊이(-d/2..d/2), +z = 앞쪽 (2D 로컬 +y)
 */

export type PartTone =
  | 'main' // 가구 색
  | 'dark' // 가구 색을 어둡게 (다리, 프레임)
  | 'light' // 가구 색을 밝게 (쿠션, 상판)
  | 'fabric' // 밝은 패브릭 (침구)
  | 'metal' // 금속
  | 'screen' // 검은 화면/유리
  | 'white'; // 흰색 가전 면

export interface FurniturePart {
  shape: 'box' | 'cyl';
  /** 부품 중심 (mm, 로컬) */
  x: number;
  y: number;
  z: number;
  /** 크기 (mm): 원기둥은 sx = 지름, sy = 높이 */
  sx: number;
  sy: number;
  sz: number;
  tone: PartTone;
}

const clampPos = (v: number, min = 1) => Math.max(min, v);

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, tone: PartTone): FurniturePart {
  return { shape: 'box', x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, sx: clampPos(x1 - x0), sy: clampPos(y1 - y0), sz: clampPos(z1 - z0), tone };
}

function cyl(x: number, z: number, y0: number, y1: number, dia: number, tone: PartTone): FurniturePart {
  return { shape: 'cyl', x, y: (y0 + y1) / 2, z, sx: clampPos(dia), sy: clampPos(y1 - y0), sz: clampPos(dia), tone };
}

/** 네 다리 (상자 모서리에서 inset 만큼 안쪽) */
function legs(w: number, d: number, top: number, size: number, inset: number, tone: PartTone = 'dark', round = false): FurniturePart[] {
  const xs = [-w / 2 + inset + size / 2, w / 2 - inset - size / 2];
  const zs = [-d / 2 + inset + size / 2, d / 2 - inset - size / 2];
  const out: FurniturePart[] = [];
  for (const x of xs)
    for (const z of zs)
      out.push(round ? cyl(x, z, 0, top, size, tone) : box(x - size / 2, 0, z - size / 2, x + size / 2, top, z + size / 2, tone));
  return out;
}

export function furnitureParts(presetKey: string, w: number, d: number, h: number): FurniturePart[] {
  const W = w / 2;
  const D = d / 2;
  switch (presetKey) {
    case 'sofa': {
      const arm = Math.min(180, w * 0.1);
      const seatH = h * 0.5;
      const back = Math.min(220, d * 0.25);
      const legH = Math.min(80, h * 0.1);
      const cushions: FurniturePart[] = [];
      const n = w > 1600 ? 3 : w > 1000 ? 2 : 1;
      const inner = w - arm * 2;
      for (let i = 0; i < n; i++) {
        const x0 = -W + arm + (inner / n) * i + 8;
        const x1 = -W + arm + (inner / n) * (i + 1) - 8;
        cushions.push(box(x0, seatH - 120, -D + back, x1, seatH, D - 20, 'light'));
        cushions.push(box(x0, seatH, -D + 20, x1, h - 60, -D + back + 40, 'light'));
      }
      return [
        box(-W, legH, -D, W, seatH - 120, D, 'main'), // 받침
        box(-W, legH, -D, W, h - 80, -D + back, 'main'), // 등받이
        box(-W, legH, -D, -W + arm, h * 0.72, D, 'main'), // 팔걸이
        box(W - arm, legH, -D, W, h * 0.72, D, 'main'),
        ...cushions,
        ...legs(w, d, legH, 50, 40, 'dark'),
      ];
    }
    case 'bed-queen':
    case 'bed-king': {
      const frameH = Math.min(300, h * 0.6);
      const head = Math.min(120, d * 0.06);
      const headH = Math.max(h + 450, 900);
      return [
        box(-W, 60, -D + head, W, frameH, D, 'dark'), // 프레임
        box(-W + 20, frameH, -D + head + 10, W - 20, h, D - 20, 'fabric'), // 매트리스
        box(-W + 40, h, -D + head + 300, W - 40, h + 20, D - 40, 'light'), // 이불
        box(-W * 0.85, h, -D + head + 60, -40, h + 120, -D + head + 420, 'fabric'), // 베개
        box(40, h, -D + head + 60, W * 0.85, h + 120, -D + head + 420, 'fabric'),
        box(-W, 0, -D, W, headH, -D + head, 'main'), // 헤드보드
        ...legs(w, d - head, 60, 60, 30, 'dark').map((p) => ({ ...p, z: p.z + head / 2 })),
      ];
    }
    case 'bed-frame':
      return [box(-W, 80, -D, W, h, D, 'main'), box(-W, 0, -D, W, Math.max(h + 500, 800), -D + 80, 'main'), ...legs(w, d, 80, 60, 30, 'dark')];
    case 'sofa-landskrona': {
      // 이케아 란스크로나 3인: 다리 150, 좌석 높이 440, 팔걸이 폭 120, 방석 2 + 버튼 등쿠션 2
      const legH = Math.min(150, h * 0.2);
      const arm = Math.min(120, w * 0.08);
      const seatTop = Math.min(440, h * 0.57);
      const back = Math.min(200, d * 0.25);
      const armTop = Math.min(620, h * 0.8);
      const inner = w - arm * 2;
      const parts: FurniturePart[] = [
        box(-W, legH, -D, W, seatTop - 110, D, 'main'), // 받침
        box(-W, legH, -D, W, h - 120, -D + 90, 'main'), // 등판
        box(-W, legH, -D, -W + arm, armTop, D, 'main'), // 팔걸이
        box(W - arm, legH, -D, W, armTop, D, 'main'),
        ...legs(w, d, legH, 45, 40, 'dark', true),
      ];
      for (let i = 0; i < 2; i++) {
        const x0 = -W + arm + (inner / 2) * i + 6;
        const x1 = -W + arm + (inner / 2) * (i + 1) - 6;
        parts.push(box(x0, seatTop - 110, -D + back, x1, seatTop, D - 10, 'light')); // 방석
        parts.push(box(x0, seatTop, -D + 90, x1, h, -D + back + 20, 'light')); // 등쿠션
      }
      return parts;
    }
    case 'kallax-4x3': {
      // 이케아 칼락스 4×3 칸(147×112) + 하부프레임(약 170), 맨 아래 줄에 드뢰나 수납함 4개
      const base = Math.min(170, h * 0.15);
      const t = 38; // 바깥 판
      const ti = 15; // 안쪽 칸막이
      const cols = 4;
      const rows = 3;
      const parts: FurniturePart[] = [
        box(-W + 20, base - 40, -D + 20, W - 20, base, D - 20, 'main'), // 하부프레임 띠
        ...legs(w, d, base - 40, 40, 30, 'main'),
        box(-W, base, -D, W, base + t, D, 'main'), // 바닥판
        box(-W, h - t, -D, W, h, D, 'main'), // 윗판
        box(-W, base, -D, -W + t, h, D, 'main'), // 옆판
        box(W - t, base, -D, W, h, D, 'main'),
        box(-W, base, -D, W, h, -D + 6, 'main'), // 뒤쪽 (보기용 얇은 면)
      ];
      const cw = (w - t * 2) / cols;
      const ch = (h - base - t * 2) / rows;
      for (let i = 1; i < cols; i++) {
        const x = -W + t + cw * i;
        parts.push(box(x - ti / 2, base + t, -D, x + ti / 2, h - t, D, 'main'));
      }
      for (let j = 1; j < rows; j++) {
        const y = base + t + ch * j;
        parts.push(box(-W + t, y - ti / 2, -D, W - t, y + ti / 2, D, 'main'));
      }
      for (let i = 0; i < cols; i++) {
        const x0 = -W + t + cw * i + ti / 2 + 6;
        const x1 = -W + t + cw * (i + 1) - ti / 2 - 6;
        parts.push(box(x0, base + t + 4, -D + 30, x1, base + t + ch - ti / 2 - 6, D - 8, 'light')); // 드뢰나
      }
      return parts;
    }
    case 'desk-utespelare': {
      // 상판 + 양쪽 A자 다리(회색) + 가로대
      const top = Math.min(25, h * 0.05);
      const legT = 40;
      const parts: FurniturePart[] = [box(-W, h - top, -D, W, h, D, 'main')];
      for (const sx of [-1, 1]) {
        const x0 = sx < 0 ? -W + 60 : W - 60 - legT;
        parts.push(box(x0, 0, -D + 40, x0 + legT, h - top, -D + 40 + legT, 'metal'));
        parts.push(box(x0, 0, D - 40 - legT, x0 + legT, h - top, D - 40, 'metal'));
        parts.push(box(x0, h - top - 50, -D + 40, x0 + legT, h - top, D - 40, 'metal'));
      }
      parts.push(box(-W + 60, h - top - 90, -D + 60, W - 60, h - top - 60, -D + 90, 'metal'));
      return parts;
    }
    case 'robot-steam-ultra': {
      // 청정스테이션(뒤쪽 탑) + 앞쪽 경사판 위에 도킹한 본체(지름 약 360, 높이 100)
      const tower = Math.min(250, d * 0.5);
      const robot = Math.min(359, w - 20, d - tower);
      return [
        box(-W, 0, -D, W, h, -D + tower, 'white'), // 스테이션 몸체
        box(-W + 20, h - 40, -D + 20, W - 20, h - 10, -D + tower - 20, 'dark'), // 윗면 덮개 띠
        box(-W, 0, -D + tower, W, 20, D, 'white'), // 경사판
        cyl(0, D - robot / 2, 20, Math.min(120, h), robot, 'dark'), // 로봇 본체
      ];
    }
    case 'bed-poem-king': {
      // 한샘 포엠 호텔침대: 평상형 받침(높이 245, 옆판 230) + 헤드보드(912) + 한쪽 옆면 하부서랍 2개 + 헤드보드 콘센트
      const headT = Math.min(60, d * 0.05);
      const base = Math.min(245, h * 0.3);
      const leg = 15;
      const top = 25;
      const z0 = -D + headT;
      const parts: FurniturePart[] = [
        box(-W, 0, -D, W, h, z0, 'main'), // 헤드보드
        box(-W, base - top, z0, W, base, D, 'main'), // 상판
        box(-W, leg, D - 25, W, base - top, D, 'main'), // 발쪽 판
        box(-W, leg, z0, -W + 25, base - top, D, 'main'), // 서랍 없는 옆판
        box(-W + 25, leg, z0, W - 25, leg + 18, D - 25, 'dark'), // 바닥 받침
        ...legs(w, d - headT, leg, 30, 20, 'dark').map((q) => ({ ...q, z: q.z + headT / 2 })),
        box(-W + 120, base + 130, z0, -W + 200, base + 210, z0 + 6, 'screen'), // 콘센트
      ];
      // 서랍 2개 (오른쪽 옆면, 앞판 높이 195)
      const len = (d - headT - 25 - 30) / 2;
      for (let i = 0; i < 2; i++) {
        const za = z0 + 10 + len * i + 5;
        parts.push(box(W - 25, leg + 15, za, W, leg + 15 + 195, za + len - 10, 'light'));
      }
      return parts;
    }
    case 'mattress-king': {
      // 유로탑 매트리스: 본체 + 회색 띠 + 위 패드
      const top = Math.min(80, h * 0.3);
      return [
        box(-W, 0, -D, W, h - top - 20, D, 'fabric'),
        box(-W, h - top - 20, -D, W, h - top, D, 'dark'),
        box(-W + 15, h - top, -D + 15, W - 15, h, D - 15, 'light'),
      ];
    }
    case 'mattress':
      return [box(-W, 0, -D, W, h, D, 'fabric'), box(-W + 30, h - 30, -D + 30, W - 30, h, D - 30, 'light')];
    case 'sofa-table':
    case 'dining-table':
    case 'desk': {
      const top = Math.min(35, h * 0.08);
      const legSize = presetKey === 'sofa-table' ? 40 : 50;
      const parts = [box(-W, h - top, -D, W, h, D, 'main'), ...legs(w, d, h - top, legSize, 30, 'dark', presetKey === 'dining-table')];
      if (presetKey === 'sofa-table') parts.push(box(-W + 50, h * 0.25, -D + 50, W - 50, h * 0.25 + 20, D - 50, 'main'));
      if (presetKey === 'desk') parts.push(box(-W + 30, h * 0.35, -D + 30, -W + 30 + Math.min(420, w * 0.3), h - top, D - 30, 'main'));
      return parts;
    }
    case 'chair':
    case 'chair-livart-technic':
    case 'dining-chair': {
      const seatH = Math.min(460, h * 0.5);
      if (presetKey === 'chair' || presetKey === 'chair-livart-technic') {
        // 사무용 의자: 바퀴 받침 + 기둥 + 좌판 + 등받이
        return [
          cyl(0, 0, 0, 60, Math.min(w, d) * 0.9, 'metal'),
          cyl(0, 0, 60, seatH - 60, 60, 'metal'),
          box(-W + 40, seatH - 60, -D + 60, W - 40, seatH, D - 40, 'main'),
          box(-W + 60, seatH + 60, -D + 20, W - 60, h, -D + 80, 'main'),
          box(-30, seatH, -D + 20, 30, seatH + 60, -D + 60, 'metal'),
        ];
      }
      return [
        box(-W, seatH - 40, -D, W, seatH, D, 'main'),
        box(-W, seatH, -D, W, h, -D + 40, 'main'),
        ...legs(w, d, seatH - 40, 35, 10, 'dark'),
      ];
    }
    case 'tv':
    case 'tv-qnf95-75':
      return [box(-W, 0, -D, W, h, D - 3, 'dark'), box(-W + 15, 15, D - 4, W - 15, h - 15, D, 'screen')];
    case 'tv-stand':
    case 'drawer': {
      const legH = 80;
      const parts = [box(-W, legH, -D, W, h, D, 'main'), ...legs(w, d, legH, 40, 30, 'dark')];
      const rows = presetKey === 'drawer' ? 3 : 1;
      const cols = presetKey === 'drawer' ? 2 : 3;
      const fh = (h - legH - 30) / rows;
      const fw = (w - 30) / cols;
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x0 = -W + 15 + fw * c + 6;
          const y0 = legH + 15 + fh * r + 6;
          parts.push(box(x0, y0, D, x0 + fw - 12, y0 + fh - 12, D + 4, 'light'));
          parts.push(box(x0 + fw / 2 - 40, y0 + fh - 50, D + 4, x0 + fw / 2 + 40, y0 + fh - 38, D + 14, 'metal'));
        }
      return parts;
    }
    case 'bookshelf': {
      const t = 20;
      const parts = [
        box(-W, 0, -D, -W + t, h, D, 'main'),
        box(W - t, 0, -D, W, h, D, 'main'),
        box(-W, 0, -D, W, h, -D + 10, 'dark'), // 뒤판
      ];
      const shelves = Math.max(2, Math.round(h / 350));
      for (let i = 0; i <= shelves; i++) {
        const y = Math.min(h - t, (h / shelves) * i);
        parts.push(box(-W + t, y, -D + 10, W - t, y + t, D, 'main'));
      }
      return parts;
    }
    case 'wardrobe': {
      const doors = w > 900 ? 2 : 1;
      const parts = [box(-W, 0, -D, W, h, D - 15, 'main')];
      for (let i = 0; i < doors; i++) {
        const x0 = -W + (w / doors) * i + 4;
        const x1 = -W + (w / doors) * (i + 1) - 4;
        parts.push(box(x0, 60, D - 15, x1, h - 20, D, 'light'));
        const hx = i === 0 && doors === 2 ? x1 - 40 : x0 + 40;
        parts.push(box(hx - 8, h * 0.45, D, hx + 8, h * 0.6, D + 15, 'metal'));
      }
      return parts;
    }
    case 'fridge':
      return [
        box(-W, 0, -D, W, h, D - 20, 'white'),
        box(-W + 5, 20, D - 20, -4, h - 10, D, 'white'),
        box(4, 20, D - 20, W - 5, h - 10, D, 'white'),
        box(-40, h * 0.45, D, -25, h * 0.8, D + 30, 'metal'),
        box(25, h * 0.45, D, 40, h * 0.8, D + 30, 'metal'),
      ];
    case 'washer':
    case 'dryer': {
      const dia = Math.min(w, h) * 0.6;
      return [
        box(-W, 0, -D, W, h, D, 'white'),
        box(-W + 20, h - 140, D - 1, W - 20, h - 30, D + 2, 'screen'),
        cyl(0, D + 10, h * 0.42 - dia / 2 + 20, h * 0.42 + dia / 2 - 20, dia, 'metal'),
      ].map((p, i) => (i === 2 ? { ...p, sz: 20 } : p));
    }
    case 'robot-vacuum':
      return [box(-W, 0, -D, W, h, D, 'main'), cyl(0, D - Math.min(w, d) * 0.45, 0, 90, Math.min(w, d) * 0.8, 'dark')];
    default:
      return [box(-W, 0, -D, W, h, D, 'main')];
  }
}

/** 원기둥 부품은 로컬 회전 없이 세로(y축) 방향. 세탁기 문처럼 앞을 보는 원판은 renderer에서 sz<sx 로 판별해 눕힌다. */
export function isFrontDisc(p: FurniturePart): boolean {
  return p.shape === 'cyl' && p.sz < p.sx * 0.5;
}
