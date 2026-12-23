import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODEL_SPECS, chooseModel, fitGlb, unitToMm } from '../src/furniture/models';
import { PRESETS } from '../src/furniture/presets';
import { GlbCache, normalizeGlbScene } from '../src/renderers/glb3d';

/** 최소 GLB (위치만 있는 상자): 모델 단위 좌표 범위 [min, max] */
function boxGlb(min: [number, number, number], max: [number, number, number]): ArrayBuffer {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const pos = new Float32Array([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength + 0);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const binPad = new Uint8Array(Math.ceil(bin.length / 4) * 4);
  binPad.set(bin);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: binPad.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
  };
  let js = new TextEncoder().encode(JSON.stringify(json));
  const jsPad = new Uint8Array(Math.ceil(js.length / 4) * 4).fill(0x20);
  jsPad.set(js);
  js = jsPad;
  const total = 12 + 8 + js.length + 8 + binPad.length;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, js.length).set(js);
  dv.setUint32(20 + js.length, binPad.length, true);
  dv.setUint32(24 + js.length, 0x004e4942, true);
  new Uint8Array(out, 28 + js.length, binPad.length).set(binPad);
  return out;
}

describe('가구 모델 방식 선택', () => {
  it('등록된 키는 모두 실제 프리셋', () => {
    const keys = new Set(PRESETS.map((p) => p.key));
    for (const k of Object.keys(MODEL_SPECS)) expect(keys.has(k), k).toBe(true);
  });

  it('저사양은 항상 basic, 기본은 procedural, 고화질은 GLB 준비됐을 때만 glb', () => {
    expect(chooseModel('sofa-landskrona', 'simple')).toBe('basic');
    expect(chooseModel('sofa-landskrona', 'realistic')).toBe('procedural');
    expect(chooseModel('sofa-landskrona', 'high')).toBe('procedural'); // GLB 미등록
    expect(chooseModel('sofa', 'high')).toBe('basic'); // 기존 프리셋은 그대로
    MODEL_SPECS['zz-test'] = { procedural: true, glb: { url: 'models/x.glb', unit: 'm' } };
    try {
      expect(chooseModel('zz-test', 'high', 'ready')).toBe('glb');
      expect(chooseModel('zz-test', 'high', 'loading')).toBe('procedural'); // 로딩 중 대체
      expect(chooseModel('zz-test', 'high', 'failed')).toBe('procedural');
      expect(chooseModel('zz-test', 'high', 'mismatch')).toBe('procedural');
      expect(chooseModel('zz-test', 'realistic', 'ready')).toBe('procedural'); // GLB 는 고화질에서만
    } finally {
      delete MODEL_SPECS['zz-test'];
    }
  });
});

describe('GLB 치수 맞춤 (균등 배율만)', () => {
  const target = { w: 2040, d: 890, h: 780 };
  it('단위 변환: m / cm / mm', () => {
    expect(unitToMm('m')).toBe(1000);
    expect(unitToMm('cm')).toBe(10);
    expect(unitToMm('mm')).toBe(1);
    const r = fitGlb({ w: 2.04, d: 0.89, h: 0.78 }, target, { unit: 'm' });
    expect(r.ok).toBe(true);
    expect(r.size.w).toBeCloseTo(2040);
    expect(r.maxError).toBeLessThan(1e-6);
  });

  it('등록 치수와 3% 넘게 다르면 ok=false (비균등으로 늘리지 않음)', () => {
    const r = fitGlb({ w: 2.2, d: 0.89, h: 0.78 }, target, { unit: 'm' });
    expect(r.ok).toBe(false);
    expect(r.ratio.w).toBeCloseTo(2200 / 2040);
    expect(r.ratio.d).toBeCloseTo(1); // 다른 축은 그대로
    expect(fitGlb({ w: 2.08, d: 0.89, h: 0.78 }, target, { unit: 'm', tolerance: 0.05 }).ok).toBe(true);
  });

  it('contain: 가장 빠듯한 축에 맞춰 균등 축소, 상자 밖으로 나가지 않음', () => {
    const r = fitGlb({ w: 4.08, d: 1.6, h: 1.5 }, target, { unit: 'm', fit: 'contain' });
    expect(r.scale).toBeCloseTo(500);
    expect(r.size.w).toBeCloseTo(2040);
    expect(r.size.d).toBeLessThanOrEqual(890);
    expect(r.size.h).toBeLessThanOrEqual(780);
    expect(r.size.d / r.size.w).toBeCloseTo(1.6 / 4.08); // 비율 유지
  });
});

