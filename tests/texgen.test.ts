import { describe, expect, it } from 'vitest';
import { contactShadowMask, grayFromHeight, heightField, normalFromHeight } from '../src/renderers/texgen';

const kinds = ['leather', 'leatherFaux', 'fabric', 'wood', 'walnut', 'brushed', 'orangePeel'] as const;

describe('재질 질감 생성', () => {
  for (const k of kinds) {
    it(`${k}: 0..1 범위, 결정적, 이음매 없이 반복`, () => {
      const n = 64;
      const a = heightField(k, n);
      const b = heightField(k, n);
      expect(a).toEqual(b);
      let lo = 1;
      let hi = 0;
      for (const v of a) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(1);
      expect(hi - lo).toBeGreaterThan(0.1); // 무늬가 있음
      // 반대쪽 가장자리끼리 차이가 내부 이웃 차이와 비슷 (타일 경계에 선이 생기지 않음)
      let edge = 0;
      let inner = 0;
      for (let y = 0; y < n; y++) {
        edge += Math.abs(a[y * n + n - 1] - a[y * n]);
        inner += Math.abs(a[y * n + n / 2] - a[y * n + n / 2 - 1]);
      }
      expect(edge).toBeLessThan(inner * 3 + 1);
    });
  }

  it('노멀 맵: 단위 벡터, z 양수', () => {
    const n = 32;
    const nm = normalFromHeight(heightField('leather', n), n, 6);
    for (let i = 0; i < n * n; i++) {
      const x = nm[i * 4] / 127.5 - 1;
      const y = nm[i * 4 + 1] / 127.5 - 1;
      const z = nm[i * 4 + 2] / 127.5 - 1;
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 1);
      expect(z).toBeGreaterThan(0);
    }
  });

  it('회색 지도 범위, 접촉 그림자는 가운데가 진하고 가장자리 0', () => {
    const g = grayFromHeight(new Float32Array([0, 1]), 0.5, 1);
    expect(g[0]).toBe(128);
    expect(g[4]).toBe(255);
    const n = 32;
    const m = contactShadowMask(n);
    expect(m[(16 * n + 16) * 4]).toBeGreaterThan(180);
    expect(m[0]).toBeLessThan(5);
  });
});
