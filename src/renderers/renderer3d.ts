/**
 * Three.js 3D 구조도 렌더러 (지연 로딩 대상).
 * - 원본 데이터(mm)를 미터 단위 장면으로 변환: 평면 (x, y) → 3D (x, z), 높이 → y
 * - 연속 렌더링 없음: 데이터/카메라 변경 시에만 1프레임 렌더
 * - Geometry/Material 재사용, dispose 로 정리
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bbox, snapTo } from '../core/geometry';
import { activeFurniture, type RoomType } from '../core/project';
import type { Store } from '../core/store';
import { openingGeom } from '../models/opening';
import { roomPolygon, roomWallIds } from '../models/room';
import { wallGeom, wallPieces3D } from '../models/wall';
import type { ValidationResult } from '../validation/placement';
import { wallSnapOffset } from '../editors/snap';

const MM = 0.001;

export type CameraPreset = 'aerial' | 'top' | 'front' | 'side';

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
  private ro: ResizeObserver;
  private raf = 0;
  private active = true;
  private width = 1;
  private height = 1;
  validation: ValidationResult | null = null;

  // 공유 리소스
  private box = new THREE.BoxGeometry(1, 1, 1);
  private boxEdges = new THREE.EdgesGeometry(this.box);
  private mats = new Map<string, THREE.Material>();
  private ownedGeoms: THREE.BufferGeometry[] = [];

  private pickables: THREE.Object3D[] = [];
  private furnitureMeshes = new Map<string, THREE.Mesh>();
  private labels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private center = new THREE.Vector3();
  private extent = 10;

  // 포인터
  private downPos: { x: number; y: number } | null = null;
  private dragFurniture: { id: string; offset: THREE.Vector3 } | null = null;
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private disposers: (() => void)[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly store: Store,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: !isMobile(), powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile() ? 1.5 : 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.className = 'plan3d';
    container.append(this.renderer.domElement);
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'labels3d';
    container.append(this.labelLayer);

    this.persp = new THREE.PerspectiveCamera(50, 1, 0.05, 500);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 500);
    this.camera = this.persp;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('change', () => this.requestRender());

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(5, 12, 8);
    this.scene.add(sun);
    this.scene.add(this.root);

    const el = this.renderer.domElement;
    const on = (type: string, fn: (e: PointerEvent) => void) => {
      el.addEventListener(type, fn as EventListener);
      this.disposers.push(() => el.removeEventListener(type, fn as EventListener));
    };
    on('pointerdown', (e) => this.onDown(e));
    on('pointermove', (e) => this.onMove(e));
    on('pointerup', (e) => this.onUp(e));
    on('pointercancel', () => this.cancelDrag());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    const onVis = () => {
      if (!document.hidden) this.requestRender();
    };
    document.addEventListener('visibilitychange', onVis);
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVis));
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
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.disposers.forEach((d) => d());
    this.controls.dispose();
    this.clearRoot();
    this.box.dispose();
    this.boxEdges.dispose();
    this.mats.forEach((m) => m.dispose());
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }

  applyTheme(): void {
    const dark = document.documentElement.dataset.theme === 'dark';
    this.scene.background = new THREE.Color(dark ? 0x1d2024 : 0xeef0f2);
    this.requestRender();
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
      this.renderer.render(this.scene, this.camera);
      this.updateLabels();
    });
  }

  // ───────────── 재료 ─────────────
  private mat(key: string, make: () => THREE.Material): THREE.Material {
    let m = this.mats.get(key);
    if (!m) {
      m = make();
      this.mats.set(key, m);
    }
    return m;
  }

  private lambert(color: number | string, opacity = 1): THREE.Material {
    const key = `l:${color}:${opacity}`;
    return this.mat(key, () => {
      const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide });
      if (opacity < 1) {
        m.transparent = true;
        m.opacity = opacity;
        m.depthWrite = false;
      }
      return m;
    });
  }

  private clearRoot(): void {
    this.root.clear();
    this.ownedGeoms.forEach((g) => g.dispose());
    this.ownedGeoms = [];
    this.pickables = [];
    this.furnitureMeshes.clear();
    this.labels.forEach((l) => l.el.remove());
    this.labels = [];
  }

  // ───────────── 장면 구성 (원본 데이터 → 메시) ─────────────
  rebuild(): void {
    const p = this.store.project;
    const st = p.settings;
    const sel = this.store.selection;
    const focusId = this.store.ui.focusRoomId;
    const focusRoom = focusId ? p.rooms.find((r) => r.id === focusId) ?? null : null;
    const focusWalls = focusRoom ? roomWallIds(p, focusRoom) : null;
    const focusPoly = focusRoom ? roomPolygon(p, focusRoom) : null;
    this.clearRoot();
    const vmap = new Map(p.vertices.map((v) => [v.id, v]));

    const pts = p.vertices.length ? p.vertices : [{ x: 0, y: 0 }];
    const b = bbox(pts);
    this.center.set(((b.minX + b.maxX) / 2) * MM, 0, ((b.minY + b.maxY) / 2) * MM);
    this.extent = Math.max(b.maxX - b.minX, b.maxY - b.minY, 3000) * MM;

    // 바닥 / 천장
    for (const r of p.rooms) {
      const poly = roomPolygon(p, r, vmap);
      if (poly.length < 3) continue;
      const shape = new THREE.Shape(poly.map((q) => new THREE.Vector2(q.x * MM, q.y * MM)));
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(Math.PI / 2); // (x, y) → (x, 0, y)
      this.ownedGeoms.push(geo);
      const dim = focusRoom && focusRoom.id !== r.id;
      const selected = sel?.kind === 'room' && sel.id === r.id;
      const floor = new THREE.Mesh(
        geo,
        selected
          ? this.lambert(0x6fa8dc)
          : this.mat(`floor:${r.type}:${dim}`, () => {
              const m = new THREE.MeshLambertMaterial({ color: ROOM_COLORS[r.type], side: THREE.DoubleSide });
              if (dim) {
                m.transparent = true;
                m.opacity = 0.25;
              }
              return m;
            }),
      );
      floor.userData = { kind: 'room', id: r.id };
      this.root.add(floor);
      this.pickables.push(floor);
      if (st.showCeiling && !dim) {
        const ceil = new THREE.Mesh(
          geo,
          this.mat('ceil', () => new THREE.MeshLambertMaterial({ color: 0xf4f4f4, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })),
        );
        ceil.position.y = r.ceilingHeight.value * MM;
        this.root.add(ceil);
      }
    }

    // 벽 (개구부를 피해 상자 조각으로 구성)
    if (st.showWalls) {
      for (const w of p.walls) {
        if (w.kind === 'virtual') continue;
        const g = wallGeom(p, w, vmap);
        if (g.length < 1) continue;
        const realH = w.height.value;
        const H = st.wallDisplayHeight != null ? Math.min(st.wallDisplayHeight, realH) : realH;
        const t = Math.max(w.thickness.value, 20);
        const angle = Math.atan2(g.dir.y, g.dir.x);
        const selected = sel?.kind === 'wall' && sel.id === w.id;
        const dim = focusWalls ? !focusWalls.has(w.id) : false;
        const opacity = dim ? 0.08 : st.wallOpacity;
        const material = selected
          ? this.lambert(0x3d85c6, Math.max(opacity, 0.6))
          : this.lambert(w.kind === 'exterior' ? 0xe6e1d8 : 0xf3f0ea, opacity);
        const pieces = wallPieces3D(p, w, H);
        for (const pc of pieces) {
          // 끝 조각은 모서리를 메우기 위해 t/2 연장
          const ext0 = pc.u0 <= 0.5 ? t / 2 : 0;
          const ext1 = pc.u1 >= g.length - 0.5 ? t / 2 : 0;
          const u0 = pc.u0 - ext0;
          const u1 = pc.u1 + ext1;
          const len = u1 - u0;
          const h = pc.z1 - pc.z0;
          if (len <= 0 || h <= 0) continue;
          const mid = (u0 + u1) / 2;
          const cx = g.a.x + g.dir.x * mid;
          const cy = g.a.y + g.dir.y * mid;
          const mesh = new THREE.Mesh(this.box, material);
          mesh.scale.set(len * MM, h * MM, t * MM);
          mesh.position.set(cx * MM, ((pc.z0 + pc.z1) / 2) * MM, cy * MM);
          mesh.rotation.y = -angle;
          mesh.userData = { kind: 'wall', id: w.id };
          this.root.add(mesh);
          if (!dim) this.pickables.push(mesh);
        }
        if (selected) {
          const mid = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
          this.addLabel(`${Math.round(g.length).toLocaleString()} × H${Math.round(realH).toLocaleString()} mm`, mid.x, H + 150, mid.y);
        }
      }
      // 창문 유리
      for (const o of p.openings) {
        if (o.type !== 'window') continue;
        const og = openingGeom(p, o);
        if (!og) continue;
        const w = p.walls.find((x) => x.id === o.wallId);
        if (!w || w.kind === 'virtual') continue;
        const H = st.wallDisplayHeight != null ? Math.min(st.wallDisplayHeight, w.height.value) : w.height.value;
        const z0 = Math.min(o.sill.value, H);
        const z1 = Math.min(o.sill.value + o.height.value, H);
        if (z1 <= z0) continue;
        const mesh = new THREE.Mesh(this.box, this.lambert(0x9ccbe8, 0.35));
        mesh.scale.set(o.width.value * MM, (z1 - z0) * MM, 20 * MM);
        mesh.position.set(((og.start.x + og.end.x) / 2) * MM, ((z0 + z1) / 2) * MM, ((og.start.y + og.end.y) / 2) * MM);
        mesh.rotation.y = -Math.atan2(og.dir.y, og.dir.x);
        mesh.userData = { kind: 'opening', id: o.id };
        this.root.add(mesh);
        this.pickables.push(mesh);
      }
    }

    // 고정 설비
    for (const f of p.fixtures) {
      if (['outlet', 'lan', 'switch'].includes(f.type)) continue;
      const dim = focusPoly ? !insidePoly(f.x, f.y, focusPoly) : false;
      const mesh = new THREE.Mesh(this.box, this.lambert(f.color, dim ? 0.15 : 1));
      mesh.scale.set(f.w * MM, f.h * MM, f.d * MM);
      mesh.position.set(f.x * MM, (f.z + f.h / 2) * MM, f.y * MM);
      mesh.rotation.y = -(f.rotation * Math.PI) / 180;
      mesh.userData = { kind: 'fixture', id: f.id };
      this.root.add(mesh);
      this.pickables.push(mesh);
    }

    // 가구
    if (st.showFurniture) {
      for (const f of activeFurniture(p)) {
        const selected = sel?.kind === 'furniture' && sel.id === f.id;
        const issues = this.validation?.byFurniture.get(f.id) ?? [];
        const bad = issues.some((i) => i.severity === 'error');
        const dim = focusPoly ? !insidePoly(f.x, f.y, focusPoly) : false;
        const color = bad ? 0xe06666 : f.color;
        const mesh = new THREE.Mesh(this.box, this.lambert(color, dim ? 0.15 : 1));
        mesh.scale.set(f.w * MM, f.h * MM, f.d * MM);
        mesh.position.set(f.x * MM, (f.z + f.h / 2) * MM, f.y * MM);
        mesh.rotation.y = -(f.rotation * Math.PI) / 180;
        mesh.userData = { kind: 'furniture', id: f.id };
        const edges = new THREE.LineSegments(
          this.boxEdges,
          this.mat(selected ? 'edge-sel' : bad ? 'edge-bad' : 'edge', () =>
            new THREE.LineBasicMaterial({ color: selected ? 0x1565c0 : bad ? 0xb00020 : 0x444444 }),
          ),
        );
        mesh.add(edges);
        this.root.add(mesh);
        this.pickables.push(mesh);
        this.furnitureMeshes.set(f.id, mesh);
        if (selected) {
          this.addLabel(`${f.name}\n${f.w}×${f.d}×${f.h} mm`, f.x, f.z + f.h + 120, f.y);
        }
      }
    }
    this.requestRender();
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

  // ───────────── 카메라 ─────────────
  setProjection(kind: 'perspective' | 'orthographic'): void {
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
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    if (wasDrag) return;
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

