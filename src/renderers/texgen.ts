/**
 * 재질 질감 생성 (DOM/Three 비의존 순수 함수 — 외부 이미지 없이 코드로 만든다).
 * 모든 결과는 이음매 없이 반복(타일)되도록 주기 경계를 감싼다.
 * 출력: n×n RGBA Uint8Array (DataTexture 로 바로 사용)
 */

export type HeightKind = 'leather' | 'leatherFaux' | 'fabric' | 'wood' | 'walnut' | 'brushed' | 'orangePeel';

/** 결정적 난수 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    s ^= s >>> 12;
    return (s >>> 0) / 4294967296;
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** 주기 px×py 격자의 값 노이즈 (타일 가능), 결과 n×n, 0..1 */
function valueNoise(n: number, px: number, py: number, seed: number): Float32Array {
  const r = rng(seed);
  const grid = new Float32Array(px * py).map(() => r());
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const fy = (y / n) * py;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * px;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const g = (i: number, j: number) => grid[wrap(j, py) * px + wrap(i, px)];
      const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * tx;
      const b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * tx;
      out[y * n + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** 여러 옥타브 합 (주기는 정수 배로 늘려 타일 유지) */
function fbm(n: number, px: number, py: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1;
  let sum = 0;
  for (let o = 0; o < octaves; o++) {
    const v = valueNoise(n, px << o, py << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += v[i] * amp;
    sum += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

/** 셀 노이즈 (F2 - F1: 가죽 주름 경계가 높고 셀 안쪽이 낮음), 타일 가능 */
function cells(n: number, g: number, seed: number): Float32Array {
  const r = rng(seed);
  const pts = Array.from({ length: g * g }, () => [r(), r()]);
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * g;
      const fy = (y / n) * g;
      const cx = Math.floor(fx);
      const cy = Math.floor(fy);
      let f1 = 9;
      let f2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const p = pts[wrap(cy + j, g) * g + wrap(cx + i, g)];
          const dx = cx + i + p[0] - fx;
          const dy = cy + j + p[1] - fy;
          const dd = Math.sqrt(dx * dx + dy * dy);
          if (dd < f1) {
            f2 = f1;
            f1 = dd;
          } else if (dd < f2) f2 = dd;
        }
      out[y * n + x] = Math.min(1, (f2 - f1) * 1.6);
    }
  }
  return out;
}

/** 재질별 높이 지도 (0..1) */
export function heightField(kind: HeightKind, n: number): Float32Array {
  const out = new Float32Array(n * n);
  switch (kind) {
    case 'leather':
    case 'leatherFaux': {
      // 천연가죽: 크고 불규칙한 주름 + 잔주름 / 인조가죽: 작고 고른 엠보
      const big = cells(n, kind === 'leather' ? 18 : 30, kind === 'leather' ? 11 : 12);
      const fine = fbm(n, 24, 24, 2, 13);
      for (let i = 0; i < out.length; i++) out[i] = kind === 'leather' ? big[i] * 0.8 + fine[i] * 0.2 : big[i] * 0.9 + fine[i] * 0.1;
      return out;
    }
    case 'fabric': {
      // 평직: 날실/씨실이 번갈아 위로 (실 굵기 n/32), 약간의 실 굵기 불균일
      const t = n / 32;
      const irr = fbm(n, 8, 8, 2, 21);
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const cx = Math.floor(x / t);
          const cy = Math.floor(y / t);
          const u = (x % t) / t;
          const v = (y % t) / t;
          const warp = (cx + cy) % 2 === 0;
          const prof = warp ? Math.sin(Math.PI * u) * (0.6 + 0.4 * Math.sin(Math.PI * v)) : Math.sin(Math.PI * v) * (0.6 + 0.4 * Math.sin(Math.PI * u));
          out[y * n + x] = prof * 0.85 + irr[y * n + x] * 0.15;
        }
      return out;
    }
    case 'wood':
    case 'walnut': {
      // 결이 x(u) 방향으로 곧게 흐름: 촘촘한 나이테 선(정수 주기) + 아주 완만한 흔들림 + 가는 물관(섬유) 줄
      const k = kind === 'wood' ? 36 : 26;
      const warp = fbm(n, 1, 3, 2, kind === 'wood' ? 31 : 37);
      const fiber = fbm(n, 2, 128, 2, 41);
      const tone = fbm(n, 1, 8, 2, 43); // 판재마다 약간 다른 색
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const i = y * n + x;
          const ring = (y / n) * k + warp[i] * 1.6;
          const f = ring - Math.floor(ring);
          const line = Math.pow(1 - Math.abs(f * 2 - 1), 3);
          out[i] = line * 0.45 + fiber[i] * 0.4 + tone[i] * 0.15;
        }
      return out;
    }
    case 'brushed': {
      // 헤어라인: x 방향으로 긴 가는 줄
      const a = fbm(n, 2, 128, 2, 51);
      const b = fbm(n, 1, 32, 1, 53);
      for (let i = 0; i < out.length; i++) out[i] = a[i] * 0.75 + b[i] * 0.25;
      return out;
    }
    case 'orangePeel':
      return fbm(n, 32, 32, 2, 61);
  }
}

/** 높이 지도 → 접선 공간 노멀 맵 (OpenGL 규약, 주기 경계) */
export function normalFromHeight(h: Float32Array, n: number, strength: number): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const at = (i: number, j: number) => h[wrap(j, n) * n + wrap(i, n)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * n + x) * 4;
      out[o] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  return out;
}

/** 높이 지도 → 회색 지도 (lo..hi 범위): 결 색 변화(알베도) 또는 거칠기 변화 */
export function grayFromHeight(h: Float32Array, lo: number, hi: number): Uint8Array {
  const out = new Uint8Array(h.length * 4);
  for (let i = 0; i < h.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round((lo + (hi - lo) * h[i]) * 255)));
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** 바닥 접촉 그림자: 가운데가 진하고 가장자리로 부드럽게 사라지는 둥근 사각형 (알파 = R 채널) */
export function contactShadowMask(n: number, margin = 0.18): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // 중심 0, 가장자리 1 (각 축)
      const u = Math.abs((x + 0.5) / n - 0.5) * 2;
      const v = Math.abs((y + 0.5) / n - 0.5) * 2;
      const inner = 1 - margin * 2;
      const du = Math.max(0, (u - inner) / (1 - inner));
      const dv = Math.max(0, (v - inner) / (1 - inner));
      const d = Math.min(1, Math.hypot(du, dv));
      const a = Math.pow(1 - d, 2.2) * (0.8 + 0.2 * (1 - Math.max(u, v)));
      const o = (y * n + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = Math.round(Math.max(0, Math.min(1, a)) * 255);
      out[o + 3] = 255;
    }
  return out;
}
