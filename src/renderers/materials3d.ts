/**
 * 가구용 PBR 재질 라이브러리.
 * - 기본(realistic): MeshStandardMaterial + 노멀/거칠기/결 지도
 * - 고화질(high): MeshPhysicalMaterial (클리어코트·시언·이방성 금속 결 추가)
 * - 질감은 texgen.ts 로 코드에서 생성한 DataTexture (외부 이미지 없음), 종류별 1장만 만들어 공유
 * - 텍스처 배율은 실제 크기 기준: 모델 UV 단위가 m 이고, 텍스처 1장이 덮는 크기(sizeM)로 repeat 설정
 * - 재질은 (종류, 색, 투명도, 품질) 단위로 캐시, dispose() 로 정리
 */
import * as THREE from 'three';
import { type HeightKind, grayFromHeight, heightField, normalFromHeight } from './texgen';

export type MatKind =
  | 'leather' // 천연가죽
  | 'leatherFaux' // 인조가죽
  | 'fabric' // 패브릭
  | 'oak' // 오크
  | 'walnut' // 월넛
  | 'paintMatte' // 무광 도장
  | 'paintGloss' // 유광 도장
  | 'aluminium' // 브러시드 알루미늄
  | 'chrome' // 크롬
  | 'powderMetal' // 분체도장 금속
  | 'glass' // 강화유리
  | 'plastic' // 플라스틱
  | 'screen'; // TV 디스플레이 (꺼진 화면, 반사 유리)

interface TexRef {
  kind: HeightKind;
  /** 텍스처 1장이 덮는 실제 크기 (m) */
  sizeM: number;
}

export interface MatDef {
  label: string;
  roughness: number;
  metalness: number;
  normal?: TexRef & { scale: number };
  /** 결 색 변화 (회색을 color 에 곱함) */
  albedo?: TexRef & { lo: number; hi: number };
  /** 거칠기 변화 (roughness 에 곱함) */
  rough?: TexRef & { lo: number; hi: number };
  physical?: {
    clearcoat?: number;
    clearcoatRoughness?: number;
    sheen?: number;
    sheenRoughness?: number;
    anisotropy?: number;
    ior?: number;
    specularIntensity?: number;
  };
  /** 투명 재질 (유리) 기본 불투명도 */
  opacity?: number;
}

export const MATERIAL_DEFS: Record<MatKind, MatDef> = {
  leather: {
    label: '천연가죽',
    roughness: 0.5,
    metalness: 0,
    normal: { kind: 'leather', sizeM: 0.12, scale: 0.55 },
    rough: { kind: 'leather', sizeM: 0.12, lo: 0.85, hi: 1.15 },
    physical: { clearcoat: 0.15, clearcoatRoughness: 0.55, sheen: 0.2, sheenRoughness: 0.6 },
  },
  leatherFaux: {
    label: '인조가죽',
    roughness: 0.38,
    metalness: 0,
    normal: { kind: 'leatherFaux', sizeM: 0.06, scale: 0.35 },
    physical: { clearcoat: 0.35, clearcoatRoughness: 0.35 },
  },
  fabric: {
    label: '패브릭',
    roughness: 0.95,
    metalness: 0,
    normal: { kind: 'fabric', sizeM: 0.04, scale: 0.7 },
    physical: { sheen: 0.25, sheenRoughness: 0.8 },
  },
  oak: {
    label: '오크',
    roughness: 0.55,
    metalness: 0,
    albedo: { kind: 'wood', sizeM: 0.6, lo: 0.84, hi: 1.0 },
    normal: { kind: 'wood', sizeM: 0.6, scale: 0.05 },
    rough: { kind: 'wood', sizeM: 0.6, lo: 0.9, hi: 1.1 },
    physical: { clearcoat: 0.12, clearcoatRoughness: 0.6 },
  },
  walnut: {
    label: '월넛',
    roughness: 0.5,
    metalness: 0,
    albedo: { kind: 'walnut', sizeM: 0.5, lo: 0.7, hi: 1.0 },
    normal: { kind: 'walnut', sizeM: 0.5, scale: 0.07 },
    rough: { kind: 'walnut', sizeM: 0.5, lo: 0.9, hi: 1.1 },
    physical: { clearcoat: 0.2, clearcoatRoughness: 0.5 },
  },
  paintMatte: { label: '무광 도장', roughness: 0.62, metalness: 0 },
  paintGloss: { label: '유광 도장', roughness: 0.22, metalness: 0, physical: { clearcoat: 1, clearcoatRoughness: 0.08 } },
  aluminium: {
    label: '브러시드 알루미늄',
    roughness: 0.32,
    metalness: 1,
    normal: { kind: 'brushed', sizeM: 0.2, scale: 0.25 },
    physical: { anisotropy: 0.7 },
  },
  chrome: { label: '크롬', roughness: 0.07, metalness: 1 },
  powderMetal: {
    label: '분체도장 금속',
    roughness: 0.55,
    metalness: 0.35,
    normal: { kind: 'orangePeel', sizeM: 0.08, scale: 0.12 },
  },
  glass: { label: '강화유리', roughness: 0.03, metalness: 0, opacity: 0.22, physical: { ior: 1.52, specularIntensity: 1 } },
  plastic: { label: '플라스틱', roughness: 0.45, metalness: 0 },
  screen: { label: 'TV 디스플레이', roughness: 0.06, metalness: 0, physical: { clearcoat: 1, clearcoatRoughness: 0.03 } },
};

