/**
 * GLB 가구 모델 로더 (고화질 보기에서만, 필요할 때 지연 로딩).
 * - GLTFLoader + Meshopt 디코더(three 내장, 별도 wasm 파일 없음)를 동적 import → 기본 번들 크기 영향 없음
 * - 단위 변환(GlbSpec.unit) 후 원점을 바닥면 중심으로 정규화, rotateY 로 정면(+Z) 맞춤
 * - 등록 치수와 외곽을 비교(fitGlb): 오차가 허용치를 넘으면 비균등 스케일로 억지로 맞추지 않고 'mismatch' → 대체 모델 사용
 * - URL 당 한 번만 불러와 템플릿을 캐시하고, 가구마다 clone (지오메트리·재질 공유)
 */
import * as THREE from 'three';
import { type FitReport, type GlbSpec, type GlbState, type Size3, fitGlb } from '../furniture/models';

interface Entry {
  state: 'loading' | 'ready' | 'failed';
  /** 바닥 중심 원점·rotateY 적용, 단위는 모델 원래 단위 */
  template?: THREE.Group;
  /** 모델 원래 단위의 외곽 (rotateY 적용 후) */
  size?: Size3;
  loadMs?: number;
}

/**
 * 불러온 장면을 정규화: rotateY 적용 → 외곽 상자의 바닥 중심을 원점으로.
 * 반환 크기는 모델 원래 단위 (배율은 fitGlb 에서 균등 적용).
 */
export function normalizeGlbScene(scene: THREE.Object3D, rotateY: GlbSpec['rotateY'] = 0): { group: THREE.Group; size: Size3 } {
  const inner = new THREE.Group();
  inner.add(scene);
  inner.rotation.y = ((rotateY ?? 0) * Math.PI) / 180;
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner, true);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -box.min.y, -c.z);
  const group = new THREE.Group();
  group.add(inner);
  const s = box.getSize(new THREE.Vector3());
  return { group, size: { w: s.x, d: s.z, h: s.y } };
}

export class GlbCache {
  private entries = new Map<string, Entry>();
  private loader: Promise<{ parse: (buf: ArrayBuffer) => Promise<THREE.Object3D> }> | null = null;
  private disposed = false;

  /** 모델이 준비되면 호출 (장면 다시 구성) */
  constructor(private readonly onReady: () => void) {}

  /** 현재 상태. 처음 묻는 URL 이면 불러오기 시작 */
  state(spec: GlbSpec, target: Size3): GlbState {
    const e = this.entries.get(spec.url);
    if (!e) {
      this.load(spec);
      return 'loading';
    }
    if (e.state !== 'ready') return e.state;
    return this.report(spec, target)?.ok ? 'ready' : 'mismatch';
  }

  report(spec: GlbSpec, target: Size3): FitReport | null {
    const e = this.entries.get(spec.url);
    if (!e?.size) return null;
    return fitGlb(e.size, target, spec);
  }

  /** 준비된 모델의 가구용 복제본 (mm 단위, 바닥 중심 원점). 지오메트리·재질은 템플릿과 공유 */
  instance(spec: GlbSpec, target: Size3): THREE.Object3D | null {
    const e = this.entries.get(spec.url);
    const r = this.report(spec, target);
    if (!e?.template || !r?.ok) return null;
    const obj = e.template.clone(true);
    obj.scale.setScalar(r.scale);
    return obj;
  }

  private getLoader() {
    if (!this.loader) {
      this.loader = Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]).then(
        ([{ GLTFLoader }, { MeshoptDecoder }]) => {
          const l = new GLTFLoader();
          l.setMeshoptDecoder(MeshoptDecoder);
          return { parse: (buf: ArrayBuffer) => l.parseAsync(buf, '').then((g) => g.scene) };
        },
      );
    }
    return this.loader;
  }

  private load(spec: GlbSpec): void {
    const e: Entry = { state: 'loading' };
    this.entries.set(spec.url, e);
    const t0 = performance.now();
    const url = new URL(spec.url, document.baseURI).href; // 하위 경로(GitHub Pages) 기준
    Promise.all([this.getLoader(), fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))])
      .then(([l, buf]) => l.parse(buf))
      .then((scene) => {
        if (this.disposed) return disposeObject(scene);
        scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true;
            m.receiveShadow = true;
          }
        });
        const { group, size } = normalizeGlbScene(scene, spec.rotateY);
        e.template = group;
        e.size = size;
        e.state = 'ready';
        e.loadMs = Math.round(performance.now() - t0);
        this.onReady();
      })
      .catch((err) => {
        console.warn(`GLB 불러오기 실패 (${spec.url}) — 대체 모델 사용`, err);
        e.state = 'failed';
      });
  }

  stats(): { url: string; state: string; loadMs?: number; size?: Size3 }[] {
    return [...this.entries].map(([url, e]) => ({ url, state: e.state, loadMs: e.loadMs, size: e.size }));
  }

  dispose(): void {
    this.disposed = true;
    this.entries.forEach((e) => e.template && disposeObject(e.template));
    this.entries.clear();
  }
}

/** 지오메트리·재질·텍스처 정리 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      mat.dispose();
    }
  });
}
