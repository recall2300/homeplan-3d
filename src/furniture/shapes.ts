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
  if (presetKey.startsWith('sofa-pave-cloud-')) {
    // 페이브 클라우드: 넓은 팔걸이 370 + 위 가죽 롤, 등받이 깊이 370, 좌석 430, 모듈 2(3인)·3(4인)
    const arm = Math.min(370, w * 0.18);
    const back = Math.min(370, d * 0.35);
    const seatTop = Math.min(430, h * 0.57);
    const n = w > 2500 ? 3 : 2;
    const inner = w - arm * 2;
    const parts: FurniturePart[] = [
      box(-W, 30, -D, -W + arm, h, D, 'main'),
      box(W - arm, 30, -D, W, h, D, 'main'),
      box(-W + arm, 30, -D, W - arm, h, -D + back - 60, 'main'),
      box(-W + arm, 30, -D + back - 60, W - arm, seatTop - 150, D, 'main'),
      ...legs(w, d, 30, 44, 68, 'dark', true),
    ];
    for (let i = 0; i < n; i++) {
      const x0 = -W + arm + (inner / n) * i + 4;
      const x1 = -W + arm + (inner / n) * (i + 1) - 4;
      parts.push(box(x0, seatTop - 150, -D + back, x1, seatTop, D - 12, 'light'));
      parts.push(box(x0, seatTop, -D + back - 130, x1, h - 80, -D + back + 10, 'light'));
    }
    return parts;
  }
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
    case 'sofa-jesto-4': {
      // 헤드쿠션 제외. 외형 치수는 제품 사양, 세부 비율은 사진 기준.
      const parts = [box(-W, 0.18*h, -D, W, 0.31*h, D, 'main')];
      for (const side of [-1, 1]) {
        const x = side * 0.203 * w;
        const arm = side * 0.454 * w;
        parts.push(
          box(x - 0.202*w, 0.31*h, -0.34*d, x + 0.202*w, 0.55*h, D, 'light'),
          box(x - 0.202*w, 0.31*h, -D, x + 0.202*w, h, -0.2*d, 'main'),
          box(arm - 0.046*w, 0.18*h, -D, arm + 0.046*w, 0.56*h, D, 'main'),
          box(arm - (0.061 + side*0.015)*w, 0.56*h, -0.4*d, arm + (0.061 - side*0.015)*w, 0.72*h, D, 'light'),
        );
      }
      for (const x of [-0.45*w, 0, 0.45*w]) {
        for (const z of [-0.38*d, 0.38*d]) parts.push(box(x-0.005*w, 0, z-0.015*d, x+0.005*w, 0.18*h, z+0.015*d, 'metal'));
      }
      return parts;
    }
    case 'sofa-kivik': {
      // 이케아 쉬비크 3인: 좌석 450·깊이 600, 상자형 팔걸이 240, 낮은 등판 + 등쿠션 2, 검은 발 20
      const foot = 20;
      const arm = Math.min(240, w * 0.11);
      const armTop = Math.min(640, h * 0.77);
      const seatTop = Math.min(450, h * 0.54);
      const backFrame = Math.min(150, d * 0.16);
      const cushFront = Math.min(350, d * 0.37);
      const inner = w - arm * 2;
      const parts: FurniturePart[] = [
        box(-W + arm, foot, -D, W - arm, seatTop - 160, D, 'main'),
        box(-W + arm, foot, -D, W - arm, armTop, -D + backFrame, 'main'),
        box(-W, foot, -D, -W + arm, armTop, D, 'main'),
        box(W - arm, foot, -D, W, armTop, D, 'main'),
        ...legs(w, d, foot, 60, 60, 'dark'),
      ];
      for (let i = 0; i < 2; i++) {
        const x0 = -W + arm + (inner / 2) * i + 4;
        const x1 = -W + arm + (inner / 2) * (i + 1) - 4;
        parts.push(box(x0, seatTop - 160, -D + backFrame, x1, seatTop, D - 4, 'light'));
        parts.push(box(x0, seatTop, -D + backFrame - 30, x1, h, -D + cushFront, 'light'));
      }
      return parts;
    }
    case 'table-stockholm': {
      // 이케아 스톡홀름 180×59: 타원 상판(basic 은 상자) + 다리 4 + 선반(높이 240)
      const topT = Math.min(30, h * 0.08);
      const shelfY = Math.min(240, h * 0.6);
      return [
        box(-W, h - topT, -D, W, h, D, 'main'),
        box(-W + 230, shelfY - 20, -D + 70, W - 230, shelfY - 6, D - 70, 'light'),
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => cyl(sx * (W - 230), sz * (D - 60), 0, h - topT, 40, 'main'))),
      ];
    }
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
        parts.push(box((x0 + x1) / 2 - 55, base + t + ch - ti / 2 - 70, D - 8, (x0 + x1) / 2 + 55, base + t + ch - ti / 2 - 38, D - 4, 'dark')); // 손잡이 홈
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
      parts.push(box(-W + 120, h - top - 150, -D + 35, W - 120, h - top - 95, -D + 150, 'dark')); // 케이블 트레이(그물망)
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
        box(-W + 45, h * 0.35, -D + tower - 4, W - 45, h * 0.8, -D + tower, 'screen'), // 물통 창
        cyl(0, D - robot / 2, 20, Math.min(120, h), robot, 'dark'), // 로봇 본체
        cyl(0, D - robot / 2 - robot * 0.22, Math.min(120, h), Math.min(150, h), 90, 'metal'), // 라이다
      ];
    }
    case 'bed-poem-king': {
      // 한샘 포엠 패널형: 침대 본체 폭 1650 + 옆 멀티 패널 약 326 (선반·콘센트·조명), 받침 높이 245, 헤드보드 912
      const headT = Math.min(60, d * 0.05);
      const base = Math.min(245, h * 0.3);
      const leg = 15;
      const top = 25;
      const z0 = -D + headT;
      const panelW = Math.max(0, w - 1650);
      const bedR = W - panelW; // 침대 본체 오른쪽 끝
      const parts: FurniturePart[] = [
        box(-W, 0, -D, bedR, h, z0, 'main'), // 헤드보드
        box(-W, base - top, z0, bedR, base, D, 'main'), // 상판(깔판)
        box(-W, leg, D - 25, bedR, base - top, D, 'main'), // 발쪽 판
        box(-W, leg, z0, -W + 25, base - top, D, 'main'), // 옆판
        box(-W + 25, leg, z0, bedR - 25, leg + 18, D - 25, 'dark'), // 바닥 받침
        box(-W + 60, h - 90, z0, bedR - 60, h - 78, z0 + 5, 'light'), // 헤드 조명 바
      ];
      // 하부 서랍 2개 (침대 본체 오른쪽 옆면, 앞판 높이 195)
      const len = (d - headT - 25 - 30) / 2;
      for (let i = 0; i < 2; i++) {
        const za = z0 + 10 + len * i + 5;
        parts.push(box(bedR - 25, leg + 15, za, bedR, leg + 15 + 195, za + len - 10, 'light'));
      }
      if (panelW > 40) {
        // 멀티 패널: 헤드보드와 같은 높이, 선반 2단 + 콘센트
        parts.push(box(bedR, 0, -D, W, h, z0, 'main'));
        parts.push(box(bedR + 25, h * 0.55, z0, W - 25, h * 0.55 + 22, z0 + 180, 'light')); // 선반
        parts.push(box(bedR + 25, h * 0.32, z0, W - 25, h * 0.32 + 22, z0 + 180, 'light'));
        parts.push(box(bedR + panelW / 2 - 55, base + 120, z0, bedR + panelW / 2 + 55, base + 190, z0 + 8, 'screen')); // 콘센트·USB
        parts.push(box(bedR + 30, h - 90, z0, W - 30, h - 78, z0 + 5, 'light')); // 패널 조명
      }
      return parts;
    }
    case 'mattress-king': {
      // 유로탑 매트리스: 본체 + 회색 띠 + 위 패드
      const top = Math.min(80, h * 0.3);
      const parts: FurniturePart[] = [
        box(-W, 0, -D, W, h - top - 20, D, 'fabric'),
        box(-W, h - top - 20, -D, W, h - top, D, 'dark'), // 회색 띠
        box(-W + 15, h - top, -D + 15, W - 15, h, D - 15, 'light'), // 유로탑 패드
        box(W - 260, h - top - 110, D, W - 190, h - top - 40, D + 4, 'dark'), // 브랜드 라벨
      ];
      for (let i = 1; i < 8; i++) {
        const x = -W + (w / 8) * i;
        parts.push(box(x - 3, 15, D, x + 3, h - top - 35, D + 3, 'light')); // 옆면 퀼팅선
      }
      return parts;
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
      if (presetKey === 'chair-livart-technic') {
        // 리바트 뉴 테크닉 싱글헤드형: 메쉬 등받이 + 헤드레스트 + 조절 팔걸이 + 5발 캐스터
        const parts: FurniturePart[] = [
          cyl(0, 0, 25, 70, Math.min(w, d) * 0.92, 'metal'),
          cyl(0, 0, 70, seatH - 70, 55, 'metal'),
          box(-W + 55, seatH - 70, -D + 70, W - 55, seatH, D - 30, 'main'), // 좌판
          box(-W + 85, seatH + 90, -D + 25, W - 85, h - 190, -D + 55, 'screen'), // 메쉬 등받이
          box(-W + 70, seatH + 70, -D + 15, -W + 95, h - 170, -D + 45, 'dark'), // 등받이 프레임
          box(W - 95, seatH + 70, -D + 15, W - 70, h - 170, -D + 45, 'dark'),
          box(-150, h - 170, -D + 20, 150, h, -D + 70, 'main'), // 헤드레스트
          box(-W + 80, seatH + 40, -D + 60, W - 80, seatH + 110, -D + 85, 'dark'), // 요추 지지대
        ];
        for (const sx of [-1, 1]) {
          const x0 = sx < 0 ? -W + 10 : W - 70;
          parts.push(box(x0, seatH, -D + 130, x0 + 60, seatH + 190, -D + 190, 'dark')); // 팔걸이 기둥
          parts.push(box(x0 - 5, seatH + 190, -D + 110, x0 + 65, seatH + 225, D - 90, 'main')); // 팔걸이 패드
        }
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          parts.push(cyl(Math.cos(a) * w * 0.42, Math.sin(a) * d * 0.42, 0, 45, 55, 'dark')); // 캐스터
        }
        return parts;
      }
      if (presetKey === 'chair') {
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
      return [box(-W, 0, -D, W, h, D - 3, 'dark'), box(-W + 15, 15, D - 4, W - 15, h - 15, D, 'screen')];
    case 'tv-qnf95-75': {
      // 삼성 QNF95 KQ75QNF95AFXKR 스탠드형: 패널 1670x957.4x27.7, 전체 높이 1017.2,
      // 스탠드 발 폭 416.9·깊이 301.2, 패널은 발 앞쪽에 서고 목이 뒤로 뻗음
      const panelT = 28;
      const footW = 417;
      const panelBottom = Math.max(0, h - 957);
      const pz = D - 85; // 패널 앞면 위치 (발 앞끝에서 85 안쪽)
      return [
        box(-footW / 2, 0, -D, footW / 2, 22, D, 'metal'), // 스탠드 발
        box(-85, 22, pz - panelT - 120, 85, panelBottom + 60, pz - panelT, 'dark'), // 목
        box(-W, panelBottom, pz - panelT, W, h, pz, 'dark'), // 패널
        box(-W + 10, panelBottom + 10, pz, W - 10, h - 10, pz + 3, 'screen'), // 화면
      ];
    }
    case 'tvstand-legato-candidate':
    case 'tvstand-superhome-candidate': {
      // 낮은 거실장: 다리 + 몸통 + 상판 + 도어 4짝 (레가토는 가운데 유리/그레이매트)
      const legH = 60;
      const parts: FurniturePart[] = [
        box(-W, legH, -D, W, h - 25, D, 'main'),
        box(-W, h - 25, -D, W, h, D + 5, 'dark'), // 상판
        ...legs(w, d, legH, 35, 50, 'dark'),
      ];
      const doors = 4;
      const dw = (w - 40) / doors;
      for (let i = 0; i < doors; i++) {
        const x0 = -W + 20 + dw * i + 5;
        const tone: PartTone = presetKey === 'tvstand-legato-candidate' && (i === 1 || i === 2) ? 'screen' : 'light';
        parts.push(box(x0, legH + 20, D, x0 + dw - 10, h - 45, D + 6, tone));
      }
      return parts;
    }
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
    case 'fridge-rm70f63r2w': {
      // 키친핏 4도어: 위 양문 + 아래 서랍문 2짝, 손잡이 홈(문 윗면) — 판매 사양 912×697×1853
      const lower = h * 0.38;
      return [
        box(-W + 4, 0, -D, W - 4, h - 5, D - 40, 'light'),
        box(-W + 2, 70, D - 40, -2, lower, D, 'white'),
        box(2, 70, D - 40, W - 2, lower, D, 'white'),
        box(-W + 2, lower + 12, D - 40, -2, h - 2, D, 'white'),
        box(2, lower + 12, D - 40, W - 2, h - 2, D, 'white'),
        box(-W + 30, lower + 2, D - 14, W - 30, lower + 10, D - 2, 'screen'),
        box(-W + 30, 0, D - 60, W - 30, 60, D - 30, 'dark'),
      ];
    }
    case 'washer-combo-wd90h25': {
      // 콤보: 아래 수납함 180 + 본체, 큰 원형 도어(크롬 테), 위 조작부 7인치 화면
      const base = 180;
      const dia = Math.min(w, h - base) * 0.78;
      const zc = base + (h - base) * 0.44;
      return [
        box(-W + 3, 0, -D, W - 3, base - 4, D - 10, 'main'),
        box(-W, base, -D, W, h, D, 'main'),
        box(-W + 40, h - 140, D - 1, W - 40, h - 40, D + 4, 'metal'),
        box(-W + 260, h - 130, D + 2, -W + 430, h - 50, D + 6, 'screen'),
        { ...cyl(0, D + 10, zc - dia / 2, zc + dia / 2, dia, 'metal'), sz: 20 },
        { ...cyl(0, D + 22, zc - dia * 0.42, zc + dia * 0.42, dia * 0.84, 'screen'), sz: 6 },
      ];
    }
    case 'airdresser-df90h24r5c': {
      // 키 큰 한 문짝 의류관리기: 본체 + 앞면 문(오른쪽 세로 손잡이 홈) + 위쪽 작은 표시창 — 크기는 같은 시리즈 DF90H24R4D 595×595×1960
      return [
        box(-W + 3, 0, -D, W - 3, h - 3, D - 30, 'light'),
        box(-W + 2, 20, D - 30, W - 2, h - 2, D, 'main'),
        box(W - 40, h * 0.35, D, W - 28, h * 0.7, D + 4, 'dark'),
        box(-60, h - 150, D, 60, h - 110, D + 3, 'screen'),
      ];
    }
    case 'purifier-rwp70f15':
      return [
        box(-W, 0, -D, W, h, D - 100, 'main'),
        box(-30, h - 140, D - 100, 30, h - 100, D - 10, 'main'),
        box(-60, 0, D - 110, 60, 14, D, 'metal'),
        box(-55, h - 80, D - 100, 55, h - 30, D - 96, 'light'),
      ];
    case 'induction-nz63db607':
      return [
        box(-W, 0, -D, W, h, D, 'white'),
        { ...cyl(-150, -80, h, h + 1, 230, 'metal') },
        { ...cyl(150, -80, h, h + 1, 180, 'metal') },
        { ...cyl(0, 120, h, h + 1, 200, 'metal') },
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
