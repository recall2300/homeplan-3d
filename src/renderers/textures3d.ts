/**
 * 사실적 보기용 질감 (외부 이미지 없음: 캔버스로 한 번만 그려 재사용).
 * 텍스처 1장이 덮는 실제 크기(m)를 함께 반환 → UV(미터 단위)에 repeat 로 맞춘다.
 */
import * as THREE from 'three';

export interface TiledTexture {
  texture: THREE.Texture;
  /** 텍스처 1장이 덮는 길이 (m) */
  size: number;
}

/** 결정적 난수 (매번 같은 무늬) */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    s ^= s >>> 12;
    return (s >>> 0) / 4294967296;
  };
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function finish(c: HTMLCanvasElement, maxAniso: number): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, maxAniso);
  t.generateMipmaps = true;
  return t;
}

/** 원목 마루: 폭 약 150mm 판재, 이음매가 엇갈림. 밝기 변화만 (색은 재질 color로 곱함) */
export function woodTexture(maxAniso: number, px = 512): TiledTexture {
  const [c, g] = canvas(px);
  const r = rng(7);
  const planks = 8; // 1.2m / 8 = 150mm
  const ph = px / planks;
  for (let i = 0; i < planks; i++) {
    const y = i * ph;
    let x = -r() * px;
    while (x < px) {
      const len = px * (0.45 + r() * 0.5);
      const base = 215 + Math.floor(r() * 35);
      g.fillStyle = `rgb(${base},${base - 6},${base - 14})`;
      g.fillRect(x, y, len, ph);
      // 나뭇결
      g.globalAlpha = 0.18;
      for (let k = 0; k < 7; k++) {
        const gy = y + r() * ph;
        g.strokeStyle = r() > 0.5 ? '#6b4a2a' : '#fff4e0';
        g.lineWidth = 0.6 + r() * 1.2;
        g.beginPath();
        g.moveTo(x, gy);
        for (let sx = 0; sx <= len; sx += 24) g.lineTo(x + sx, gy + Math.sin((sx + k * 40) / 60) * 1.5 + (r() - 0.5));
        g.stroke();
      }
      g.globalAlpha = 1;
      // 이음매
      g.fillStyle = 'rgba(60,40,20,0.35)';
      g.fillRect(x, y, 1.5, ph);
      // 가장자리 반복을 위해 오른쪽 끝을 넘으면 왼쪽에도 그림
      if (x + len > px) {
        g.fillStyle = `rgb(${base},${base - 6},${base - 14})`;
        g.fillRect(x - px, y, len, ph);
      }
      x += len;
    }
    g.fillStyle = 'rgba(60,40,20,0.4)';
    g.fillRect(0, y, px, 1.5);
  }
  return { texture: finish(c, maxAniso), size: 1.2 };
}

/** 타일: 300mm 정사각, 줄눈 */
export function tileTexture(maxAniso: number, px = 256): TiledTexture {
  const [c, g] = canvas(px);
  const r = rng(11);
  const n = 2; // 0.6m / 2 = 300mm
  const s = px / n;
  g.fillStyle = '#b9b9b6';
  g.fillRect(0, 0, px, px);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const b = 236 + Math.floor(r() * 12);
      g.fillStyle = `rgb(${b},${b},${b - 2})`;
      g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
      g.globalAlpha = 0.05;
      for (let k = 0; k < 60; k++) {
        g.fillStyle = r() > 0.5 ? '#000' : '#fff';
        g.fillRect(i * s + r() * s, j * s + r() * s, 2 + r() * 6, 2 + r() * 6);
      }
      g.globalAlpha = 1;
    }
  return { texture: finish(c, maxAniso), size: 0.6 };
}
