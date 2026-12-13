/**
 * SVG 기반 2D 평면도 렌더러. 좌표 단위는 mm (viewBox로 확대/축소).
 * 원본 프로젝트 데이터만 읽는다.
 */
import {
  type Vec2,
  add,
  bbox,
  m2ToPyeong,
  normAngle,
  rad2deg,
  scale,
  sub,
  thickSegment,
} from '../core/geometry';
import { activeFurniture, type MeasureStatus } from '../core/project';
import type { Store } from '../core/store';
import { fixtureCorners, furnitureCorners } from '../models/furniture';
import { doorSwing, openingGeom } from '../models/opening';
import { roomAreaM2, roomCentroid, roomPolygon, roomSize, roomWallIds } from '../models/room';
import { wallGeom, wallSolidRanges } from '../models/wall';
import { clear, s } from '../ui/dom';
import { nearestDistances, type ValidationResult } from '../validation/placement';

export interface View2D {
  ox: number; // 화면 왼쪽 위의 월드 좌표(mm)
  oy: number;
  k: number; // px per mm
}

export interface Overlay2D {
  measure: { a: Vec2; b: Vec2 | null } | null;
  wallDraft: { a: Vec2; b: Vec2 } | null;
  snapPoint: Vec2 | null;
}

const fmt = (n: number) => Math.round(n).toLocaleString('ko-KR');

