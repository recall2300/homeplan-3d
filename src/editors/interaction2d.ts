/**
 * 2D 평면도 포인터/터치 조작.
 * - 한 손가락/마우스: 선택, (편집 모드) 가구·꼭짓점 이동, 빈 곳 드래그는 화면 이동
 * - 두 손가락: 확대/축소 + 화면 이동
 * - 휠: 확대/축소 (트랙패드 두 손가락 스크롤은 이동)
 */
import { type Vec2, dist, snapTo } from '../core/geometry';
import { activeFurniture, type Furniture } from '../core/project';
import type { Store } from '../core/store';
import { addWall } from '../models/wall';
import type { Renderer2D } from '../renderers/renderer2d';
import { snapPoint, snapVertex, wallSnapOffset } from './snap';

type DragState =
  | { type: 'none' }
  | { type: 'pan'; last: Vec2 }
  | { type: 'furniture'; id: string; startWorld: Vec2; startPos: Vec2 }
  | { type: 'rotate'; id: string }
  | { type: 'vertex'; id: string }
  | { type: 'pinch'; d0: number; k0: number; mid0: Vec2; world0: Vec2 };

const TAP_PX = 6;

export class Interaction2D {
  private pointers = new Map<number, Vec2>();
  private drag: DragState = { type: 'none' };
  private downAt: Vec2 | null = null;
  private moved = false;
  private downTarget: Element | null = null;
  private wallStart: Vec2 | null = null;
  private disposers: (() => void)[] = [];