describe('GLB 불러오기 → 정규화 (실제 GLTFLoader)', () => {
  const realDoc = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    vi.unstubAllGlobals();
    (globalThis as { document?: unknown }).document = realDoc;
  });

  it('원점이 어긋난 cm 단위 모델 → 바닥 중심 원점, mm 치수 일치', async () => {
    const glb = boxGlb([10, 5, -20], [110, 55, 180]); // 100 × 50 × 200 cm, 바닥이 y=5
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    const { group, size } = normalizeGlbScene(gltf.scene);
    expect(size).toEqual({ w: 100, d: 200, h: 50 });
    group.scale.setScalar(fitGlb(size, { w: 1000, d: 2000, h: 500 }, { unit: 'cm' }).scale);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group, true);
    expect(box.min.x).toBeCloseTo(-500);
    expect(box.max.x).toBeCloseTo(500);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.max.y).toBeCloseTo(500);
    expect(box.min.z).toBeCloseTo(-1000);
    expect(box.max.z).toBeCloseTo(1000);
  });

  it('rotateY 90: 가로·깊이가 바뀜', async () => {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(boxGlb([0, 0, 0], [2, 1, 0.5]), '');
    const { size } = normalizeGlbScene(gltf.scene, 90);
    expect(size.w).toBeCloseTo(0.5);
    expect(size.d).toBeCloseTo(2);
    expect(size.h).toBeCloseTo(1);
  });

  it('GlbCache: 불러오는 동안 loading → 준비되면 ready + 콜백, 치수 다르면 mismatch, 실패하면 failed', async () => {
    (globalThis as { document?: unknown }).document = { baseURI: 'https://example.test/homeplan-3d/' };
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(u);
      if (u.endsWith('missing.glb')) return new Response(null, { status: 404 });
      return new Response(boxGlb([-1.02, 0, -0.445], [1.02, 0.78, 0.445]));
    });
    let ready = 0;
    const cache = new GlbCache(() => ready++);
    const spec = { url: 'models/sofa.glb', unit: 'm' as const };
    const target = { w: 2040, d: 890, h: 780 };
    expect(cache.state(spec, target)).toBe('loading');
    await vi.waitFor(() => expect(ready).toBe(1));
    expect(urls[0]).toBe('https://example.test/homeplan-3d/models/sofa.glb'); // 하위 경로 기준
    expect(cache.state(spec, target)).toBe('ready');
    const obj = cache.instance(spec, target)!;
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj, true);
    expect(box.max.x - box.min.x).toBeCloseTo(2040, 0);
    expect(box.min.y).toBeCloseTo(0);
    expect(cache.state(spec, { w: 2400, d: 890, h: 780 })).toBe('mismatch');
    expect(cache.instance(spec, { w: 2400, d: 890, h: 780 })).toBeNull();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = { url: 'models/missing.glb', unit: 'm' as const };
    cache.state(bad, target);
    await vi.waitFor(() => expect(cache.state(bad, target)).toBe('failed'));
    warn.mockRestore();
    cache.dispose();
  });
});

describe('블렌더 GLB 모델 파일', () => {
  it('MODEL_SPECS에 등록한 GLB 파일이 public/models에 모두 있다', () => {
    const files = Object.keys(import.meta.glob('../public/models/*.glb')).map((f) => f.replace('../public/', ''));
    const missing = Object.entries(MODEL_SPECS)
      .filter(([k, s]) => s.glb && !k.startsWith('zz-'))
      .map(([, s]) => s.glb!.url)
      .filter((u) => !files.includes(u));
    expect(missing).toEqual([]);
  });
});