const TEX_PX = 256;

export class MaterialLibrary {
  private mats = new Map<string, THREE.Material>();
  private texs = new Map<string, THREE.DataTexture>();

  constructor(private readonly maxAniso: number) {}

  /** 재질 (color: '#rrggbb', opacity < 1 이면 흐리게) */
  get(kind: MatKind, color: string, opacity: number, high: boolean): THREE.Material {
    const key = `${kind}:${color}:${opacity}:${high ? 'h' : 'r'}`;
    let m = this.mats.get(key);
    if (m) return m;
    const def = MATERIAL_DEFS[kind];
    const params: THREE.MeshPhysicalMaterialParameters = {
      color: new THREE.Color(color),
      roughness: def.roughness,
      metalness: def.metalness,
    };
    if (def.albedo) params.map = this.tex(def.albedo, 'albedo', def.albedo.lo, def.albedo.hi);
    if (def.normal) {
      params.normalMap = this.tex(def.normal, 'normal');
      params.normalScale = new THREE.Vector2(def.normal.scale, def.normal.scale);
    }
    if (def.rough) params.roughnessMap = this.tex(def.rough, 'rough', def.rough.lo * def.roughness, Math.min(1, def.rough.hi * def.roughness));
    if (def.rough) params.roughness = 1; // roughnessMap 값이 곧 거칠기
    if (high && def.physical) {
      const ph = def.physical;
      const pm = new THREE.MeshPhysicalMaterial({ ...params, ...ph });
      if (ph.sheen) pm.sheenColor = new THREE.Color(color); // 실 색 그대로의 은은한 광택 (흰빛으로 들뜨지 않게)
      m = pm;
    } else {
      m = new THREE.MeshStandardMaterial(params);
    }
    const op = Math.min(opacity, def.opacity ?? 1);
    if (op < 1) {
      m.transparent = true;
      m.opacity = op;
      m.depthWrite = false;
    }
    this.mats.set(key, m);
    return m;
  }

  private tex(ref: TexRef, use: 'albedo' | 'normal' | 'rough', lo = 0, hi = 1): THREE.DataTexture {
    const key = `${ref.kind}:${ref.sizeM}:${use}:${lo.toFixed(3)}:${hi.toFixed(3)}`;
    let t = this.texs.get(key);
    if (t) return t;
    const h = heightField(ref.kind, TEX_PX);
    const data = use === 'normal' ? normalFromHeight(h, TEX_PX, ref.kind === 'fabric' ? 4 : ref.kind.startsWith('leather') ? 6 : 10) : grayFromHeight(h, lo, hi);
    t = new THREE.DataTexture(data, TEX_PX, TEX_PX, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / ref.sizeM, 1 / ref.sizeM);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, this.maxAniso);
    t.colorSpace = use === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    this.texs.set(key, t);
    return t;
  }

  /** 품질 전환 시: 재질만 정리 (질감은 재사용) */
  clearMaterials(): void {
    this.mats.forEach((m) => m.dispose());
    this.mats.clear();
  }

  dispose(): void {
    this.clearMaterials();
    this.texs.forEach((t) => t.dispose());
    this.texs.clear();
  }

  get counts(): { materials: number; textures: number } {
    return { materials: this.mats.size, textures: this.texs.size };
  }
}