  constructor(
    private readonly r: Renderer2D,
    private readonly store: Store,
  ) {
    const el = r.svg;
    const on = <K extends keyof HTMLElementEventMap>(
      t: EventTarget,
      type: K | string,
      fn: (e: never) => void,
      opts?: AddEventListenerOptions,
    ) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };
    on(el, 'pointerdown', (e: PointerEvent) => this.onDown(e));
    on(el, 'pointermove', (e: PointerEvent) => this.onMove(e));
    on(el, 'pointerup', (e: PointerEvent) => this.onUp(e));
    on(el, 'pointercancel', (e: PointerEvent) => this.onUp(e, true));
    on(el, 'wheel', (e: WheelEvent) => this.onWheel(e), { passive: false });
    on(el, 'contextmenu', (e: Event) => e.preventDefault());
  }

  destroy(): void {
    this.disposers.forEach((d) => d());
  }

  /** 도구 변경 시 임시 상태 초기화 */
  resetTool(): void {
    this.wallStart = null;
    this.r.overlay.measure = null;
    this.r.overlay.wallDraft = null;
    this.r.overlay.snapPoint = null;
    this.r.requestRender(false);
  }

  private get u(): number {
    return this.r.u;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const isMouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
    if (e.ctrlKey || isMouseWheel) {
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      this.r.zoomAt(e.clientX, e.clientY, factor);
    } else {
      this.r.panBy(-e.deltaX, -e.deltaY);
    }
  }

  private onDown(e: PointerEvent): void {
    this.r.svg.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // 진행 중이던 드래그 종료 후 핀치 시작
      if (this.drag.type === 'furniture' || this.drag.type === 'vertex' || this.drag.type === 'rotate') this.store.end();
      const [a, b] = [...this.pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.drag = { type: 'pinch', d0: dist(a, b), k0: this.r.view.k, mid0: mid, world0: this.r.screenToWorld(mid.x, mid.y) };
      this.moved = true;
      return;
    }
    if (this.pointers.size > 2) return;

    this.downAt = { x: e.clientX, y: e.clientY };
    this.moved = false;
    this.downTarget = e.target as Element;
    const world = this.r.screenToWorld(e.clientX, e.clientY);
    const ui = this.store.ui;
    const edit = ui.mode === 'edit';

    // 측정/벽 도구는 탭 위치에서 처리 (onUp), 드래그는 이동
    if (ui.tool !== 'select') {
      this.drag = { type: 'pan', last: { x: e.clientX, y: e.clientY } };
      return;
    }

    const handle = this.downTarget.closest('[data-handle]');
    const sel = this.store.selection;
    if (edit && handle && sel?.kind === 'furniture') {
      this.store.begin('가구 회전');
      this.drag = { type: 'rotate', id: sel.id };
      return;
    }
    const hit = this.downTarget.closest('[data-kind]');
    const kind = hit?.getAttribute('data-kind');
    const id = hit?.getAttribute('data-id') ?? '';
    if (edit && kind === 'vertex' && ui.structureEdit) {
      this.store.select({ kind: 'vertex', id });
      this.store.begin('꼭짓점 이동');
      this.drag = { type: 'vertex', id };
      return;
    }
    if (edit && kind === 'furniture') {
      const f = activeFurniture(this.store.project).find((x) => x.id === id);
      if (f && !f.locked) {
        this.store.select({ kind: 'furniture', id });
        this.store.begin('가구 이동');
        this.drag = { type: 'furniture', id, startWorld: world, startPos: { x: f.x, y: f.y } };
        return;
      }
    }
    this.drag = { type: 'pan', last: { x: e.clientX, y: e.clientY } };
  }

  private onMove(e: PointerEvent): void {
    const ui = this.store.ui;
    if (!this.pointers.has(e.pointerId)) {
      // 호버: 도구 미리보기
      if (ui.tool !== 'select' && e.pointerType === 'mouse') this.previewTool(e);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.downAt && dist(this.downAt, { x: e.clientX, y: e.clientY }) > TAP_PX) this.moved = true;
    const d = this.drag;
    const world = this.r.screenToWorld(e.clientX, e.clientY);
    const s = this.store.project.settings;

    switch (d.type) {
      case 'pinch': {
        const [a, b] = [...this.pointers.values()];
        if (!a || !b) return;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const k = Math.min(2, Math.max(0.005, (d.k0 * dist(a, b)) / Math.max(1, d.d0)));
        const rect = this.r.svg.getBoundingClientRect();
        this.r.setView({ k, ox: d.world0.x - (mid.x - rect.left) / k, oy: d.world0.y - (mid.y - rect.top) / k });
        return;
      }
      case 'pan': {
        if (!this.moved) return;
        this.r.panBy(e.clientX - d.last.x, e.clientY - d.last.y);
        d.last = { x: e.clientX, y: e.clientY };
        if (ui.tool !== 'select') this.previewTool(e);
        return;
      }
      case 'furniture': {
        if (!this.moved) return;
        const f = this.findFurniture(d.id);
        if (!f) return;
        let x = d.startPos.x + (world.x - d.startWorld.x);
        let y = d.startPos.y + (world.y - d.startWorld.y);
        if (s.snapGrid && !e.altKey) {
          x = snapTo(x, s.snapStep);
          y = snapTo(y, s.snapStep);
        }
        if (s.snapWall && !e.altKey) {
          const off = wallSnapOffset(this.store.project, { ...f, x, y }, 15 * this.u);
          x += off.x;
          y += off.y;
        }
        this.store.live(() => {
          f.x = Math.round(x);
          f.y = Math.round(y);
        });
        return;
      }
      case 'rotate': {
        const f = this.findFurniture(d.id);
        if (!f) return;
        let ang = (Math.atan2(world.y - f.y, world.x - f.x) * 180) / Math.PI + 90;
        ang = ((ang % 360) + 360) % 360;
        if (!e.altKey) ang = snapTo(ang, 15) % 360;
        this.store.live(() => {
          f.rotation = Math.round(ang * 10) / 10;
        });
        return;
      }
      case 'vertex': {
        const step = s.snapGrid && !e.altKey ? s.snapStep : 0;
        const pt = snapVertex(this.store.project, d.id, world, step, 10 * this.u);
        this.store.live((p) => {
          const v = p.vertices.find((x) => x.id === d.id);
          if (v) {
            v.x = pt.x;
            v.y = pt.y;
          }
        });
        return;
      }
    }
  }

  private onUp(e: PointerEvent, cancel = false): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    if (d.type === 'pinch') {
      if (this.pointers.size === 0) this.drag = { type: 'none' };
      else {
        const [rest] = [...this.pointers.values()];
        this.drag = { type: 'pan', last: rest };
      }
      return;
    }
    if (d.type === 'furniture' || d.type === 'rotate' || d.type === 'vertex') this.store.end();
    const tap = !this.moved && !cancel;
    this.drag = { type: 'none' };
    if (tap) this.onTap(e);
  }

  private onTap(e: PointerEvent): void {
    const ui = this.store.ui;
    const world = this.r.screenToWorld(e.clientX, e.clientY);
    const p = this.store.project;
    const step = p.settings.snapGrid ? p.settings.snapStep : 0;
    if (ui.tool === 'measure') {
      const sp = snapPoint(p, world, step, 12 * this.u).pt;
      const m = this.r.overlay.measure;
      if (!m || m.b) this.r.overlay.measure = { a: sp, b: null };
      else m.b = sp;
      this.r.requestRender(false);
      return;
    }
    if (ui.tool === 'wall') {
      const sp = snapPoint(p, world, step, 12 * this.u).pt;
      if (!this.wallStart) {
        this.wallStart = sp;
        this.r.overlay.wallDraft = { a: sp, b: sp };
      } else {
        const a = this.wallStart;
        this.store.commit('벽 추가', (proj) => {
          addWall(proj, a, sp, { thickness: 100, height: proj.defaultCeilingHeight.value, kind: 'interior' }, 12 * this.u);
        });
        // 연속 그리기: 끝점에서 다음 벽 시작
        this.wallStart = sp;
        this.r.overlay.wallDraft = { a: sp, b: sp };
      }
      this.r.requestRender(true);
      return;
    }
    const hit = (this.downTarget ?? (e.target as Element)).closest('[data-kind]');
    if (!hit) {
      this.store.select(null);
      return;
    }
    const kind = hit.getAttribute('data-kind') as 'wall' | 'room' | 'opening' | 'fixture' | 'furniture' | 'vertex';
    const id = hit.getAttribute('data-id')!;
    this.store.select({ kind, id });
  }

  private previewTool(e: PointerEvent): void {
    const p = this.store.project;
    const world = this.r.screenToWorld(e.clientX, e.clientY);
    const step = p.settings.snapGrid ? p.settings.snapStep : 0;
    const sn = snapPoint(p, world, step, 12 * this.u);
    this.r.overlay.snapPoint = sn.snapped ? sn.pt : null;
    if (this.store.ui.tool === 'measure') {
      const m = this.r.overlay.measure;
      if (m && !m.b) {
        this.r.overlay.measure = { a: m.a, b: null };
        // 미리보기 선
        this.r.overlay.wallDraft = null;
      }
    }
    if (this.store.ui.tool === 'wall' && this.wallStart) {
      this.r.overlay.wallDraft = { a: this.wallStart, b: sn.pt };
    }
    this.r.requestRender(false);
  }

  private findFurniture(id: string): Furniture | undefined {
    return activeFurniture(this.store.project).find((x) => x.id === id);
  }
}