export class Renderer2D {
  readonly svg: SVGSVGElement;
  view: View2D = { ox: -1000, oy: -1000, k: 0.05 };
  overlay: Overlay2D = { measure: null, wallDraft: null, snapPoint: null };
  validation: ValidationResult | null = null;
  private gImage: SVGGElement;
  private gGrid: SVGGElement;
  private gRooms: SVGGElement;
  private gWalls: SVGGElement;
  private gOpenings: SVGGElement;
  private gFixtures: SVGGElement;
  private gFurniture: SVGGElement;
  private gLabels: SVGGElement;
  private gTools: SVGGElement;
  private width = 1;
  private height = 1;
  private raf = 0;
  private dirtyContent = true;
  private lastLod = NaN;
  private zoomAnim = 0;
  /** 오른쪽에 떠 있는 속성 카드 폭(px): 전체 보기·선택 표시 때 가려지지 않게 */
  insetRight = 0;
  /** 사용자가 화면을 직접 이동/확대했는지 (아니면 크기 변경 시 자동 맞춤) */
  private userMoved = false;
  private ro: ResizeObserver;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: Store,
  ) {
    this.svg = s('svg', { class: 'plan2d', role: 'img', 'aria-label': '2D 평면도' });
    this.gImage = s('g', { class: 'l-image' });
    this.gGrid = s('g', { class: 'l-grid' });
    this.gRooms = s('g', { class: 'l-rooms' });
    this.gWalls = s('g', { class: 'l-walls' });
    this.gOpenings = s('g', { class: 'l-openings' });
    this.gFixtures = s('g', { class: 'l-fixtures' });
    this.gFurniture = s('g', { class: 'l-furniture' });
    this.gLabels = s('g', { class: 'l-labels' });
    this.gTools = s('g', { class: 'l-tools' });
    this.svg.append(
      this.gGrid,
      this.gRooms,
      this.gImage, // 원본 평면도 오버레이: 방 채우기 위, 벽 아래
      this.gWalls,
      this.gOpenings,
      this.gFixtures,
      this.gFurniture,
      this.gLabels,
      this.gTools,
    );
    container.append(this.svg);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
  }

  destroy(): void {
    this.ro.disconnect();
    cancelAnimationFrame(this.raf);
    this.svg.remove();
  }

  private resize(): void {
    const r = this.container.getBoundingClientRect();
    const first = this.width <= 1;
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    if (first || !this.userMoved) this.fit();
    else this.requestRender(false);
  }

  get userMovedView(): boolean {
    return this.userMoved;
  }

  /** 화면 1px 당 mm */
  get u(): number {
    return 1 / this.view.k;
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const r = this.svg.getBoundingClientRect();
    return { x: this.view.ox + (clientX - r.left) / this.view.k, y: this.view.oy + (clientY - r.top) / this.view.k };
  }

  zoomAt(clientX: number, clientY: number, factor: number, animate = false): void {
    cancelAnimationFrame(this.zoomAnim);
    const before = this.screenToWorld(clientX, clientY);
    const r = this.svg.getBoundingClientRect();
    const k0 = this.view.k;
    const k1 = Math.min(2, Math.max(0.005, k0 * factor));
    const apply = (k: number) => {
      this.view = { k, ox: before.x - (clientX - r.left) / k, oy: before.y - (clientY - r.top) / k };
      this.requestRender(false);
    };
    this.userMoved = true;
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply(k1);
    const t0 = performance.now();
    const step = (t: number) => {
      const e = Math.min(1, (t - t0) / 160);
      const ease = 1 - (1 - e) ** 3;
      apply(k0 * Math.pow(k1 / k0, ease));
      if (e < 1) this.zoomAnim = requestAnimationFrame(step);
    };
    this.zoomAnim = requestAnimationFrame(step);
  }

  panBy(dxPx: number, dyPx: number): void {
    this.view.ox -= dxPx / this.view.k;
    this.view.oy -= dyPx / this.view.k;
    this.userMoved = true;
    this.requestRender(false);
  }

  /** 전체 평면도 보기 */
  /** 점이 화면 위쪽 보이는 영역(하단 시트 제외)에 오도록 이동 */
  ensureVisible(pt: Vec2, bottomInsetPx: number): void {
    const sx = (pt.x - this.view.ox) * this.view.k;
    const sy = (pt.y - this.view.oy) * this.view.k;
    const visibleH = this.height - bottomInsetPx;
    const visibleW = this.width - this.insetRight;
    if (sy > 70 && sy < visibleH - 30 && sx > 20 && sx < visibleW - 20) return;
    this.view.ox = pt.x - visibleW / 2 / this.view.k;
    this.view.oy = pt.y - Math.max(120, visibleH / 2) / this.view.k;
    this.userMoved = true;
    this.requestRender(false);
  }

  /** 핀치 등 외부에서 view를 직접 바꿀 때 */
  setView(v: View2D): void {
    this.view = v;
    this.userMoved = true;
    this.requestRender(false);
  }

  fit(): void {
    this.userMoved = false;
    const p = this.store.project;
    const pts = p.vertices.length ? p.vertices : [{ x: 0, y: 0 }, { x: 10000, y: 8000 }];
    const b = bbox(pts);
    const pad = this.width < 600 ? 250 : 700;
    const w = b.maxX - b.minX + pad * 2;
    const hh = b.maxY - b.minY + pad * 2;
    // 오른쪽 속성 카드가 크게 가리면 그만큼 비켜서 맞춤
    const visW = this.width - this.insetRight > this.width * 0.5 ? this.width - this.insetRight : this.width;
    const k = Math.min(visW / w, this.height / hh);
    this.view = {
      k,
      ox: b.minX - pad - (visW / k - w) / 2,
      oy: b.minY - pad - (this.height / k - hh) / 2,
    };
    this.requestRender(false);
  }

  /** 특정 영역으로 확대 */
  fitBox(minX: number, minY: number, maxX: number, maxY: number): void {
    const pad = 600;
    const w = maxX - minX + pad * 2;
    const hh = maxY - minY + pad * 2;
    const visW = Math.max(this.width * 0.5, this.width - this.insetRight);
    const k = Math.min(visW / w, this.height / hh, 0.4);
    this.userMoved = true;
    this.view = { k, ox: minX - pad - (visW / k - w) / 2, oy: minY - pad - (this.height / k - hh) / 2 };
    this.requestRender(false);
  }

  /** content=true 면 데이터 레이어도 다시 그림 */
  requestRender(content = true): void {
    if (content) this.dirtyContent = true;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  renderNow(): void {
    const { ox, oy, k } = this.view;
    this.svg.setAttribute('viewBox', `${ox} ${oy} ${this.width / k} ${this.height / k}`);
    this.svg.style.setProperty('--u', String(this.u));
    // 확대 배율 단계(LOD)가 바뀔 때만 데이터 레이어를 다시 그림 (라벨 크기는 CSS 변수로 자동)
    const lod = Math.round(Math.log(k) / Math.log(1.15));
    if (lod !== this.lastLod) {
      this.dirtyContent = true;
      this.lastLod = lod;
    }
    this.renderGrid();
    if (this.dirtyContent) {
      this.renderContent();
      this.dirtyContent = false;
    }
    this.renderTools();
  }

  // ───────────── 격자 ─────────────
  private renderGrid(): void {
    clear(this.gGrid);
    const p = this.store.project;
    if (!p.settings.showGrid) return;
    let step = p.settings.gridSize;
    // 너무 촘촘하면 간격 확대 (화면에서 최소 18px)
    while (step * this.view.k < 18) step *= 2;
    const x0 = Math.floor(this.view.ox / step) * step;
    const y0 = Math.floor(this.view.oy / step) * step;
    const x1 = this.view.ox + this.width / this.view.k;
    const y1 = this.view.oy + this.height / this.view.k;
    let d = '';
    let dMajor = '';
    for (let x = x0; x <= x1; x += step) {
      const seg = `M${x} ${y0}V${y1}`;
      if (Math.round(x) % 1000 === 0) dMajor += seg;
      else d += seg;
    }
    for (let y = y0; y <= y1; y += step) {
      const seg = `M${x0} ${y}H${x1}`;
      if (Math.round(y) % 1000 === 0) dMajor += seg;
      else d += seg;
    }
    this.gGrid.append(s('path', { d, class: 'grid-minor' }), s('path', { d: dMajor, class: 'grid-major' }));
  }

  // ───────────── 데이터 레이어 ─────────────
  private renderContent(): void {
    const p = this.store.project;
    const sel = this.store.selection;
    const vmap = new Map(p.vertices.map((x) => [x.id, x]));
    for (const g of [this.gImage, this.gRooms, this.gWalls, this.gOpenings, this.gFixtures, this.gFurniture, this.gLabels]) {
      clear(g);
    }

    // 참조 이미지
    const img = p.referenceImage;
    if (img && img.visible) {
      this.gImage.append(
        s('image', {
          href: img.src,
          x: img.x,
          y: img.y,
          width: img.width,
          height: img.height,
          opacity: img.opacity,
          preserveAspectRatio: 'none',
        }),
      );
    }

    // 방
    const focus = this.store.ui.focusRoomId;
    for (const r of p.rooms) {
      const poly = roomPolygon(p, r, vmap);
      if (poly.length < 3) continue;
      const selected = sel?.kind === 'room' && sel.id === r.id;
      this.gRooms.append(
        s('polygon', {
          points: poly.map((q) => `${q.x},${q.y}`).join(' '),
          class: `room rt-${r.type}${selected ? ' selected' : ''}${focus && focus !== r.id ? ' dim' : ''}`,
          'data-kind': 'room',
          'data-id': r.id,
        }),
      );
      const c = roomCentroid(p, r);
      const area = roomAreaM2(p, r);
      const size = roomSize(p, r);
      const scrW = (size.maxX - size.minX) * this.view.k;
      const scrH = (size.maxY - size.minY) * this.view.k;
      if (scrW < 30 || scrH < 16) continue;
      // 평소: 이름 + 면적, 선택 시: 내부 치수 추가 (라벨 겹침 방지)
      const showArea = p.settings.showDimensions && scrW > 70 && scrH > 40;
      const t = s('text', { x: c.x, y: c.y, class: `room-label${scrW < 80 ? ' small' : ''}` });
      // 평면도에서는 '(추정)' 표기를 생략 (목록/정보 카드에는 표시)
      const label = r.name.replace(/\s*\(추정\)\s*/g, '');
      t.append(s('tspan', { x: c.x, dy: showArea ? (selected ? '-0.9em' : '-0.35em') : '0.35em', class: 'room-name' }, label));
      if (showArea) {
        t.append(
          s('tspan', { x: c.x, dy: '1.3em', class: 'room-sub' }, `${area.toFixed(1)}㎡ · ${m2ToPyeong(area).toFixed(1)}평`),
        );
      }
      if (showArea && selected) {
        t.append(
          s(
            'tspan',
            { x: c.x, dy: '1.2em', class: `room-sub st-${dimStatus(r.innerWidth.status, r.innerDepth.status)}` },
            `${fmt(size.innerWidth)} × ${fmt(size.innerDepth)}`,
          ),
        );
      }
      this.gLabels.append(t);
    }

    // 벽 (치수 라벨은 선택한 벽/방의 벽만, 또는 '모든 벽 치수' 설정 시)
    const selRoom = sel?.kind === 'room' ? p.rooms.find((x) => x.id === sel.id) : undefined;
    const labelWalls = selRoom ? roomWallIds(p, selRoom) : new Set<string>();
    if (sel?.kind === 'wall') labelWalls.add(sel.id);
    for (const w of p.walls) {
      const g = wallGeom(p, w, vmap);
      const selected = sel?.kind === 'wall' && sel.id === w.id;
      if (w.kind === 'virtual') {
        this.gWalls.append(
          s('line', {
            x1: g.a.x, y1: g.a.y, x2: g.b.x, y2: g.b.y,
            class: `wall-virtual${selected ? ' selected' : ''}`,
            'data-kind': 'wall', 'data-id': w.id,
          }),
        );
        // 선택 쉽게: 두꺼운 투명 히트 영역
        this.gWalls.append(
          s('line', { x1: g.a.x, y1: g.a.y, x2: g.b.x, y2: g.b.y, class: 'hit-line', 'data-kind': 'wall', 'data-id': w.id }),
        );
        continue;
      }
      const t = w.thickness.value;
      const ranges = wallSolidRanges(p, w);
      for (const [u0, u1] of ranges) {
        const ext0 = u0 <= 0.5 ? t / 2 : 0;
        const ext1 = u1 >= g.length - 0.5 ? t / 2 : 0;
        const a = add(g.a, scale(g.dir, u0 - ext0));
        const b = add(g.a, scale(g.dir, u1 + ext1));
        const poly = thickSegment(a, b, Math.max(t, 20));
        this.gWalls.append(
          s('polygon', {
            points: poly.map((q) => `${q.x},${q.y}`).join(' '),
            class: `wall wk-${w.kind}${selected ? ' selected' : ''}`,
            'data-kind': 'wall',
            'data-id': w.id,
          }),
        );
      }
      if (p.settings.showDimensions && (p.settings.showAllWallDims || labelWalls.has(w.id)) && g.length * this.view.k > 40) {
        this.wallLabel(g.a, g.b, g.normal, t, g.length, w.length.status, w.id);
      }
    }

    // 개구부
    for (const o of p.openings) {
      const og = openingGeom(p, o);
      if (!og) continue;
      const selected = sel?.kind === 'opening' && sel.id === o.id;
      const grp = s('g', {
        class: `opening ot-${o.type}${selected ? ' selected' : ''}`,
        'data-kind': 'opening',
        'data-id': o.id,
      });
      const t = Math.max(og.thickness, 60);
      const hitPoly = thickSegment(og.start, og.end, t);
      grp.append(s('polygon', { points: hitPoly.map((q) => `${q.x},${q.y}`).join(' '), class: 'opening-fill' }));
      if (o.type === 'window') {
        const n = scale(og.normal, t / 6);
        grp.append(
          s('line', { x1: og.start.x + n.x, y1: og.start.y + n.y, x2: og.end.x + n.x, y2: og.end.y + n.y, class: 'glass' }),
          s('line', { x1: og.start.x - n.x, y1: og.start.y - n.y, x2: og.end.x - n.x, y2: og.end.y - n.y, class: 'glass' }),
        );
      } else if (o.type === 'door') {
        const sw = doorSwing(p, o);
        if (sw) {
          const large = 0;
          const sweepFlag = sw.sweep > 0 ? 1 : 0;
          grp.append(
            s('line', { x1: sw.hinge.x, y1: sw.hinge.y, x2: sw.open.x, y2: sw.open.y, class: 'door-leaf' }),
            s('path', {
              d: `M${sw.closed.x} ${sw.closed.y} A${sw.radius} ${sw.radius} 0 ${large} ${sweepFlag} ${sw.open.x} ${sw.open.y}`,
              class: 'door-arc',
            }),
          );
        }
      } else if (o.type === 'sliding') {
        const n = scale(og.normal, t / 5);
        const mid = add(og.start, scale(sub(og.end, og.start), 0.55));
        const mid2 = add(og.start, scale(sub(og.end, og.start), 0.45));
        grp.append(
          s('line', { x1: og.start.x + n.x, y1: og.start.y + n.y, x2: mid.x + n.x, y2: mid.y + n.y, class: 'door-leaf' }),
          s('line', { x1: mid2.x - n.x, y1: mid2.y - n.y, x2: og.end.x - n.x, y2: og.end.y - n.y, class: 'door-leaf' }),
        );
      }
      this.gOpenings.append(grp);
    }

    // 고정 설비
    for (const f of p.fixtures) {
      const selected = sel?.kind === 'fixture' && sel.id === f.id;
      const small = ['outlet', 'lan', 'switch'].includes(f.type);
      const grp = s('g', {
        class: `fixture ft-${f.type}${selected ? ' selected' : ''}`,
        'data-kind': 'fixture',
        'data-id': f.id,
        transform: `translate(${f.x} ${f.y}) rotate(${f.rotation})`,
      });
      if (small) {
        // 콘센트·스위치: 작은 점. 확대했을 때만 기호 표시 (멀리서는 도면을 가리지 않게)
        const near = this.view.k >= 0.11 || selected;
        const r = (near ? 7 : 3.2) * this.u;
        grp.removeAttribute('transform');
        grp.setAttribute('transform', `translate(${f.x} ${f.y})`);
        grp.append(s('circle', { cx: 0, cy: 0, r: Math.max(r, 10 * this.u), class: 'fixture-hit' }));
        grp.append(s('circle', { cx: 0, cy: 0, r, class: 'fixture-dot' }));
        if (near) grp.append(s('text', { x: 0, y: 0, class: 'fixture-sym' }, f.type === 'outlet' ? '⏚' : f.type === 'lan' ? 'L' : 'S'));
      } else {
        grp.append(s('rect', { x: -f.w / 2, y: -f.d / 2, width: f.w, height: f.d, class: 'fixture-box', fill: f.color }));
        if (f.type === 'pipe' || f.type === 'column') {
          grp.append(
            s('path', { d: `M${-f.w / 2} ${-f.d / 2}L${f.w / 2} ${f.d / 2}M${f.w / 2} ${-f.d / 2}L${-f.w / 2} ${f.d / 2}`, class: 'fixture-x' }),
          );
        }
      }
      this.gFixtures.append(grp);
    }

    // 가구
    if (p.settings.showFurniture) {
      const sorted = [...activeFurniture(p)].sort((a, b) => a.z - b.z);
      for (const f of sorted) {
        const selected = sel?.kind === 'furniture' && sel.id === f.id;
        const issues = this.validation?.byFurniture.get(f.id) ?? [];
        const level = issues.some((i) => i.severity === 'error') ? ' bad' : issues.length ? ' warn' : '';
        const grp = s('g', {
          class: `furniture${selected ? ' selected' : ''}${level}${f.locked ? ' locked' : ''}`,
          'data-kind': 'furniture',
          'data-id': f.id,
          transform: `translate(${f.x} ${f.y}) rotate(${f.rotation})`,
        });
        grp.append(
          s('rect', { x: -f.w / 2, y: -f.d / 2, width: f.w, height: f.d, rx: Math.min(40, f.w / 10), class: 'furn-box', fill: f.color }),
          // 앞쪽 표시 (로컬 +y 방향)
          s('line', { x1: -f.w / 2 + f.w * 0.2, y1: f.d / 2, x2: f.w / 2 - f.w * 0.2, y2: f.d / 2, class: 'furn-front' }),
        );
        this.gFurniture.append(grp);
        // 라벨은 회전하지 않음
        const maxSide = Math.max(f.w, f.d) * this.view.k;
        if (maxSide < 44 && !selected) continue;
        const lbl = s('text', { x: f.x, y: f.y, class: 'furn-label' });
        lbl.append(s('tspan', { x: f.x, dy: selected && p.settings.showDimensions ? '-0.2em' : '0.35em' }, f.name));
        if (p.settings.showDimensions && selected) {
          lbl.append(s('tspan', { x: f.x, dy: '1.2em', class: 'furn-dim' }, `${fmt(f.w)}×${fmt(f.d)}×${fmt(f.h)}`));
        }
        this.gLabels.append(lbl);
      }
    }
  }

  private wallLabel(a: Vec2, b: Vec2, normal: Vec2, t: number, length: number, status: MeasureStatus, id: string): void {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const off = t / 2 + 14 * this.u;
    const pos = add(mid, scale(normal, off));
    let ang = normAngle(rad2deg(Math.atan2(b.y - a.y, b.x - a.x)));
    if (ang > 90 && ang <= 270) ang -= 180;
    this.gLabels.append(
      s(
        'text',
        {
          x: pos.x,
          y: pos.y,
          transform: `rotate(${ang} ${pos.x} ${pos.y})`,
          class: `wall-label st-${status}`,
          'data-wall': id,
        },
        `${fmt(length)}${status === 'measured' ? '' : status === 'estimated' ? '*' : '?'}`,
      ),
    );
  }

  // ───────────── 선택 핸들/측정 등 (확대 배율 의존) ─────────────
  private renderTools(): void {
    clear(this.gTools);
    const p = this.store.project;
    const sel = this.store.selection;
    const u = this.u;
    const ui = this.store.ui;

    if (sel?.kind === 'furniture' && p.settings.showFurniture) {
      const f = activeFurniture(p).find((x) => x.id === sel.id);
      if (f) {
        const corners = furnitureCorners(f);
        this.gTools.append(
          s('polygon', { points: corners.map((q) => `${q.x},${q.y}`).join(' '), class: 'sel-outline' }),
        );
        // 거리 표시
        const d = nearestDistances(p, f);
        for (const info of [d.wall, d.furniture]) {
          if (!info || info.dist > 5000) continue;
          this.distLine(info.p, info.q, info.dist, info.targetName);
        }
        if (ui.mode === 'edit' && !f.locked) {
          const top = add({ x: f.x, y: f.y }, rotateVec({ x: 0, y: -f.d / 2 - 36 * u }, f.rotation));
          const edge = add({ x: f.x, y: f.y }, rotateVec({ x: 0, y: -f.d / 2 }, f.rotation));
          this.gTools.append(
            s('line', { x1: edge.x, y1: edge.y, x2: top.x, y2: top.y, class: 'handle-stem' }),
            s('circle', { cx: top.x, cy: top.y, r: 11 * u, class: 'handle rotate-handle', 'data-handle': 'rotate' }),
          );
        }
      }
    }

    if (sel?.kind === 'fixture') {
      const f = p.fixtures.find((x) => x.id === sel.id);
      if (f) {
        this.gTools.append(
          s('polygon', { points: fixtureCorners(f).map((q) => `${q.x},${q.y}`).join(' '), class: 'sel-outline' }),
        );
      }
    }

    // 꼭짓점 핸들 (구조 편집 모드)
    if (ui.mode === 'edit' && ui.structureEdit) {
      const ids = new Set<string>();
      if (sel?.kind === 'wall') {
        const w = p.walls.find((x) => x.id === sel.id);
        if (w) {
          ids.add(w.a);
          ids.add(w.b);
        }
      } else if (sel?.kind === 'room') {
        p.rooms.find((x) => x.id === sel.id)?.vertexIds.forEach((id) => ids.add(id));
      } else if (sel?.kind === 'vertex') {
        ids.add(sel.id);
      } else {
        p.vertices.forEach((v) => ids.add(v.id));
      }
      for (const v of p.vertices) {
        if (!ids.has(v.id)) continue;
        const active = sel?.kind === 'vertex' && sel.id === v.id;
        this.gTools.append(
          s('circle', {
            cx: v.x,
            cy: v.y,
            r: (active ? 10 : 8) * u,
            class: `handle vertex-handle${active ? ' active' : ''}`,
            'data-kind': 'vertex',
            'data-id': v.id,
          }),
        );
      }
    }

    // 측정
    const ms = this.overlay.measure;
    if (ms) {
      this.gTools.append(s('circle', { cx: ms.a.x, cy: ms.a.y, r: 5 * u, class: 'measure-pt' }));
      if (ms.b) {
        this.gTools.append(s('circle', { cx: ms.b.x, cy: ms.b.y, r: 5 * u, class: 'measure-pt' }));
        const dd = Math.hypot(ms.b.x - ms.a.x, ms.b.y - ms.a.y);
        this.distLine(ms.a, ms.b, dd, '', 'measure-line');
      }
    }
    const wd = this.overlay.wallDraft;
    if (wd) {
      this.gTools.append(s('line', { x1: wd.a.x, y1: wd.a.y, x2: wd.b.x, y2: wd.b.y, class: 'wall-draft' }));
      const dd = Math.hypot(wd.b.x - wd.a.x, wd.b.y - wd.a.y);
      this.distLine(wd.a, wd.b, dd, '', 'measure-line');
    }
    if (this.overlay.snapPoint) {
      const sp = this.overlay.snapPoint;
      this.gTools.append(s('rect', { x: sp.x - 6 * u, y: sp.y - 6 * u, width: 12 * u, height: 12 * u, class: 'snap-pt' }));
    }
  }

  private distLine(a: Vec2, b: Vec2, d: number, target: string, cls = 'dist-line'): void {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.gTools.append(s('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: cls }));
    const txt = `${fmt(d)}mm${target ? ` · ${target}` : ''}`;
    this.gTools.append(s('text', { x: mid.x, y: mid.y, class: 'dist-label' }, txt));
  }
}

function rotateVec(p: Vec2, deg: number): Vec2 {
  const r = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) };
}

function dimStatus(a: MeasureStatus, b: MeasureStatus): MeasureStatus {
  if (a === 'measured' && b === 'measured') return 'measured';
  if (a === 'unmeasured' && b === 'unmeasured') return 'estimated';
  return 'estimated';
}

