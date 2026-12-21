/**
 * Three.js 3D 구조도 렌더러 (지연 로딩 대상).
 * - 원본 데이터(mm)를 미터 단위 장면으로 변환: 평면 (x, y) → 3D (x, z), 높이 → y
 * - 연속 렌더링 없음: 데이터/카메라 변경 시에만 1프레임 렌더 (걷기 이동 중에만 짧게 애니메이션)
 * - Geometry/Material/Texture 재사용, dispose 로 정리
 * - 품질: 'high'(고화질: GLB·Physical 재질·부드러운 그림자·GTAO[데스크톱]) / 'realistic'(기본: 파라메트릭 가구·PBR·그림자[데스크톱])
 *         / 'simple'(저사양: 기본 상자 가구·단색 Lambert)
 * - 가구 모델: furniture/models.ts 가 품질별로 basic / procedural / glb 선택. 선택(클릭)은 보이는 메시가 아니라
 *   기본 부품 상자를 합친 보이지 않는 대리 메시(pickRoot, 렌더링 안 함)로 → 복잡한 모델도 선택 비용·정확도 일정
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Vec2, bbox, pointInPolygon, snapTo } from '../core/geometry';
import { activeFurniture, type Fixture, type RoomType } from '../core/project';
import type { Store } from '../core/store';
import { furnitureParts, isFrontDisc, type PartTone } from '../furniture/shapes';
import { MODEL_SPECS, type Quality3D, chooseModel } from '../furniture/models';
import { MaterialLibrary } from './materials3d';
import { type ProceduralModel, type Slot, buildProcedural } from './procedural3d';
import { GlbCache } from './glb3d';
import { contactShadowMask } from './texgen';
import type { Furniture } from '../core/project';
import { doorSwing, openingGeom } from '../models/opening';
import { roomCentroid, roomPolygon, roomWallIds } from '../models/room';
import { BODY_RADIUS, EYE_HEIGHT, type WalkWorld, buildWalkWorld, canStand, standPointInRoom, walkStep } from '../models/walk';
import { wallGeom, wallPieces3D } from '../models/wall';
import { type TiledTexture, tileTexture, woodTexture } from './textures3d';
import type { ValidationResult } from '../validation/placement';
import { wallSnapOffset } from '../editors/snap';

const MM = 0.001;

export type CameraPreset = 'aerial' | 'top' | 'front' | 'side';
export type { Quality3D } from '../furniture/models';

/** 가구 모델 캐시 크기 (치수 조합 수). 넘으면 이번 장면에 안 쓰인 것부터 정리 */
const MODEL_CACHE_MAX = 48;

type PostFx = {
  composer: import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer;
  render: import('three/examples/jsm/postprocessing/RenderPass.js').RenderPass;
  gtao: import('three/examples/jsm/postprocessing/GTAOPass.js').GTAOPass;
  perspective: boolean;
};

/** 사실적 보기의 바닥 재질 */
const FLOOR_REAL: Record<RoomType, { kind: 'wood' | 'tile'; color: number }> = {
  // 실제 집 사진 기준: 밝은 오크 마루
  living: { kind: 'wood', color: 0xe3cfb4 },
  kitchen: { kind: 'wood', color: 0xe3cfb4 },
  hallway: { kind: 'wood', color: 0xe3cfb4 },
  bedroom: { kind: 'wood', color: 0xe3cfb4 },
  dressroom: { kind: 'wood', color: 0xe3cfb4 },
  storage: { kind: 'wood', color: 0xcdb595 },
  other: { kind: 'wood', color: 0xcdb595 },
  bathroom: { kind: 'tile', color: 0xe3e8eb },
  balcony: { kind: 'tile', color: 0xa98f78 },
  utility: { kind: 'tile', color: 0xd4d4d2 },
  entrance: { kind: 'tile', color: 0xbdb8b0 },
};

const ROOM_COLORS: Record<RoomType, number> = {
  living: 0xc9a47a,
  kitchen: 0xcfae86,
  bedroom: 0xd8c3a0,
  dressroom: 0xd8c3a0,
  bathroom: 0xbcd3e0,
  entrance: 0xc8c8c8,
  hallway: 0xc9a47a,
  balcony: 0xd9d3c7,
  utility: 0xcfcfcf,
  storage: 0xd0c8b8,
  other: 0xd0d0d0,
};

