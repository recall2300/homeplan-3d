/**
 * 가구 3D 모델 방식 선택 (DOM/Three 비의존 순수 로직).
 *
 * - basic:      shapes.ts 의 상자/원기둥 부품 (저사양 보기, 로딩 중·실패 시 대체)
 * - procedural: renderers/procedural3d.ts 의 파라메트릭 모델 (둥근 모서리·곡면·부품 구조, PBR 재질)
 * - glb:        public/models/*.glb (Blender 등으로 만든 실제 제품 모델, 고화질 보기에서만 지연 로딩)
 *
 * 가구 데이터(Furniture)는 바뀌지 않는다: 같은 w/d/h/회전/위치를 세 방식이 똑같이 사용한다.
 */

/** 3D 품질: simple = 저사양, realistic = 기본, high = 고화질 (localStorage 값과 호환) */
export type Quality3D = 'simple' | 'realistic' | 'high';
export type ModelKind = 'basic' | 'procedural' | 'glb';

export interface GlbSpec {
  /** index.html 기준 상대 경로 (예: 'models/sofa-landskrona.glb') — GitHub Pages 하위 경로 호환 */
  url: string;
  /** GLB 파일의 길이 단위 (glTF 표준은 m) */
  unit: 'm' | 'cm' | 'mm';
  /** 모델 정면이 +Z(glTF 기본)가 아니면 Y축 회전(도, 위에서 볼 때 반시계)으로 맞춤 */
  rotateY?: 0 | 90 | 180 | 270;
  /**
   * unit: 단위 변환만 (정확한 실측 모델, 기본값)
   * contain: 등록 치수 상자에 들어가도록 **균등** 축소/확대 (비균등 스케일은 하지 않음)
   */
  fit?: 'unit' | 'contain';
  /** 등록 치수와 모델 외곽의 허용 오차 비율 (기본 0.03 = 3%). 넘으면 GLB 대신 다른 방식으로 표시 */
  tolerance?: number;
}

export interface ModelSpec {
  procedural?: boolean;
  glb?: GlbSpec;
  /** 바닥 접촉 그림자 진하기 (0~1). 다리가 있어 바닥이 보이는 가구는 낮게 */
  contact?: number;
}

/**
 * 가구별 모델 등록. 여기에 없는 프리셋은 기존 basic 모델만 사용한다 (기존 가구 일괄 변경 금지).
 * GLB 추가: public/models/<key>.glb 를 넣고 glb: { url: 'models/<key>.glb', unit: 'm' } 를 등록.
 */
/**
 * blender/scripts/export_glb.py 로 내보낸 모델 (public/models/<key>.glb, m 단위, 정면 +Z, 바닥 가운데 원점).
 * 손잡이·문·물받이처럼 앞으로 나온 부분, 칼락스 위 수납함처럼 치수 상자를 넘는 부분이 있는 모델은 허용 오차를 넓힘.
 */
function blenderGlb(key: string, tolerance?: number): GlbSpec {
  return tolerance ? { url: `models/${key}.glb`, unit: 'm', tolerance } : { url: `models/${key}.glb`, unit: 'm' };
}