export class Renderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private labelLayer: HTMLDivElement;
  private hintEl: HTMLDivElement;
  private ro: ResizeObserver;
  private raf = 0;
  private active = true;
  private width = 1;
  private height = 1;
  validation: ValidationResult | null = null;

  // 조명 / 품질
  private quality: Quality3D = 'realistic';
  private readonly canShadow = !isMobile();
  private hemi = new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6);
  private sun = new THREE.DirectionalLight(0xffffff, 1.4);
  private envTex: THREE.Texture | null = null;
  private wood: TiledTexture | null = null;
  private tile: TiledTexture | null = null;

  // 공유 리소스
  private box = new THREE.BoxGeometry(1, 1, 1);
  private cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
  private boxEdges = new THREE.EdgesGeometry(this.box);
  private mats = new Map<string, THREE.Material>();
  private ownedGeoms: THREE.BufferGeometry[] = [];
  // 가구 모델
  private lib: MaterialLibrary;
  private procCache = new Map<string, ProceduralModel>();
  private proxyCache = new Map<string, THREE.BufferGeometry>();
  private usedModels = new Set<string>();
  private glb: GlbCache;
  /** 선택 전용 대리 메시 (장면에 넣지 않음 → 렌더링·그림자 비용 없음) */
  private pickRoot = new THREE.Group();
  private pickMat = new THREE.MeshBasicMaterial({ visible: false });
  private contactTex: THREE.DataTexture | null = null;
  private plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private post: PostFx | null = null;
  private postLoading = false;
  private lastBuildMs = 0;

  private pickables: THREE.Object3D[] = [];
  private labels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private center = new THREE.Vector3();
  private extent = 10;

  // 포인터
  private downPos: { x: number; y: number } | null = null;
  private lastPos: { x: number; y: number } | null = null;
  private dragFurniture: { id: string; offset: THREE.Vector3 } | null = null;
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private disposers: (() => void)[] = [];

  // 집 안 걷기
  private walk: { pos: Vec2; yaw: number; pitch: number; target: Vec2 | null; keys: Set<string> } | null = null;
  private walkWorld: WalkWorld | null = null;
  private walkRaf = 0;
  private walkLast = 0;
  /** 걷기 시작/종료 시 (툴바 갱신용) */
  onWalkChange: ((walking: boolean) => void) | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: Store,
    quality: Quality3D = 'realistic',
  ) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: !isMobile(), powerPreference: isMobile() ? 'low-power' : 'default' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile() ? 1.5 : 2));
    // 그림자: 데스크톱 + 사실적 보기에서만. 장면이 바뀔 때만 그림자 지도를 다시 계산
    this.renderer.shadowMap.enabled = true; // 실제 그림자는 sun.castShadow 로 켬 (고화질은 모바일도)
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.className = 'plan3d';
    container.append(this.renderer.domElement);
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'labels3d';
    container.append(this.labelLayer);
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'tool-hint walk-hint';
    this.hintEl.hidden = true;
    container.append(this.hintEl);

    this.persp = new THREE.PerspectiveCamera(50, 1, 0.05, 500);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 500);
    this.camera = this.persp;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => this.requestRender());

    this.sun.position.set(5, 12, 8);
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.045;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.scene.add(this.root);
    this.lib = new MaterialLibrary(this.renderer.capabilities.getMaxAnisotropy());
    this.glb = new GlbCache(() => this.rebuild());

    const el = this.renderer.domElement;
    const on = (target: EventTarget, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => target.removeEventListener(type, fn as EventListener));
    };
    on(el, 'pointerdown', (e: PointerEvent) => this.onDown(e));
    on(el, 'pointermove', (e: PointerEvent) => this.onMove(e));
    on(el, 'pointerup', (e: PointerEvent) => this.onUp(e));
    on(el, 'pointercancel', () => this.cancelDrag());
    on(el, 'wheel', (e: WheelEvent) => this.onWheel(e), { passive: false });
    on(window, 'keydown', (e: KeyboardEvent) => this.onKey(e, true));
    on(window, 'keyup', (e: KeyboardEvent) => this.onKey(e, false));
    on(window, 'blur', () => this.walk?.keys.clear());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    on(document, 'visibilitychange', () => {
      if (!document.hidden) this.requestRender();
    });
    this.applyQuality();
    this.applyTheme();
    this.rebuild();
    this.resize();
    this.setPreset('aerial');
  }

  /** 2D 모드 전환 시 렌더링 중지 */
  setActive(on: boolean): void {
    this.active = on;
    if (on) {
      this.resize();
      this.requestRender();
    } else {
      this.stopWalkAnim();
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.stopWalkAnim();
    this.ro.disconnect();
    this.disposers.forEach((d) => d());
    this.controls.dispose();
    this.clearRoot();
    this.box.dispose();
    this.cyl.dispose();
    this.boxEdges.dispose();
    this.mats.forEach((m) => m.dispose());
    this.lib.dispose();
    this.glb.dispose();
    this.procCache.forEach((m) => m.parts.forEach((p) => p.geometry.dispose()));
    this.proxyCache.forEach((g) => g.dispose());
    this.pickMat.dispose();
    this.plane.dispose();
    this.contactTex?.dispose();
    this.post?.composer.dispose();
    this.post?.gtao.dispose();
    this.wood?.texture.dispose();
    this.tile?.texture.dispose();
    this.envTex?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
    this.hintEl.remove();
  }

  applyTheme(): void {
    // 걷는 중에는 창밖이 하늘색으로 보이도록
    this.scene.background = new THREE.Color(this.walk ? 0xcfe0ee : this.quality !== 'simple' ? 0xe4ebf1 : 0xeef0f2);
    this.requestRender();
  }

  // ───────────── 품질 ─────────────
  get currentQuality(): Quality3D {
    return this.quality;
  }

  setQuality(q: Quality3D): void {
    if (q === this.quality) return;
    this.quality = q;
    this.mats.forEach((m) => m.dispose());
    this.mats.clear();
    this.lib.clearMaterials();
    this.applyQuality();
    this.applyTheme();
    this.rebuild();
  }

  private applyQuality(): void {
    const real = this.quality !== 'simple';
    const high = this.quality === 'high';
    if (real) {
      if (!this.envTex) {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const env = new RoomEnvironment();
        this.envTex = pmrem.fromScene(env, 0.04).texture;
        env.dispose();
        pmrem.dispose();
      }
      const aniso = this.renderer.capabilities.getMaxAnisotropy();
      if (!this.wood) {
        this.wood = woodTexture(aniso);
        this.wood.texture.repeat.set(1 / this.wood.size, 1 / this.wood.size);
      }
      if (!this.tile) {
        this.tile = tileTexture(aniso);
        this.tile.texture.repeat.set(1 / this.tile.size, 1 / this.tile.size);
      }
      this.scene.environment = this.envTex;
      this.scene.environmentIntensity = 0.55;
      this.hemi.intensity = 0.9;
      this.sun.intensity = 2.4;
      this.renderer.toneMapping = THREE.NeutralToneMapping;
      this.renderer.toneMappingExposure = 1.05;
    } else {
      this.scene.environment = null;
      this.hemi.intensity = 1.6;
      this.sun.intensity = 1.4;
      this.renderer.toneMapping = THREE.NoToneMapping;
    }
    this.sun.castShadow = this.shadows;
    // 그림자: 기본 = 2048, 약간 부드럽게 / 고화질 = 데스크톱 4096 (모바일 2048), 넓게 부드럽게 (PCF + 반경)
    const size = high && this.canShadow ? 4096 : 2048;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.shadow.radius = high ? 4 : 2;
    this.renderer.shadowMap.needsUpdate = true;
    // 고화질 + 데스크톱: 부품 사이 주변광 차폐(GTAO) 후처리 (필요할 때만 불러옴)
    if (high && this.canShadow) this.ensurePost();
  }

  private get shadows(): boolean {
    return this.quality === 'high' || (this.quality === 'realistic' && this.canShadow);
  }

  private get usePost(): boolean {
    return this.quality === 'high' && this.canShadow && !!this.post;
  }

  private ensurePost(): void {
    if (this.post || this.postLoading) return;
    this.postLoading = true;
    Promise.all([
      import('three/examples/jsm/postprocessing/EffectComposer.js'),
      import('three/examples/jsm/postprocessing/RenderPass.js'),
      import('three/examples/jsm/postprocessing/GTAOPass.js'),
      import('three/examples/jsm/postprocessing/OutputPass.js'),
    ])
      .then(([{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }]) => {
        if (!this.renderer.getContext()) return;
        const composer = new EffectComposer(this.renderer);
        const render = new RenderPass(this.scene, this.camera);
        const gtao = new GTAOPass(this.scene, this.camera, this.width, this.height);
        // thickness 12cm: 가구 부품 사이·바닥 접촉 정도의 가까운 차폐만 (멀리 떨어진 문·벽 사이에 번짐이 생기지 않게)
        gtao.updateGtaoMaterial({ radius: 0.2, distanceExponent: 1.5, thickness: 0.12, distanceFallOff: 1, scale: 1, samples: 16 });
        gtao.blendIntensity = 0.8;
        // 반투명(유리·흐린 벽·천장)은 차폐 계산에서 제외 — 뒤의 바닥이 어두워지지 않게
        const g = gtao as unknown as { _overrideVisibility: () => void; _visibilityCache: THREE.Object3D[] };
        const orig = g._overrideVisibility.bind(gtao);
        g._overrideVisibility = () => {
          orig();
          this.scene.traverse((o) => {
            const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
            if (o.visible && mat && !Array.isArray(mat) && mat.transparent) {
              o.visible = false;
              g._visibilityCache.push(o);
            }
          });
        };
        composer.addPass(render);
        composer.addPass(gtao);
        composer.addPass(new OutputPass());
        composer.setPixelRatio(this.renderer.getPixelRatio());
        composer.setSize(this.width, this.height);
        this.post = { composer, render, gtao, perspective: true };
        this.requestRender();
      })
      .catch((e) => console.warn('고화질 후처리(GTAO)를 불러오지 못했습니다', e))
      .finally(() => (this.postLoading = false));
  }

  private resize(): void {
    const r = this.container.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    this.width = r.width;
    this.height = r.height;
    this.renderer.setSize(r.width, r.height, false);
    this.renderer.domElement.style.width = `${r.width}px`;
    this.renderer.domElement.style.height = `${r.height}px`;
    this.persp.aspect = r.width / r.height;
    this.persp.updateProjectionMatrix();
    this.updateOrtho();
    this.post?.composer.setSize(r.width, r.height);
    this.requestRender();
  }

  private updateOrtho(): void {
    const aspect = this.width / this.height;
    const half = this.extent * 0.6;
    this.ortho.left = -half * aspect;
    this.ortho.right = half * aspect;
    this.ortho.top = half;
    this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
  }

  requestRender(): void {
    if (!this.active || document.hidden || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  private renderNow(): void {
    if (this.usePost && this.post) {
      const p = this.post;
      p.render.camera = this.camera;
      p.gtao.camera = this.camera;
      const persp = (this.camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
      if (persp !== p.perspective) {
        // 원근/직교 전환: GTAO 셰이더 정의 갱신
        p.perspective = persp;
        const mats = p.gtao as unknown as { gtaoMaterial: THREE.ShaderMaterial; pdMaterial: THREE.ShaderMaterial };
        for (const m of [mats.gtaoMaterial, mats.pdMaterial]) {
          m.defines.PERSPECTIVE_CAMERA = persp ? 1 : 0;
          m.needsUpdate = true;
        }
      }
      p.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.updateLabels();
  }

  /** 성능 확인용: 장면 1회 렌더의 그리기 호출·삼각형 수, 메모리, 가구 모델 방식별 개수 */
  stats(): Record<string, unknown> {
    const info = this.renderer.info;
    info.autoReset = false;
    info.reset();
    this.renderer.render(this.scene, this.camera);
    const out = {
      quality: this.quality,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      buildMs: this.lastBuildMs,
      furnitureModels: this.modelCounts,
      materials: this.lib.counts,
      modelCache: this.procCache.size,
      glb: this.glb.stats(),
      gtao: this.usePost,
    };
    info.autoReset = true;
    this.requestRender();
    return out;
  }

  private modelCounts: Record<string, number> = {};

  // ───────────── 재료 ─────────────
  private mat(key: string, make: () => THREE.Material): THREE.Material {
    let m = this.mats.get(key);
    if (!m) {
      m = make();
      this.mats.set(key, m);
    }
    return m;
  }

  /** 품질에 맞는 표면 재질 (사실적: Standard, 간단: Lambert) */
  private surface(color: number | string, opacity = 1, rough = 0.85, metal = 0, map: 'wood' | 'tile' | null = null): THREE.Material {
    const key = `s:${color}:${opacity}:${rough}:${metal}:${map}`;
    return this.mat(key, () => {
      const real = this.quality !== 'simple';
      const m = real
        ? new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: rough, metalness: metal, side: THREE.DoubleSide })
        : new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide });
      if (real && map) (m as THREE.MeshStandardMaterial).map = (map === 'wood' ? this.wood : this.tile)?.texture ?? null;
      if (opacity < 1) {
        m.transparent = true;
        m.opacity = opacity;
        m.depthWrite = false;
      }
      return m;
    });
  }

  private lambert(color: number | string, opacity = 1): THREE.Material {
    return this.surface(color, opacity);
  }

  private clearRoot(): void {
    this.root.clear();
    this.pickRoot.clear();
    this.ownedGeoms.forEach((g) => g.dispose());
    this.ownedGeoms = [];
    this.pickables = [];
    this.labels.forEach((l) => l.el.remove());
    this.labels = [];
  }

  /** 콘센트·스위치·랜포트·벽 단자: 벽에 붙은 판 + 구멍/버튼 (얇은 쪽이 벽 방향) */
  private buildWallPlate(f: Fixture, dim: boolean): void {
    const T = THREE;
    const g = new T.Group();
    g.position.set(f.x * MM, (f.z + f.h / 2) * MM, f.y * MM);
    g.rotation.y = -(f.rotation * Math.PI) / 180;
    const ud = { kind: 'fixture', id: f.id };
    const op = dim ? 0.15 : 1;
    const thinX = f.w <= f.d;
    const thin = Math.max(8, Math.min(f.w, f.d));
    const long = Math.max(f.w, f.d);
    const part = (mat: THREE.Material, along: number, h: number, depth: number, off: number, dz = 0, round = false) => {
      const m = new T.Mesh(round ? this.cyl : this.box, mat);
      if (round) {
        // 원기둥 축을 벽 법선 방향으로 (지름 along, 두께 depth)
        if (thinX) m.rotation.z = Math.PI / 2;
        else m.rotation.x = Math.PI / 2;
        m.scale.set(along * MM, depth * MM, along * MM);
      } else if (thinX) {
        m.scale.set(depth * MM, h * MM, along * MM);
      } else {
        m.scale.set(along * MM, h * MM, depth * MM);
      }
      if (thinX) m.position.set(0, dz * MM, off * MM);
      else m.position.set(off * MM, dz * MM, 0);
      m.userData = ud;
      g.add(m);
      this.pickables.push(m);
    };
    part(this.surface(f.color || '#e9e9e6', op, 0.4), long, f.h, thin, 0);
    // 앞뒤 양면에 표시 (벽 안쪽 면은 가려짐) — 구멍/버튼은 판보다 조금 더 두껍게
    if (f.type === 'outlet') {
      // 국내 콘센트: 구마다 둥근 홈(지름 약 36mm) + 핀 구멍 2개
      const n = Math.max(1, Math.round(long / 75));
      const socket = this.surface('#d9d9d6', op, 0.5);
      const pin = this.surface('#3a3a3a', op, 0.8);
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * (long / n);
        part(socket, 36, 36, thin + 3, off, 0, true);
        part(pin, 5, 5, thin + 5, off - 9, 0, true);
        part(pin, 5, 5, thin + 5, off + 9, 0, true);
      }
    } else if (f.type === 'switch') {
      const n = Math.max(1, Math.round(long / 110));
      const btn = this.surface('#fbfbf9', op, 0.3);
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * (long / n);
        part(btn, long / n - 14, f.h - 30, thin + 6, off);
      }
    } else if (f.type === 'lan') {
      part(this.surface('#3a3a3a', op, 0.6), 16, 14, thin + 4, 0);
    } else {
      // 에어컨 배관 단자 등: 테두리 판 + 어두운 안쪽
      part(this.surface('#4a4a4a', op, 0.8), long - 40, f.h - 40, thin + 3, 0);
    }
    this.root.add(g);
  }

  private addBox(material: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rotY: number, ud?: object, parent: THREE.Object3D = this.root): THREE.Mesh {
    const mesh = new THREE.Mesh(this.box, material);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    if (this.shadows) {
      mesh.castShadow = !material.transparent;
      mesh.receiveShadow = true;
    }
    if (ud) mesh.userData = ud;
    parent.add(mesh);
    return mesh;
  }

  // ───────────── 장면 구성 (원본 데이터 → 메시) ─────────────
  rebuild(): void {
    const p = this.store.project;
    const st = p.settings;
    const sel = this.store.selection;
    const real = this.quality !== 'simple';
    const walking = !!this.walk;
    const focusId = walking ? null : this.store.ui.focusRoomId;
    const focusRoom = focusId ? p.rooms.find((r) => r.id === focusId) ?? null : null;
    const focusWalls = focusRoom ? roomWallIds(p, focusRoom) : null;
    const focusPoly = focusRoom ? roomPolygon(p, focusRoom) : null;
    const t0 = performance.now();
    this.clearRoot();
    this.usedModels.clear();
    this.modelCounts = {};
    const vmap = new Map(p.vertices.map((v) => [v.id, v]));

    const pts = p.vertices.length ? p.vertices : [{ x: 0, y: 0 }];
    const b = bbox(pts);
    this.center.set(((b.minX + b.maxX) / 2) * MM, 0, ((b.minY + b.maxY) / 2) * MM);
    this.extent = Math.max(b.maxX - b.minX, b.maxY - b.minY, 3000) * MM;
    if (walking) this.walkWorld = buildWalkWorld(p);

    // 그림자용 태양 위치 (집 전체를 덮도록)
    this.sun.target.position.copy(this.center);
    this.sun.position.copy(this.center).add(new THREE.Vector3(0.45, 1, 0.6).normalize().multiplyScalar(this.extent * 1.5));
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -this.extent * 0.75;
    sc.right = sc.top = this.extent * 0.75;
    sc.near = 0.1;
    sc.far = this.extent * 3.5;
    sc.updateProjectionMatrix();

    // 바닥 / 천장
    for (const r of p.rooms) {
      const poly = roomPolygon(p, r, vmap);
      if (poly.length < 3) continue;
      const shape = new THREE.Shape(poly.map((q) => new THREE.Vector2(q.x * MM, q.y * MM)));
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(Math.PI / 2); // (x, y) → (x, 0, y), UV = 평면 좌표(m)
      this.ownedGeoms.push(geo);
      const dim = focusRoom && focusRoom.id !== r.id;
      const selected = sel?.kind === 'room' && sel.id === r.id;
      const fr = FLOOR_REAL[r.type];
      const floorMat = selected
        ? this.surface(real ? 0x9cc3ea : 0x6fa8dc, 1, 0.7, 0, real ? fr.kind : null)
        : real
          ? this.surface(fr.color, dim ? 0.25 : 1, fr.kind === 'wood' ? 0.55 : 0.35, 0, fr.kind)
          : this.surface(ROOM_COLORS[r.type], dim ? 0.25 : 1);
      const floor = new THREE.Mesh(geo, floorMat);
      floor.receiveShadow = this.shadows;
      floor.userData = { kind: 'room', id: r.id };
      this.root.add(floor);
      this.pickables.push(floor);
      if ((st.showCeiling || walking) && !dim) {
        const ceil = new THREE.Mesh(
          geo,
          walking
            ? this.mat(`ceil-walk:${this.quality}`, () =>
                // 천장은 아래를 향해 직접광이 거의 없으므로 약한 자체 발광으로 밝게
                real
                  ? new THREE.MeshStandardMaterial({ color: 0xf7f6f3, roughness: 0.95, emissive: 0xaeaca7, side: THREE.DoubleSide })
                  : new THREE.MeshLambertMaterial({ color: 0xf7f6f3, emissive: 0xaeaca7, side: THREE.DoubleSide }),
              )
            : this.surface(0xf4f4f4, 0.85),
        );
        ceil.position.y = r.ceilingHeight.value * MM;
        this.root.add(ceil);
      }
    }

    // 벽 (개구부를 피해 상자 조각으로 구성)
    // 사실적 보기: 걸레받이·천장 몰딩을 모아 한 덩어리 메시로 (그리기 호출 최소화)
    const trims: THREE.BufferGeometry[] = [];
    const roomPolys = real ? p.rooms.map((r) => roomPolygon(p, r, vmap)).filter((q) => q.length >= 3) : [];
    const facesRoom = (x: number, y: number) => roomPolys.some((q) => pointInPolygon({ x, y }, q));
    // 벽을 낮게 잘라 볼 때 잘린 윗부분(실제 천장 높이까지)은 흐린 유리처럼 + 천장 선 → 가구가 천장에 닿아 보이는 착시 방지
    const ghosts: THREE.BufferGeometry[] = [];
    const ceilLines: number[] = [];
    if (st.showWalls || walking) {
      for (const w of p.walls) {
        if (w.kind === 'virtual') continue;
        const g = wallGeom(p, w, vmap);
        if (g.length < 1) continue;
        const realH = w.height.value;
        const H = !walking && st.wallDisplayHeight != null ? Math.min(st.wallDisplayHeight, realH) : realH;
        const t = Math.max(w.thickness.value, 20);
        const angle = Math.atan2(g.dir.y, g.dir.x);
        const selected = sel?.kind === 'wall' && sel.id === w.id;
        const dim = focusWalls ? !focusWalls.has(w.id) : false;
        const opacity = walking ? 1 : dim ? 0.08 : st.wallOpacity;
        if (H < realH - 0.5) {
          const gg = new THREE.BoxGeometry(g.length * MM, (realH - H) * MM, t * MM);
          const m4 = new THREE.Matrix4().makeRotationY(-angle);
          m4.setPosition((g.a.x + g.dir.x * (g.length / 2)) * MM, ((H + realH) / 2) * MM, (g.a.y + g.dir.y * (g.length / 2)) * MM);
          gg.applyMatrix4(m4);
          ghosts.push(gg);
          ceilLines.push(g.a.x * MM, realH * MM, g.a.y * MM, g.b.x * MM, realH * MM, g.b.y * MM);
        }
        const material = selected
          ? this.surface(0x3d85c6, Math.max(opacity, 0.6))
          : this.surface(w.kind === 'exterior' ? (real ? 0xeeebe5 : 0xe6e1d8) : real ? 0xf6f4ef : 0xf3f0ea, opacity, 0.92);
        for (const pc of wallPieces3D(p, w, H)) {
          // 끝 조각은 모서리를 메우기 위해 t/2 연장
          // (0.5mm 덜 연장해 맞닿는 벽 바깥면과 같은 평면이 되지 않게 → 깜빡이는 줄무늬 방지)
          const ext0 = pc.u0 <= 0.5 ? t / 2 - 0.5 : 0;
          const ext1 = pc.u1 >= g.length - 0.5 ? t / 2 - 0.5 : 0;
          const u0 = pc.u0 - ext0;
          const u1 = pc.u1 + ext1;
          const len = u1 - u0;
          const h = pc.z1 - pc.z0;
          if (len <= 0 || h <= 0) continue;
          const mid = (u0 + u1) / 2;
          const mesh = this.addBox(material, len * MM, h * MM, t * MM, (g.a.x + g.dir.x * mid) * MM, ((pc.z0 + pc.z1) / 2) * MM, (g.a.y + g.dir.y * mid) * MM, -angle, { kind: 'wall', id: w.id });
          if (!dim) this.pickables.push(mesh);
          if (real && !dim && opacity >= 1) {
            const cx = g.a.x + g.dir.x * mid;
            const cy = g.a.y + g.dir.y * mid;
            for (const side of [1, -1]) {
              const nx = g.normal.x * side;
              const ny = g.normal.y * side;
              // 방을 향한 면에만 (외벽 바깥면 제외)
              if (!facesRoom(cx + nx * (t / 2 + 60), cy + ny * (t / 2 + 60))) continue;
              const put = (hh: number, depth: number, y: number) => {
                const gg = new THREE.BoxGeometry(len * MM, hh * MM, depth * MM);
                const m4 = new THREE.Matrix4().makeRotationY(-angle);
                m4.setPosition((cx + nx * (t / 2 + depth / 2)) * MM, y * MM, (cy + ny * (t / 2 + depth / 2)) * MM);
                gg.applyMatrix4(m4);
                trims.push(gg);
              };
              if (pc.z0 <= 0.5) put(70, 12, 35); // 걸레받이
              if (pc.z1 >= realH - 0.5 && H >= realH - 0.5) put(45, 22, realH - 22.5); // 천장 몰딩
            }
          }
        }
        if (selected && !walking) {
          const mid = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
          this.addLabel(`${Math.round(g.length).toLocaleString()} × H${Math.round(realH).toLocaleString()} mm`, mid.x, H + 150, mid.y);
        }
      }
      this.buildOpenings(walking, real);
    }
    if (ghosts.length) {
      const merged = mergeGeometries(ghosts, false);
      ghosts.forEach((gg) => gg.dispose());
      if (merged) {
        this.ownedGeoms.push(merged);
        const ghost = new THREE.Mesh(merged, this.surface(0xd9d4ca, 0.12, 0.9));
        ghost.renderOrder = 1;
        this.root.add(ghost);
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(ceilLines, 3));
      this.ownedGeoms.push(lg);
      this.root.add(new THREE.LineSegments(lg, this.mat('ceil-line', () => new THREE.LineBasicMaterial({ color: 0x9a9388, transparent: true, opacity: 0.7 }))));
    }
    if (trims.length) {
      const merged = mergeGeometries(trims, false);
      trims.forEach((t) => t.dispose());
      if (merged) {
        this.ownedGeoms.push(merged);
        const trim = new THREE.Mesh(merged, this.surface(0xf3eee6, 1, 0.6));
        trim.receiveShadow = this.shadows;
        this.root.add(trim);
      }
    }

    // 고정 설비
    // 벽을 낮게 잘라 보는 중이면 그 높이 위의 설비는 숨기고, 키 큰 설비는 같은 높이로 자른다 (공중에 떠 보이지 않게)
    const cutH = !walking && st.wallDisplayHeight != null ? st.wallDisplayHeight : Infinity;
    for (const f of p.fixtures) {
      if (f.z >= cutH - 1) continue;
      const dim = focusPoly ? !insidePoly(f.x, f.y, focusPoly) : false;
      if (isWallPlate(f)) {
        if (f.z + f.h > cutH) continue;
        this.buildWallPlate(f, dim);
        continue;
      }
      const h = Math.min(f.h, cutH - f.z);
      const mesh = this.addBox(this.surface(f.color, dim ? 0.15 : 1, 0.8), f.w * MM, h * MM, f.d * MM, f.x * MM, (f.z + h / 2) * MM, f.y * MM, -(f.rotation * Math.PI) / 180, { kind: 'fixture', id: f.id });
      this.pickables.push(mesh);
    }

    // 가구 (프리셋별 형태)
    if (st.showFurniture || walking) {
      for (const f of activeFurniture(p)) {
        const selected = sel?.kind === 'furniture' && sel.id === f.id;
        const issues = this.validation?.byFurniture.get(f.id) ?? [];
        const bad = issues.some((i) => i.severity === 'error');
        const dim = focusPoly ? !insidePoly(f.x, f.y, focusPoly) : false;
        const group = new THREE.Group();
        group.position.set(f.x * MM, f.z * MM, f.y * MM);
        group.rotation.y = -(f.rotation * Math.PI) / 180;
        const base = new THREE.Color(bad ? 0xe06666 : f.color);
        const kind = this.buildFurnitureModel(f, group, base, dim);
        this.modelCounts[kind] = (this.modelCounts[kind] ?? 0) + 1;
        // 외곽선: 간단 보기는 항상, 사실적 보기는 선택/문제 있을 때만
        if (!real || selected || bad) {
          const edges = new THREE.LineSegments(
            this.boxEdges,
            this.mat(selected ? 'edge-sel' : bad ? 'edge-bad' : 'edge', () =>
              new THREE.LineBasicMaterial({ color: selected ? 0x1565c0 : bad ? 0xb00020 : 0x444444 }),
            ),
          );
          edges.scale.set(f.w * MM, f.h * MM, f.d * MM);
          edges.position.y = (f.h / 2) * MM;
          group.add(edges);
        }
        this.root.add(group);
        if (selected && !walking) this.addLabel(`${f.name}\n${f.w}×${f.d}×${f.h} mm`, f.x, f.z + f.h + 120, f.y);
      }
    }
    if (this.shadows) this.renderer.shadowMap.needsUpdate = true;
    this.pickRoot.updateMatrixWorld(true);
    this.evictModels();
    this.lastBuildMs = Math.round((performance.now() - t0) * 10) / 10;
    if (this.walk) this.updateWalkCamera();
    this.requestRender();
  }

  /**
   * 가구 1개의 3D 모델 (품질·등록 상태에 따라 basic / procedural / glb).
   * 치수·위치·회전은 Furniture 데이터 그대로 — group 이 바닥 중심(f.x, f.z, f.y)에 놓이고 모델은 그 안의 w×d×h 상자를 채운다.
   */
  private buildFurnitureModel(f: Furniture, group: THREE.Group, base: THREE.Color, dim: boolean): 'basic' | 'procedural' | 'glb' {
    const spec = MODEL_SPECS[f.presetKey];
    const size = { w: f.w, d: f.d, h: f.h };
    const glbState = spec?.glb && this.quality === 'high' ? this.glb.state(spec.glb, size) : undefined;
    const kind = chooseModel(f.presetKey, this.quality, glbState);
    const ud = { kind: 'furniture', id: f.id };
    const opacity = dim ? 0.15 : 1;
    const cast = this.shadows && !dim;
    const high = this.quality === 'high';
    let visual: THREE.Object3D | null = null;
    let used: 'procedural' | 'glb' = 'procedural';
    if (kind === 'glb' && spec?.glb) {
      const obj = this.glb.instance(spec.glb, size);
      if (obj) {
        obj.scale.multiplyScalar(MM);
        obj.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = cast;
          m.receiveShadow = this.shadows;
        });
        visual = obj;
        used = 'glb';
      }
    }
    if (!visual && kind !== 'basic') {
      const model = this.procedural(f);
      if (model) {
        const g = new THREE.Group();
        g.scale.setScalar(MM);
        for (const part of model.parts) {
          const mesh = new THREE.Mesh(part.geometry, this.lib.get(part.slot.mat, slotColor(part.slot, base), opacity, high));
          mesh.castShadow = cast && !mesh.material.transparent;
          mesh.receiveShadow = this.shadows;
          g.add(mesh);
        }
        visual = g;
      }
    }
    if (!visual) {
      // basic: 기존 상자/원기둥 부품 (보이는 메시로 바로 선택)
      for (const part of furnitureParts(f.presetKey, f.w, f.d, f.h)) {
        const m = this.toneMaterial(part.tone, base, opacity);
        const mesh = new THREE.Mesh(part.shape === 'cyl' ? this.cyl : this.box, m);
        mesh.scale.set(part.sx * MM, part.sy * MM, part.sz * MM);
        mesh.position.set(part.x * MM, part.y * MM, part.z * MM);
        if (isFrontDisc(part)) {
          mesh.rotation.x = Math.PI / 2;
          mesh.scale.set(part.sx * MM, part.sz * MM, part.sx * MM);
        }
        if (cast) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        mesh.userData = ud;
        group.add(mesh);
        this.pickables.push(mesh);
      }
      this.addContactShadow(f, spec?.contact, dim);
      return 'basic';
    }
    group.add(visual);
    // 선택 영역: 기본 부품 상자를 합친 보이지 않는 대리 메시 (시각 메시와 분리)
    const proxy = new THREE.Mesh(this.proxyGeometry(f), this.pickMat);
    proxy.userData = ud;
    const holder = new THREE.Group();
    holder.position.copy(group.position);
    holder.rotation.copy(group.rotation);
    holder.add(proxy);
    this.pickRoot.add(holder);
    this.pickables.push(proxy);
    this.addContactShadow(f, spec?.contact, dim);
    return used;
  }

  private modelKey(f: Furniture): string {
    return `${f.presetKey}:${f.w}:${f.d}:${f.h}`;
  }

  private procedural(f: Furniture): ProceduralModel | null {
    const key = this.modelKey(f);
    this.usedModels.add(key);
    let m = this.procCache.get(key);
    if (m === undefined) {
      const built = buildProcedural(f.presetKey, f.w, f.d, f.h);
      if (!built) return null;
      m = built;
      this.procCache.set(key, m);
    }
    return m;
  }

  /** 선택용 대리 지오메트리 (mm → m 로 구워 둠): 기본 부품 상자들을 하나로 합침 */
  private proxyGeometry(f: Furniture): THREE.BufferGeometry {
    const key = this.modelKey(f);
    this.usedModels.add(key);
    let g = this.proxyCache.get(key);
    if (!g) {
      const boxes = furnitureParts(f.presetKey, f.w, f.d, f.h).map((p) =>
        new THREE.BoxGeometry(p.sx * MM, p.sy * MM, p.sz * MM).translate(p.x * MM, p.y * MM, p.z * MM),
      );
      g = mergeGeometries(boxes, false) ?? new THREE.BoxGeometry(f.w * MM, f.h * MM, f.d * MM).translate(0, (f.h / 2) * MM, 0);
      boxes.forEach((b) => b.dispose());
      g.computeBoundingSphere();
      this.proxyCache.set(key, g);
    }
    return g;
  }

  /** 이번 장면에 안 쓰인 모델 캐시 정리 (크기 초과 시) */
  private evictModels(): void {
    for (const cache of [this.procCache, this.proxyCache] as Map<string, ProceduralModel | THREE.BufferGeometry>[]) {
      if (cache.size <= MODEL_CACHE_MAX) continue;
      for (const [k, v] of cache) {
        if (cache.size <= MODEL_CACHE_MAX) break;
        if (this.usedModels.has(k)) continue;
        if (v instanceof THREE.BufferGeometry) v.dispose();
        else v.parts.forEach((p) => p.geometry.dispose());
        cache.delete(k);
      }
    }
  }

  /** 바닥에 놓인 가구 아래 부드러운 접촉 그림자 (가구와 바닥이 붙어 보이게, 기본·고화질) */
  private addContactShadow(f: Furniture, strength: number | undefined, dim: boolean): void {
    if (this.quality === 'simple' || dim || f.z > 5) return;
    const a = strength ?? 0.35;
    if (a <= 0) return;
    if (!this.contactTex) {
      const n = 64;
      this.contactTex = new THREE.DataTexture(contactShadowMask(n), n, n, THREE.RGBAFormat);
      this.contactTex.magFilter = THREE.LinearFilter;
      this.contactTex.minFilter = THREE.LinearFilter;
      this.contactTex.needsUpdate = true;
    }
    const mat = this.mat(`contact:${a}`, () =>
      new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: this.contactTex, transparent: true, opacity: a, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    const m = new THREE.Mesh(this.plane, mat);
    const pad = 70;
    m.scale.set((f.w + pad * 2) * MM, 1, (f.d + pad * 2) * MM);
    m.position.set(f.x * MM, 0.0015, f.y * MM);
    m.rotation.y = -(f.rotation * Math.PI) / 180;
    m.renderOrder = 1;
    this.root.add(m);
  }

  private toneMaterial(tone: PartTone, base: THREE.Color, opacity: number): THREE.Material {
    const c = base.clone();
    let rough = 0.75;
    let metal = 0;
    switch (tone) {
      case 'dark':
        c.multiplyScalar(0.55);
        rough = 0.6;
        break;
      case 'light':
        c.lerp(new THREE.Color(0xffffff), 0.3);
        rough = 0.9;
        break;
      case 'fabric':
        c.set(0xf2eee6);
        rough = 0.95;
        break;
      case 'metal':
        c.set(0xb9bec4);
        rough = 0.35;
        metal = 0.7;
        break;
      case 'screen':
        c.set(0x15171a);
        rough = 0.15;
        break;
      case 'white':
        c.set(0xeef0f2);
        rough = 0.4;
        break;
    }
    return this.surface(`#${c.getHexString()}`, opacity, rough, metal);
  }

  /** 창문 유리·창틀, 여닫이문 문짝, 미닫이 유리문 */
  private buildOpenings(walking: boolean, real: boolean): void {
    const p = this.store.project;
    const st = p.settings;
    const glass = real ? this.surface(0xcfe4f2, 0.28, 0.05) : this.lambert(0x9ccbe8, 0.35);
    const frame = real ? this.surface(0xe6d7bf, 1, 0.55) : this.surface(0xdfe1e3, 1, 0.5, 0.3);
    const woodDoor = this.surface(0xe5d6bf, 1, 0.55);
    for (const o of p.openings) {
      const og = openingGeom(p, o);
      if (!og) continue;
      const w = p.walls.find((x) => x.id === o.wallId);
      if (!w || w.kind === 'virtual') continue;
      const H = !walking && st.wallDisplayHeight != null ? Math.min(st.wallDisplayHeight, w.height.value) : w.height.value;
      const rot = -Math.atan2(og.dir.y, og.dir.x);
      const cx = ((og.start.x + og.end.x) / 2) * MM;
      const cz = ((og.start.y + og.end.y) / 2) * MM;
      const width = o.width.value;
      const ud = { kind: 'opening', id: o.id };
      if (o.type === 'window' || (o.type === 'sliding' && real)) {
        const z0 = o.type === 'window' ? Math.min(o.sill.value, H) : 0;
        const z1 = Math.min(z0 + o.height.value, H);
        if (z1 <= z0) continue;
        const mesh = this.addBox(glass, width * MM, (z1 - z0) * MM, 20 * MM, cx, ((z0 + z1) / 2) * MM, cz, rot, ud);
        this.pickables.push(mesh);
        if (real) {
          // 창틀 (위/아래/좌우 + 가운데 세로살)
          const fw = 45 * MM;
          const ft = Math.min(og.thickness, 80) * MM;
          const ux = Math.cos(-rot);
          const uz = Math.sin(-rot);
          const hh = (z1 - z0) * MM;
          const yMid = ((z0 + z1) / 2) * MM;
          this.addBox(frame, width * MM, fw, ft, cx, z0 * MM + fw / 2, cz, rot);
          this.addBox(frame, width * MM, fw, ft, cx, z1 * MM - fw / 2, cz, rot);
          for (const s of [-1, 0, 1]) {
            const off = s * (width * MM - fw) / 2;
            this.addBox(frame, fw, hh, ft, cx + ux * off, yMid, cz + uz * off, rot);
          }
        }
      }
      // 문틀 (문·개구부·미닫이): 양옆 + 위
      if (real && o.type !== 'window') {
        const fw = 55;
        const depth = og.thickness + 24;
        const top = Math.min(o.height.value, H);
        const ux = Math.cos(-rot);
        const uz = Math.sin(-rot);
        for (const s2 of [-1, 1]) {
          const off = (s2 * (width + fw)) / 2;
          this.addBox(frame, fw * MM, top * MM, depth * MM, cx + ux * off * MM, (top / 2) * MM, cz + uz * off * MM, rot);
        }
        if (top < H - 1) this.addBox(frame, (width + fw * 2) * MM, fw * MM, depth * MM, cx, (top + fw / 2) * MM, cz, rot);
      }
      if (o.type === 'door' && real) {
        const sw = doorSwing(p, o);
        if (!sw) continue;
        const doorH = Math.min(o.height.value, H) - 10;
        const leafW = width - 20;
        const ang = sw.startAngle + sw.sweep * (80 / 90); // 80° 열린 상태
        const dx = Math.cos(ang);
        const dy = Math.sin(ang);
        const lx = sw.hinge.x + dx * (leafW / 2 + 10);
        const ly = sw.hinge.y + dy * (leafW / 2 + 10);
        const leaf = this.addBox(woodDoor, leafW * MM, doorH * MM, 38 * MM, lx * MM, (doorH / 2) * MM, ly * MM, -ang, ud);
        this.pickables.push(leaf);
        // 손잡이
        const hx = sw.hinge.x + dx * (leafW - 60);
        const hy = sw.hinge.y + dy * (leafW - 60);
        this.addBox(this.surface(0xa9adb2, 1, 0.3, 0.8), 120 * MM, 20 * MM, 80 * MM, hx * MM, 1000 * MM, hy * MM, -ang);
      }
    }
  }

  private addLabel(text: string, x: number, z: number, y: number): void {
    const el = document.createElement('div');
    el.className = 'label3d';
    el.textContent = text;
    this.labelLayer.append(el);
    this.labels.push({ el, pos: new THREE.Vector3(x * MM, z * MM, y * MM) });
  }

  private updateLabels(): void {
    for (const l of this.labels) {
      const v = l.pos.clone().project(this.camera);
      const visible = v.z > -1 && v.z < 1;
      l.el.style.display = visible ? '' : 'none';
      l.el.style.transform = `translate(${((v.x + 1) / 2) * this.width}px, ${((1 - v.y) / 2) * this.height}px) translate(-50%, -100%)`;
    }
  }

  // ───────────── 집 안 걷기 (1인칭) ─────────────
  get walking(): boolean {
    return !!this.walk;
  }

  /** roomId 방(없으면 거실)에서 눈높이로 시작 */
  startWalk(roomId?: string | null): boolean {
    const p = this.store.project;
    const world = buildWalkWorld(p);
    const room = (roomId && p.rooms.find((r) => r.id === roomId)) || p.rooms.find((r) => r.type === 'living') || p.rooms[0];
    if (!room) return false;
    const c = standPointInRoom(world, roomCentroid(p, room));
    if (!c) return false;
    // 가장 멀리 트인 방향을 바라보고, 반대쪽으로 조금 물러서서 방 전체가 보이게 시작
    let yaw = 0;
    let best = -1;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const end = walkStep(world, c, { x: c.x + Math.cos(a) * 8000, y: c.y + Math.sin(a) * 8000 });
      const d = Math.hypot(end.x - c.x, end.y - c.y);
      if (d > best + 1) {
        best = d;
        yaw = a;
      }
    }
    const start = walkStep(world, c, { x: c.x - Math.cos(yaw) * 1500, y: c.y - Math.sin(yaw) * 1500 });
    if (this.camera !== this.persp) this.setProjection('perspective');
    this.walkWorld = world;
    this.walk = { pos: start, yaw, pitch: -0.05, target: null, keys: new Set() };
    this.controls.enabled = false;
    this.persp.fov = 72;
    this.persp.updateProjectionMatrix();
    this.hintEl.textContent = isMobile()
      ? '바닥을 누르면 그곳으로 걸어갑니다 · 끌어서 둘러보기'
      : '바닥 클릭: 이동 · 끌기: 둘러보기 · W/A/S/D·방향키: 걷기 · 휠: 앞뒤';
    this.hintEl.hidden = false;
    this.applyTheme();
    this.rebuild();
    this.onWalkChange?.(true);
    return true;
  }

  stopWalk(preset: CameraPreset = 'aerial'): void {
    if (!this.walk) return;
    this.walk = null;
    this.walkWorld = null;
    this.stopWalkAnim();
    this.controls.enabled = true;
    this.persp.fov = 50;
    this.persp.updateProjectionMatrix();
    this.hintEl.hidden = true;
    this.applyTheme();
    this.rebuild();
    this.setPreset(preset);
    this.onWalkChange?.(false);
  }

  private updateWalkCamera(): void {
    const w = this.walk;
    if (!w) return;
    const eye = new THREE.Vector3(w.pos.x * MM, EYE_HEIGHT * MM, w.pos.y * MM);
    const look = new THREE.Vector3(Math.cos(w.yaw) * Math.cos(w.pitch), Math.sin(w.pitch), Math.sin(w.yaw) * Math.cos(w.pitch));
    this.persp.position.copy(eye);
    this.persp.lookAt(eye.add(look));
    // 걷기 종료 후 OrbitControls 가 자연스럽게 이어지도록 target 갱신
    this.controls.target.set(w.pos.x * MM + look.x, 0, w.pos.y * MM + look.z);
  }

  /** 이동 중일 때만 프레임 루프 (멈추면 즉시 중단) */
  private ensureWalkAnim(): void {
    if (this.walkRaf || !this.active) return;
    this.walkLast = performance.now();
    const tick = (now: number) => {
      this.walkRaf = 0;
      const w = this.walk;
      if (!w || !this.walkWorld || !this.active) return;
      const dt = Math.min(0.05, (now - this.walkLast) / 1000);
      this.walkLast = now;
      let moving = false;
      const speed = 1600; // mm/s
      const k = w.keys;
      const turn = (k.has('arrowleft') || k.has('q') ? -1 : 0) + (k.has('arrowright') || k.has('e') ? 1 : 0);
      if (turn) {
        w.yaw += turn * 1.6 * dt;
        moving = true;
      }
      const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
      const strafe = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
      if (fwd || strafe) {
        w.target = null;
        const dx = Math.cos(w.yaw) * fwd - Math.sin(w.yaw) * strafe;
        const dy = Math.sin(w.yaw) * fwd + Math.cos(w.yaw) * strafe;
        const n = Math.hypot(dx, dy) || 1;
        w.pos = walkStep(this.walkWorld, w.pos, { x: w.pos.x + (dx / n) * speed * dt, y: w.pos.y + (dy / n) * speed * dt });
        moving = true;
      } else if (w.target) {
        const ddx = w.target.x - w.pos.x;
        const ddy = w.target.y - w.pos.y;
        const d = Math.hypot(ddx, ddy);
        const step = Math.min(d, speed * 1.3 * dt);
        // 가는 방향으로 시선을 부드럽게 돌림
        const want = Math.atan2(ddy, ddx);
        let diff = want - w.yaw;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        w.yaw += diff * Math.min(1, dt * 4);
        const next = walkStep(this.walkWorld, w.pos, { x: w.pos.x + (ddx / (d || 1)) * step, y: w.pos.y + (ddy / (d || 1)) * step });
        const progressed = Math.hypot(next.x - w.pos.x, next.y - w.pos.y);
        w.pos = next;
        if (d < 30 || progressed < 0.5) w.target = null;
        moving = true;
      }
      this.updateWalkCamera();
      this.renderNow();
      if (moving && (w.target || k.size)) this.walkRaf = requestAnimationFrame(tick);
    };
    this.walkRaf = requestAnimationFrame(tick);
  }

  private stopWalkAnim(): void {
    if (this.walkRaf) cancelAnimationFrame(this.walkRaf);
    this.walkRaf = 0;
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!this.walk || !this.active) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const key = e.key.toLowerCase();
    if (!['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (down) this.walk.keys.add(key);
    else this.walk.keys.delete(key);
    if (down) this.ensureWalkAnim();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.walk || !this.walkWorld) return;
    e.preventDefault();
    const w = this.walk;
    const d = Math.max(-400, Math.min(400, -e.deltaY * 2));
    w.target = null;
    w.pos = walkStep(this.walkWorld, w.pos, { x: w.pos.x + Math.cos(w.yaw) * d, y: w.pos.y + Math.sin(w.yaw) * d });
    this.updateWalkCamera();
    this.requestRender();
  }

  // ───────────── 카메라 ─────────────
  setProjection(kind: 'perspective' | 'orthographic'): void {
    if (this.walk && kind === 'orthographic') return;
    const prev = this.camera;
    const next = kind === 'perspective' ? this.persp : this.ortho;
    if (prev === next) return;
    next.position.copy(prev.position);
    next.quaternion.copy(prev.quaternion);
    this.camera = next;
    this.controls.object = next;
    if (kind === 'orthographic') {
      const d = prev.position.distanceTo(this.controls.target);
      this.ortho.zoom = (this.extent * 1.2) / Math.max(d, 0.1);
      this.updateOrtho();
    }
    this.controls.update();
    this.requestRender();
  }

  get projection(): 'perspective' | 'orthographic' {
    return this.camera === this.persp ? 'perspective' : 'orthographic';
  }

  setPreset(preset: CameraPreset, target?: { x: number; y: number; size: number }): void {
    if (this.walk) {
      this.stopWalk(preset); // 걷기 종료 후 이 함수가 다시 호출됨
      if (!target) return;
    }
    const c = target ? new THREE.Vector3(target.x * MM, 0, target.y * MM) : this.center.clone();
    const size = target ? target.size * MM : this.extent;
    // 세로로 긴 화면(모바일)에서는 가로 시야가 좁으므로 거리를 늘림
    const aspect = this.width / Math.max(1, this.height);
    const d = size * 1.25 * Math.max(1, 1.1 / aspect);
    const pos = new THREE.Vector3();
    switch (preset) {
      case 'top':
        pos.set(c.x, d * 1.3, c.z + 0.001);
        break;
      case 'front':
        pos.set(c.x, 1.4, c.z + d);
        break;
      case 'side':
        pos.set(c.x + d, 1.4, c.z);
        break;
      default:
        pos.set(c.x + d * 0.35, d * 0.9, c.z + d * 0.75);
    }
    this.controls.target.copy(c);
    this.camera.position.copy(pos);
    if (this.camera === this.ortho) {
      this.ortho.zoom = 1;
      this.extent = Math.max(size, 2);
      this.updateOrtho();
    }
    this.camera.lookAt(c);
    this.controls.update();
    this.requestRender();
  }

  /** 선택 방에 카메라 맞춤 */
  focusRoom(roomId: string | null): void {
    if (!roomId) {
      this.setPreset('aerial');
      return;
    }
    const p = this.store.project;
    const r = p.rooms.find((x) => x.id === roomId);
    if (!r) return;
    const b = bbox(roomPolygon(p, r));
    this.setPreset('aerial', {
      x: (b.minX + b.maxX) / 2,
      y: (b.minY + b.maxY) / 2,
      size: Math.max(b.maxX - b.minX, b.maxY - b.minY, 2000),
    });
  }

  // ───────────── 선택 / 편집 모드 가구 드래그 ─────────────
  private ndc(e: PointerEvent): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private pick(e: PointerEvent): THREE.Intersection | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    return hits[0] ?? null;
  }

  private floorPoint(e: PointerEvent, height = 0): THREE.Vector3 | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    this.floorPlane.constant = -height;
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.floorPlane, out);
  }

  private onDown(e: PointerEvent): void {
    if (!e.isPrimary) {
      this.cancelDrag();
      return;
    }
    this.downPos = { x: e.clientX, y: e.clientY };
    this.lastPos = { x: e.clientX, y: e.clientY };
    if (this.walk) {
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    if (this.store.ui.mode !== 'edit') return;
    const hit = this.pick(e);
    const ud = hit?.object.userData as { kind?: string; id?: string } | undefined;
    if (ud?.kind === 'furniture' && ud.id) {
      const f = activeFurniture(this.store.project).find((x) => x.id === ud.id);
      if (!f || f.locked) return;
      const fp = this.floorPoint(e, f.z);
      if (!fp) return;
      this.controls.enabled = false;
      this.dragFurniture = { id: f.id, offset: new THREE.Vector3(f.x * MM - fp.x, 0, f.y * MM - fp.z) };
      this.store.select({ kind: 'furniture', id: f.id });
      this.store.begin('가구 이동 (3D)');
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
  }

  private onMove(e: PointerEvent): void {
    if (this.walk) {
      // 끌어서 둘러보기 (화면을 잡아 끄는 방향과 반대로 시선 이동)
      if (!this.downPos || !this.lastPos || !e.isPrimary) return;
      const dx = e.clientX - this.lastPos.x;
      const dy = e.clientY - this.lastPos.y;
      this.lastPos = { x: e.clientX, y: e.clientY };
      const k = (this.persp.fov * Math.PI) / 180 / Math.max(1, this.height);
      this.walk.yaw -= dx * k;
      this.walk.pitch = Math.max(-1.2, Math.min(1.2, this.walk.pitch + dy * k));
      this.updateWalkCamera();
      this.requestRender();
      return;
    }
    if (!this.dragFurniture) return;
    const f = activeFurniture(this.store.project).find((x) => x.id === this.dragFurniture!.id);
    if (!f) return;
    const fp = this.floorPoint(e, f.z);
    if (!fp) return;
    const s = this.store.project.settings;
    let x = (fp.x + this.dragFurniture.offset.x) / MM;
    let y = (fp.z + this.dragFurniture.offset.z) / MM;
    if (s.snapGrid) {
      x = snapTo(x, s.snapStep);
      y = snapTo(y, s.snapStep);
    }
    if (s.snapWall) {
      const off = wallSnapOffset(this.store.project, { ...f, x, y }, 80);
      x += off.x;
      y += off.y;
    }
    this.store.live(() => {
      f.x = Math.round(x);
      f.y = Math.round(y);
    });
  }

  private onUp(e: PointerEvent): void {
    const wasDrag = !!this.dragFurniture;
    if (this.dragFurniture) {
      this.dragFurniture = null;
      this.controls.enabled = true;
      this.store.end();
    }
    const d = this.downPos;
    this.downPos = null;
    this.lastPos = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    if (wasDrag) return;
    // 걷기 중 탭: 가구/설비/문은 선택, 그 외(바닥·벽)는 그 지점으로 걸어감
    if (this.walk) {
      const hit = this.pick(e);
      const ud = hit?.object.userData as { kind?: 'wall' | 'room' | 'opening' | 'fixture' | 'furniture'; id?: string } | undefined;
      if (ud?.id && (ud.kind === 'furniture' || ud.kind === 'fixture')) {
        this.store.select({ kind: ud.kind, id: ud.id });
        return;
      }
      const fp = this.floorPoint(e, 0);
      if (!fp) return;
      const tgt = { x: fp.x / MM, y: fp.z / MM };
      const w = this.walk;
      // 너무 멀면 (창밖 등) 12m 까지만
      const d2 = Math.hypot(tgt.x - w.pos.x, tgt.y - w.pos.y);
      const lim = Math.min(1, 12000 / Math.max(1, d2));
      w.target = { x: w.pos.x + (tgt.x - w.pos.x) * lim, y: w.pos.y + (tgt.y - w.pos.y) * lim };
      // 벽 바로 앞에서 멈추도록 목표를 몸 반지름만큼 당김
      if (this.walkWorld && !canStand(this.walkWorld, w.target)) {
        const dd = Math.hypot(w.target.x - w.pos.x, w.target.y - w.pos.y) || 1;
        w.target = { x: w.target.x - ((w.target.x - w.pos.x) / dd) * BODY_RADIUS, y: w.target.y - ((w.target.y - w.pos.y) / dd) * BODY_RADIUS };
      }
      this.ensureWalkAnim();
      return;
    }
    // 탭 → 선택
    const hit = this.pick(e);
    const ud = hit?.object.userData as { kind?: 'wall' | 'room' | 'opening' | 'fixture' | 'furniture'; id?: string } | undefined;
    if (ud?.kind && ud.id) this.store.select({ kind: ud.kind, id: ud.id });
    else this.store.select(null);
  }

  private cancelDrag(): void {
    if (this.dragFurniture) {
      this.dragFurniture = null;
      this.controls.enabled = true;
      this.store.end();
    }
  }

  /** 현재 화면을 PNG로 */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}

function isMobile(): boolean {
  return matchMedia('(pointer: coarse)').matches;
}

function insidePoly(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** 벽에 붙는 얇은 판 형태 설비인지 (콘센트·스위치·랜포트, 얇고 작은 에어컨 단자 등) */
function isWallPlate(f: Fixture): boolean {
  if (f.type === 'outlet' || f.type === 'switch' || f.type === 'lan') return true;
  return f.type === 'aircon' && Math.min(f.w, f.d) <= 60 && Math.max(f.w, f.d) <= 400 && f.h <= 400;
}

/** 재질 슬롯 색: 가구 색(문제 있으면 빨강) 기반 또는 고정 색 */
function slotColor(slot: Slot, base: THREE.Color): string {
  if (slot.color === 'base') return `#${base.getHexString()}`;
  if (slot.color === 'baseDark') return `#${base.clone().multiplyScalar(0.55).getHexString()}`;
  if (slot.color === 'baseLight') return `#${base.clone().lerp(new THREE.Color(0xffffff), 0.3).getHexString()}`;
  return slot.color;
}