export const MODEL_SPECS: Record<string, ModelSpec> = {
  'mattress-king': { procedural: true, glb: blenderGlb('mattress-king'), contact: 0.5 },
  'bed-poem-king': { procedural: true, glb: blenderGlb('bed-poem-king'), contact: 0.55 },
  'sofa-landskrona': { procedural: true, contact: 0.3 },
  'tv-qnf95-75': { procedural: true, glb: blenderGlb('tv-qnf95-75'), contact: 0 },
  'kallax-4x3': { procedural: true, glb: blenderGlb('kallax-4x3', 0.3), contact: 0.4 },
  'desk-utespelare': { procedural: true, glb: blenderGlb('desk-utespelare'), contact: 0.18 },
  'chair-livart-technic': { procedural: true, glb: blenderGlb('chair-livart-technic', 0.06), contact: 0.22 },
  'robot-steam-ultra': { procedural: true, glb: blenderGlb('robot-steam-ultra', 0.3), contact: 0.45 },
  'tvstand-legato-candidate': { procedural: true, contact: 0.3 },
  'tvstand-superhome-candidate': { procedural: true, contact: 0.3 },
  'sofa-jesto-4': { procedural: true, contact: 0.35 },
  'sofa-kivik': { procedural: true, glb: blenderGlb('sofa-kivik'), contact: 0.55 },
  'table-stockholm': { procedural: true, glb: blenderGlb('table-stockholm'), contact: 0.12 },
  ...Object.fromEntries(['3', '4'].flatMap((n) => ['white', 'black', 'tan'].map((c) => [`sofa-pave-cloud-${n}-${c}`, { procedural: true, contact: 0.5 }]))),
  // 블렌더 모델만 있는 가구·가전 (기본 보기는 basic, 고화질에서 GLB)
  'tv-stand': { glb: blenderGlb('tv-stand'), contact: 0.3 },
  'fridge-rm70f63r2w': { glb: blenderGlb('fridge-rm70f63r2w'), contact: 0.5 },
  'washer-combo-wd90h25': { glb: blenderGlb('washer-combo-wd90h25', 0.06), contact: 0.5 },
  'purifier-rwp70f15': { glb: blenderGlb('purifier-rwp70f15', 0.2), contact: 0.4 },
  'induction-nz63db607': { glb: blenderGlb('induction-nz63db607', 0.15), contact: 0 },
};

export type GlbState = 'ready' | 'loading' | 'failed' | 'mismatch' | undefined;

/** 품질·로딩 상태에 따라 실제로 그릴 모델 방식 */
export function chooseModel(presetKey: string, quality: Quality3D, glbState?: GlbState): ModelKind {
  if (quality === 'simple') return 'basic';
  const spec = MODEL_SPECS[presetKey];
  if (!spec) return 'basic';
  if (quality === 'high' && spec.glb && glbState === 'ready') return 'glb';
  return spec.procedural ? 'procedural' : 'basic';
}

/** GLB 단위 → mm 배율 */
export function unitToMm(unit: GlbSpec['unit']): number {
  return unit === 'm' ? 1000 : unit === 'cm' ? 10 : 1;
}

export interface Size3 {
  /** 가로 (로컬 x) */
  w: number;
  /** 깊이 (로컬 z) */
  d: number;
  /** 높이 (로컬 y) */
  h: number;
}

export interface FitReport {
  /** 모델 단위 → mm 균등 배율 */
  scale: number;
  /** 배율 적용 후 모델 외곽 (mm) */
  size: Size3;
  /** 축별 (모델 외곽 / 등록 치수) */
  ratio: Size3;
  /** 가장 큰 축별 오차 비율 */
  maxError: number;
  ok: boolean;
}

/**
 * GLB 외곽(모델 단위, rotateY 적용 후의 가로·깊이·높이)을 등록 치수와 비교해 균등 배율을 정한다.
 * 비균등 스케일은 하지 않는다 → 치수가 다르면 ok=false 로 보고만 한다.
 */
export function fitGlb(model: Size3, target: Size3, spec: Pick<GlbSpec, 'unit' | 'fit' | 'tolerance'>): FitReport {
  const unit = unitToMm(spec.unit);
  let scale = unit;
  if (spec.fit === 'contain') {
    const s = Math.min(target.w / (model.w * unit), target.d / (model.d * unit), target.h / (model.h * unit));
    if (Number.isFinite(s) && s > 0) scale = unit * s;
  }
  const size = { w: model.w * scale, d: model.d * scale, h: model.h * scale };
  const ratio = { w: size.w / target.w, d: size.d / target.d, h: size.h / target.h };
  const maxError = Math.max(Math.abs(ratio.w - 1), Math.abs(ratio.d - 1), Math.abs(ratio.h - 1));
  const tol = spec.tolerance ?? 0.03;
  // contain 은 한 축 이상이 정확히 맞고 나머지는 작아질 수 있음 → 들어가기만 하면 됨(형태 보존 우선)
  const ok = spec.fit === 'contain' ? Math.max(ratio.w, ratio.d, ratio.h) <= 1 + 1e-6 && maxError <= Math.max(tol, 0.25) : maxError <= tol;
  return { scale, size, ratio, maxError, ok };
}
