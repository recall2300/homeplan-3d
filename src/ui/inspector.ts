/** 오른쪽 속성 패널 (모바일에서는 하단 시트) */
import { analyzeMoves, type Issue } from '../core/constraints';
import { dot } from '../core/geometry';
import {
  activeFurniture,
  FIXTURE_TYPE_LABEL,
  MEASURE_STATUS_LABEL,
  type MeasureStatus,
  type Fixture,
  type Furniture,
  type Opening,
  OPENING_TYPE_LABEL,
  type Project,
  type Room,
  ROOM_TYPE_LABEL,
  type Vertex,
  type Wall,
  WALL_KIND_LABEL,
} from '../core/project';
import type { Store } from '../core/store';
import { isIgnoredPair, stackOn } from '../models/furniture';
import { createOpening, doorClearanceArea } from '../models/opening';
import { roomAreaM2, roomAt, roomSize } from '../models/room';
import {
  applyVertexMoves,
  deleteWall,
  openingsOnWall,
  planWallLength,
  splitWall,
  type StretchMode,
  type VertexMoves,
  wallGeom,
  wallsAtVertex,
} from '../models/wall';
import { m2ToPyeong } from '../core/geometry';
import type { ValidationResult } from '../validation/placement';
import { alertDialog, confirmDialog, impactDialog, toast } from './dialogs';
import { applySolve, type SizeTarget, solveMeasurements } from '../core/measure-solver';
import { userMeasuredValue } from '../core/measurements';
import { clear, h, icon, put } from './dom';
import {
  button,
  checkbox,
  colorInput,
  measuredRow,
  numInput,
  fold,
  info,
  row,
  section,
  select,
  statusSelect,
  textArea,
  textInput,
} from './fields';

export interface InspectorCtx {
  store: Store;
  validation(): ValidationResult;
  structureIssues(): Issue[];
  focusRoom(id: string | null): void;
  walkRoom(id: string): void;
  zoomTo(minX: number, minY: number, maxX: number, maxY: number): void;
}

const f0 = (n: number) => Math.round(n).toLocaleString('ko-KR');

/** 벽 이름: 양쪽 방 이름으로 표시 */
export function wallDisplayName(p: Project, w: Wall): string {
  const rooms = p.rooms.filter((r) => {
    const ids = r.vertexIds;
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      const b = ids[(i + 1) % ids.length];
      if ((a === w.a && b === w.b) || (a === w.b && b === w.a)) return true;
    }
    return false;
  });
  const g = wallGeom(p, w);
  const dir = Math.abs(g.dir.x) > Math.abs(g.dir.y) ? '가로' : '세로';
  if (rooms.length === 0) return `${WALL_KIND_LABEL[w.kind]} (${dir})`;
  return `${rooms.map((r) => r.name).join(' | ')} ${dir}벽`;
}

export class Inspector {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private title: HTMLElement;
  // 벽 길이 편집 옵션 (선택 간 유지)
  private stretchMode: StretchMode = 'stretch';
  private anchor: 'a' | 'b' = 'a';

  constructor(private readonly ctx: InspectorCtx) {
    this.title = h('div', { class: 'insp-title' });
    this.body = h('div', { class: 'insp-body' });
    const closeBtn = button(icon('close'), () => {
      ctx.store.select(null);
      ctx.store.setUI({ sheetOpen: false });
    }, { class: 'icon-btn insp-close', title: '닫기' });
    const grip = h('div', { class: 'sheet-grip', onclick: () => this.toggleExpand() });
    this.el = h('aside', { class: 'inspector', 'aria-label': '속성' }, grip, h('div', { class: 'insp-head' }, this.title, closeBtn), this.body);
  }

  private toggleExpand(): void {
    this.el.classList.toggle('expanded');
  }

  render(): void {
    const { store } = this.ctx;
    const p = store.project;
    const sel = store.selection;
    clear(this.body);
    this.el.classList.toggle('view-mode', store.ui.mode === 'view');
    if (store.ui.mode === 'view') {
      this.renderSummary(p);
      return;
    }
    if (!sel) {
      this.title.textContent = '프로젝트';
      this.renderProject(p);
      return;
    }
    switch (sel.kind) {
      case 'furniture': {
        const f = activeFurniture(p).find((x) => x.id === sel.id);
        if (f) return this.renderFurniture(p, f);
        break;
      }
      case 'wall': {
        const w = p.walls.find((x) => x.id === sel.id);
        if (w) return this.renderWall(p, w);
        break;
      }
      case 'room': {
        const r = p.rooms.find((x) => x.id === sel.id);
        if (r) return this.renderRoom(p, r);
        break;
      }
      case 'opening': {
        const o = p.openings.find((x) => x.id === sel.id);
        if (o) return this.renderOpening(p, o);
        break;
      }
      case 'fixture': {
        const fx = p.fixtures.find((x) => x.id === sel.id);
        if (fx) return this.renderFixture(fx);
        break;
      }
      case 'vertex': {
        const v = p.vertices.find((x) => x.id === sel.id);
        if (v) return this.renderVertex(p, v);
        break;
      }
    }
    this.title.textContent = '선택 없음';
  }

  // ───────────── 보기 모드: 읽기 전용 정보 카드 ─────────────
  private renderSummary(p: Project): void {
    const store = this.ctx.store;
    const sel = store.selection;
    const editBtn = button(h('span', null, icon('edit', 17), ' 편집하기'), () => store.setUI({ mode: 'edit' }), { class: 'btn' });
    const st = (s: MeasureStatus) => h('span', { class: `st-badge st-${s}` }, MEASURE_STATUS_LABEL[s]);
    const withSt = (text: string, s: MeasureStatus) => h('span', null, text, ' ', st(s));
    if (!sel) {
      this.title.textContent = p.info.name;
      const totalArea = p.rooms.reduce((a, r) => a + roomAreaM2(p, r), 0);
      const furn = activeFurniture(p);
      const val = this.ctx.validation();
      const scSel = select(p.activeScenarioId, p.scenarios.map((s) => [s.id, `${s.name} (가구 ${s.furniture.length}개)`] as [string, string]), (id) =>
        store.commit('시나리오 전환', (pp) => (pp.activeScenarioId = id)),
      );
      put(
        this.body,
        info([
          ['방', `${p.rooms.length}개`],
          ['실내 면적', `약 ${totalArea.toFixed(1)}㎡ (${m2ToPyeong(totalArea).toFixed(1)}평)`],
          ['천장 높이', withSt(`${f0(p.defaultCeilingHeight.value)} mm`, p.defaultCeilingHeight.status)],
          ['가구', `${furn.length}개`],
        ]),
        p.scenarios.length > 1 ? row('배치안', scSel) : null,
        val.issues.length
          ? h('p', { class: 'warn-line' }, `⚠ 가구 배치 경고 ${new Set(val.issues.map((i) => i.message)).size}건 — 목록의 '경고' 탭에서 확인`)
          : null,
        h('div', { class: 'hint-card' },
          h('strong', null, '사용 방법'),
          h('ul', null,
            h('li', null, '방·가구·벽을 누르면 정보를 볼 수 있습니다'),
            h('li', null, '끌어서 화면 이동, 두 손가락(휠)으로 확대'),
            h('li', null, '위의 3D 버튼으로 입체로 보기'),
            h('li', null, '치수를 바꾸거나 가구를 옮기려면 ‘편집’'),
          ),
        ),
        h('p', { class: 'muted small' }, '치수 뒤 * 는 추정값, ? 는 미측정입니다. 실측 전 추정 구조입니다.'),
      );
      return;
    }
    const actions = (...extra: (HTMLElement | null)[]) => h('div', { class: 'btn-row' }, ...extra.filter((x): x is HTMLElement => !!x), editBtn);
    switch (sel.kind) {
      case 'room': {
        const r = p.rooms.find((x) => x.id === sel.id);
        if (!r) break;
        const size = roomSize(p, r);
        const area = roomAreaM2(p, r);
        const inRoom = activeFurniture(p).filter((f) => roomAt(p, { x: f.x, y: f.y })?.id === r.id);
        this.title.textContent = r.name;
        put(
          this.body,
          h('div', { class: 'big-stat' }, h('span', null, `${area.toFixed(1)}㎡`), h('small', null, `${m2ToPyeong(area).toFixed(1)}평`)),
          info([
            ['용도', ROOM_TYPE_LABEL[r.type]],
            ['가로 (내부)', withSt(`${f0(size.innerWidth)} mm`, r.innerWidth.status === 'unmeasured' ? 'estimated' : r.innerWidth.status)],
            ['세로 (내부)', withSt(`${f0(size.innerDepth)} mm`, r.innerDepth.status === 'unmeasured' ? 'estimated' : r.innerDepth.status)],
            ['천장 높이', withSt(`${f0(r.ceilingHeight.value)} mm`, r.ceilingHeight.status)],
            ['우물천장', r.trayCeiling.enabled ? withSt(`${f0(r.trayCeiling.height.value)} mm`, r.trayCeiling.height.status) : null],
            ['가구', inRoom.length ? inRoom.map((f) => f.name).join(', ') : null],
            ['메모', r.memo],
          ]),
          actions(
            button(h('span', null, icon('focus', 17), ' 3D로 보기'), () => this.ctx.focusRoom(r.id), { class: 'btn' }),
            button('🚶 걸어보기', () => this.ctx.walkRoom(r.id), { class: 'btn', title: '이 방에서 사람 눈높이로 집 안을 걸어 봅니다' }),
          ),
        );
        return;
      }
      case 'furniture': {
        const f = activeFurniture(p).find((x) => x.id === sel.id);
        if (!f) break;
        const issues = [...new Set((this.ctx.validation().byFurniture.get(f.id) ?? []).map((i) => i.message))];
        const room = roomAt(p, { x: f.x, y: f.y });
        this.title.textContent = f.name;
        put(
          this.body,
          h('div', { class: 'big-stat' }, h('span', null, `${f0(f.w)} × ${f0(f.d)}`), h('small', null, `높이 ${f0(f.h)} mm`)),
          issues.length ? h('ul', { class: 'issues' }, ...issues.map((m) => h('li', null, m))) : h('p', { class: 'ok' }, '✓ 배치 문제 없음'),
          info([
            ['위치', room?.name ?? null],
            ['바닥에서', f.z ? `${f0(f.z)} mm` : null],
            ['브랜드', f.brand],
            ['제품명', f.product],
            ['가격', f.price ? `${f.price.toLocaleString('ko-KR')}원` : null],
            ['링크', f.url && /^https?:\/\//.test(f.url) ? h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', class: 'link' }, '제품 페이지 열기') : null],
            ['메모', f.memo],
          ]),
          actions(),
        );
        return;
      }
      case 'wall': {
        const w = p.walls.find((x) => x.id === sel.id);
        if (!w) break;
        this.title.textContent = wallDisplayName(p, w);
        put(
          this.body,
          info([
            ['종류', WALL_KIND_LABEL[w.kind]],
            ['길이 (중심선)', withSt(`${f0(wallGeom(p, w).length)} mm`, w.length.status)],
            ['두께', w.kind === 'virtual' ? null : withSt(`${f0(w.thickness.value)} mm`, w.thickness.status)],
            ['높이', w.kind === 'virtual' ? null : withSt(`${f0(w.height.value)} mm`, w.height.status)],
            ['문·창문', `${openingsOnWall(p, w.id).length}개`],
          ]),
          actions(),
        );
        return;
      }
      case 'opening': {
        const o = p.openings.find((x) => x.id === sel.id);
        if (!o) break;
        this.title.textContent = o.name ?? OPENING_TYPE_LABEL[o.type];
        put(
          this.body,
          info([
            ['종류', OPENING_TYPE_LABEL[o.type]],
            ['너비', withSt(`${f0(o.width.value)} mm`, o.width.status)],
            ['높이', withSt(`${f0(o.height.value)} mm`, o.height.status)],
            ['바닥~하단', o.type === 'window' ? withSt(`${f0(o.sill.value)} mm`, o.sill.status) : null],
            ['열림 공간', o.type === 'door' ? `반지름 ${f0(o.width.value)} mm (약 ${doorClearanceArea(o).toFixed(2)}㎡)` : null],
          ]),
          actions(),
        );
        return;
      }
      case 'fixture': {
        const fx = p.fixtures.find((x) => x.id === sel.id);
        if (!fx) break;
        this.title.textContent = fx.name;
        put(
          this.body,
          info([
            ['종류', FIXTURE_TYPE_LABEL[fx.type]],
            ['크기', withSt(`${f0(fx.w)} × ${f0(fx.d)} × ${f0(fx.h)} mm`, fx.status)],
            ['설치 높이', fx.z ? `${f0(fx.z)} mm` : null],
            ['메모', fx.memo],
          ]),
          actions(),
        );
        return;
      }
      case 'vertex':
        break;
    }
    this.title.textContent = '선택';
    this.body.append(actions());
  }

  private commit(label: string, fn: (p: Project) => void): void {
    this.ctx.store.commit(label, fn);
  }

  // ───────────── 프로젝트 ─────────────
  private renderProject(p: Project): void {
    const issues = this.ctx.structureIssues();
    const val = this.ctx.validation();
    const totalArea = p.rooms.reduce((s, r) => s + roomAreaM2(p, r), 0);
    this.body.append(
      section(
        '정보',
        row('이름', textInput(p.info.name, (v) => this.commit('프로젝트 이름', (pp) => (pp.info.name = v || '이름 없음')))),
        row('주소', textInput(p.info.address, (v) => this.commit('주소', (pp) => (pp.info.address = v)))),
        row('메모', textArea(p.info.memo, (v) => this.commit('메모', (pp) => (pp.info.memo = v)))),
        h('p', { class: 'muted' }, `방 ${p.rooms.length}개 · 실내 면적 합계 약 ${totalArea.toFixed(1)}㎡ (${m2ToPyeong(totalArea).toFixed(1)}평, 벽 중심선/두께 반영 추정)`),
      ),
      section(
        '기본 천장 높이',
        measuredRow(
          '천장',
          p.defaultCeilingHeight,
          (v) => this.commit('기본 천장 높이', (pp) => (pp.defaultCeilingHeight.value = v)),
          (s) => this.commit('실측 상태', (pp) => (pp.defaultCeilingHeight.status = s)),
        ),
        button('모든 방·벽에 기본 천장 높이 적용', () =>
          this.commit('천장 높이 일괄 적용', (pp) => {
            for (const r of pp.rooms) if (r.ceilingHeight.status !== 'measured') r.ceilingHeight.value = pp.defaultCeilingHeight.value;
            for (const w of pp.walls) if (w.height.status !== 'measured') w.height.value = pp.defaultCeilingHeight.value;
          }),
        { title: '실측 완료 값은 변경하지 않습니다' }),
      ),
      this.issueSection('구조 경고', issues.map((i) => i.message)),
      this.issueSection('가구 배치 경고', [...new Set(val.issues.map((i) => i.message))]),
      h('p', { class: 'muted small' }, '평면도에서 방·벽·문·가구를 선택하면 치수를 편집할 수 있습니다. 숫자 뒤 * 는 추정값, ? 는 미측정입니다.'),
    );
  }

  private issueSection(title: string, msgs: string[]): HTMLElement {
    return section(
      `${title} (${msgs.length})`,
      msgs.length ? h('ul', { class: 'issues' }, ...msgs.slice(0, 40).map((m) => h('li', null, m))) : h('p', { class: 'ok' }, '문제 없음'),
    );
  }

  // ───────────── 가구 ─────────────
  private renderFurniture(p: Project, f: Furniture): void {
    this.title.textContent = f.name;
    const store = this.ctx.store;
    const upd = (label: string, fn: (x: Furniture) => void) =>
      this.commit(label, (pp) => {
        const t = activeFurniture(pp).find((x) => x.id === f.id);
        if (t) fn(t);
      });
    const issues = this.ctx.validation().byFurniture.get(f.id) ?? [];
    const others = activeFurniture(p).filter((x) => x.id !== f.id);
    const lockDis = f.locked;

    this.body.append(
      h(
        'div',
        { class: 'btn-row' },
        button(h('span', null, icon('rotate', 18), ' 90°'), () => upd('가구 회전', (x) => (x.rotation = (x.rotation + 90) % 360)), { disabled: lockDis, title: '90도 회전 (R)' }),
        button(h('span', null, icon(f.locked ? 'lock' : 'unlock', 18), f.locked ? ' 잠금 해제' : ' 잠금'), () => upd('가구 잠금', (x) => (x.locked = !x.locked))),
        button(h('span', null, icon('trash', 18), ' 삭제'), () => {
          this.commit('가구 삭제', (pp) => {
            const sc = pp.scenarios.find((s) => s.id === pp.activeScenarioId)!;
            sc.furniture = sc.furniture.filter((x) => x.id !== f.id);
            for (const o of sc.furniture) o.ignoreCollisionWith = o.ignoreCollisionWith.filter((id) => id !== f.id);
          });
          store.select(null);
        }, { class: 'btn danger', title: '삭제 (Delete)' }),
      ),
      issues.length
        ? h('ul', { class: 'issues' }, ...[...new Set(issues.map((i) => i.message))].map((m) => h('li', { class: issues.find((i) => i.message === m)?.severity === 'error' ? 'err' : '' }, m)))
        : h('p', { class: 'ok' }, '✓ 배치 문제 없음'),
      section(
        '치수 (mm)',
        row('가로', numInput(f.w, (v) => upd('가구 가로', (x) => (x.w = v)), { unit: 'mm', min: 1, disabled: lockDis })),
        row('세로', numInput(f.d, (v) => upd('가구 세로', (x) => (x.d = v)), { unit: 'mm', min: 1, disabled: lockDis })),
        row('높이', numInput(f.h, (v) => upd('가구 높이', (x) => (x.h = v)), { unit: 'mm', min: 1, disabled: lockDis })),
      ),
      section(
        '위치',
        row('X', numInput(f.x, (v) => upd('가구 X', (x) => (x.x = v)), { unit: 'mm', disabled: lockDis })),
        row('Y', numInput(f.y, (v) => upd('가구 Y', (x) => (x.y = v)), { unit: 'mm', disabled: lockDis })),
        row('Z (바닥에서)', numInput(f.z, (v) => upd('가구 Z', (x) => (x.z = v)), { unit: 'mm', min: 0, disabled: lockDis })),
        row('회전', numInput(f.rotation, (v) => upd('가구 회전', (x) => (x.rotation = ((v % 360) + 360) % 360)), { unit: '°', step: 1, disabled: lockDis })),
        others.length
          ? row(
              '위에 올리기',
              select<string>(
                '',
                [['', '선택…'], ...others.map((o) => [o.id, `${o.name} (상단 ${o.z + o.h}mm)`] as [string, string])],
                (id) => {
                  if (!id) return;
                  this.commit('가구 올려놓기', (pp) => {
                    const list = activeFurniture(pp);
                    const base = list.find((x) => x.id === id);
                    const top = list.find((x) => x.id === f.id);
                    if (base && top) {
                      stackOn(base, top);
                      top.x = base.x;
                      top.y = base.y;
                      top.rotation = base.rotation;
                    }
                  });
                },
              ),
            )
          : null,
      ),
      fold(
        '충돌 검사 예외 (결합 가구)',
        others.length
          ? h(
              'div',
              { class: 'chips' },
              ...others.map((o) =>
                checkbox(isIgnoredPair(f, o), (on) =>
                  this.commit('충돌 예외', (pp) => {
                    const list = activeFurniture(pp);
                    const a = list.find((x) => x.id === f.id)!;
                    const b = list.find((x) => x.id === o.id)!;
                    a.ignoreCollisionWith = a.ignoreCollisionWith.filter((id) => id !== b.id);
                    b.ignoreCollisionWith = b.ignoreCollisionWith.filter((id) => id !== a.id);
                    if (on) a.ignoreCollisionWith.push(b.id);
                  }), o.name),
              ),
            )
          : h('p', { class: 'muted' }, '다른 가구 없음'),
        checkbox(f.clearanceCheck, (v) => upd('동선 검사', (x) => (x.clearanceCheck = v)), '동선 여유 검사 대상'),
      ),
      fold(
        '제품 정보',
        row('이름', textInput(f.name, (v) => upd('가구 이름', (x) => (x.name = v || '가구')))),
        row('색상', colorInput(f.color, (v) => upd('가구 색상', (x) => (x.color = v)))),
        row('브랜드', textInput(f.brand ?? '', (v) => upd('브랜드', (x) => (x.brand = v || undefined)), '선택')),
        row('제품명', textInput(f.product ?? '', (v) => upd('제품명', (x) => (x.product = v || undefined)), '선택')),
        row('가격', numInput(f.price ?? 0, (v) => upd('가격', (x) => (x.price = v || undefined)), { unit: '원', min: 0, step: 1000 })),
        row(
          'URL',
          textInput(f.url ?? '', (v) => upd('URL', (x) => (x.url = v.trim() || undefined)), 'https://'),
          f.url && /^https?:\/\//.test(f.url) ? h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', class: 'link' }, '열기') : '',
        ),
        row('메모', textArea(f.memo ?? '', (v) => upd('메모', (x) => (x.memo = v || undefined)))),
      ),
    );
  }

  // ───────────── 벽 ─────────────
  private renderWall(p: Project, w: Wall): void {
    this.title.textContent = wallDisplayName(p, w);
    const g = wallGeom(p, w);
    const store = this.ctx.store;
    const va = p.vertices.find((x) => x.id === w.a)!;
    const vb = p.vertices.find((x) => x.id === w.b)!;
    const upd = (label: string, fn: (x: Wall) => void) =>
      this.commit(label, (pp) => {
        const t = pp.walls.find((x) => x.id === w.id);
        if (t) fn(t);
      });

    const lengthInput = numInput(g.length, (v) => this.applyWallLength(w, v), { unit: 'mm', min: 10 });
    const ortho = Math.abs(g.a.x - g.b.x) <= 1 || Math.abs(g.a.y - g.b.y) <= 1;
    const ops = openingsOnWall(p, w.id);
    this.body.append(
      section(
        '벽 길이 (중심선)',
        row('길이', lengthInput, statusSelect(w.length.status, (s) => {
          if (s === 'measured' && ortho) {
            this.autoMeasure('실측 상태', { kind: 'wall', id: w.id, value: Math.round(wallGeom(store.project, w).length) }, s);
            return;
          }
          upd('실측 상태', (x) => {
            x.length.status = s;
            x.length.value = Math.round(wallGeom(store.project, x).length);
          });
        })),
        ortho
          ? h('p', { class: 'muted small' }, '길이를 입력하면 바로 도면에 반영됩니다. 다른 ‘실측 완료’ 치수는 그대로 지키고, 차이는 추정 구간이 흡수합니다. 되돌리기: Ctrl+Z / ↶')
          : null,
        ortho ? null : row(
          '변경 방식',
          select<StretchMode>(this.stretchMode, { stretch: '구조 늘이기(직교 유지)', vertex: '끝점만 이동' }, (v) => {
            this.stretchMode = v;
          }),
        ),
        ortho ? null : row(
          '고정할 끝',
          select<'a' | 'b'>(this.anchor, { a: `시작점 고정 (${f0(va.x)}, ${f0(va.y)})`, b: `끝점 고정 (${f0(vb.x)}, ${f0(vb.y)})` }, (v) => {
            this.anchor = v;
          }),
        ),
        ortho ? null : h('p', { class: 'muted small' }, '기울어진 벽은 길이를 입력하면 적용 전에 연결된 벽과 방에 미치는 영향을 보여줍니다.'),
      ),
      section(
        '벽 속성',
        row('종류', select(w.kind, WALL_KIND_LABEL, (v) => upd('벽 종류', (x) => {
          x.kind = v;
          if (v === 'virtual') x.thickness.value = 0;
          else if (x.thickness.value === 0) x.thickness.value = v === 'exterior' ? 200 : 100;
        }))),
        measuredRow('두께', w.thickness, (v) => upd('벽 두께', (x) => (x.thickness.value = v)), (s) => upd('실측 상태', (x) => (x.thickness.status = s))),
        measuredRow('높이', w.height, (v) => upd('벽 높이', (x) => (x.height.value = v)), (s) => upd('실측 상태', (x) => (x.height.status = s))),
        row('메모', textArea(w.memo ?? '', (v) => upd('메모', (x) => (x.memo = v || undefined)))),
      ),
      fold(
        '끝점 좌표 (공유 꼭짓점)',
        this.vertexRow('시작', va),
        this.vertexRow('끝', vb),
        h('p', { class: 'muted small' }, `시작점 연결 벽 ${wallsAtVertex(p, w.a).length}개, 끝점 연결 벽 ${wallsAtVertex(p, w.b).length}개 — 좌표를 바꾸면 연결된 벽·방이 함께 바뀝니다.`),
      ),
      section(
        `문·창문 (${ops.length})`,
        ops.length
          ? h('ul', { class: 'link-list' }, ...ops.map((o) => h('li', null, button(`${o.name ?? OPENING_TYPE_LABEL[o.type]} · ${f0(o.width.value)}mm`, () => store.select({ kind: 'opening', id: o.id }), { class: 'link-btn' }))))
          : null,
        h(
          'div',
          { class: 'btn-row' },
          ...(['door', 'window', 'sliding', 'opening'] as const).map((t) =>
            button(`+ ${OPENING_TYPE_LABEL[t]}`, () => {
              const width = t === 'window' ? 1200 : t === 'sliding' ? 1600 : 900;
              const o = createOpening(w.id, t, Math.max(0, g.length / 2 - width / 2), Math.min(width, g.length));
              this.commit('개구부 추가', (pp) => pp.openings.push(o));
              store.select({ kind: 'opening', id: o.id });
            }, { disabled: w.kind === 'virtual' && t !== 'opening' }),
          ),
        ),
      ),
      fold(
        '구조 편집',
        h(
          'div',
          { class: 'btn-row' },
          button('가운데서 벽 분할', () => {
            let nv: string | null = null;
            this.commit('벽 분할', (pp) => {
              nv = splitWall(pp, w.id, g.length / 2);
            });
            if (nv) store.select({ kind: 'vertex', id: nv });
          }, { title: '돌출부를 만들 때 벽을 나눈 뒤 꼭짓점을 이동하세요' }),
          button('벽 삭제', async () => {
            if (await confirmDialog('벽 삭제', '이 벽과 벽 위의 문·창문을 삭제할까요? 방 경계 꼭짓점은 유지됩니다.', '삭제', true)) {
              this.commit('벽 삭제', (pp) => deleteWall(pp, w.id));
              store.select(null);
            }
          }, { class: 'btn danger' }),
        ),
      ),
    );
  }

  /**
   * 실측값 자동 반영: 입력값과 모든 '실측 완료' 치수를 만족하도록 구조를 바로 조정.
   * 실측끼리 모순되면 입력값을 우선하고 어긋난 항목을 알려 준다 (기록값은 바꾸지 않음).
   */
  private autoMeasure(label: string, target: SizeTarget, status?: MeasureStatus): void {
    const store = this.ctx.store;
    const p = store.project;
    const nameOf = (t: SizeTarget) => {
      if (t.kind === 'wall') {
        const ww = p.walls.find((x) => x.id === t.id);
        return ww ? `${wallDisplayName(p, ww)} 벽 길이` : t.id;
      }
      return `${p.rooms.find((x) => x.id === t.id)?.name ?? t.id} ${t.kind === 'roomW' ? '가로' : '세로'}`;
    };
    const r = solveMeasurements(p, target, nameOf);
    if (!r.ok) {
      alertDialog('실측값을 반영할 수 없습니다', r.error ?? '');
      this.render();
      return;
    }
    const impact = analyzeMoves(p, r.moves);
    store.commit(label, (pp) => applySolve(pp, r, target, status));
    if (r.moves.size) toast(`실측 반영: 벽 ${impact.walls.length}개 · 방 ${impact.rooms.length}개 조정 (되돌리기 Ctrl+Z)`, 4000);
    if (r.conflicts.length) {
      alertDialog(
        '실측값끼리 맞지 않습니다',
        `방금 입력한 값을 우선 반영했습니다. 아래 실측값은 다른 실측값과 함께 맞출 수 없어 도면과 차이가 남습니다 (기록값은 그대로 둠).\n\n` +
          r.conflicts.map((c) => `· ${c.label}: 실측 ${Math.round(c.target).toLocaleString()}mm ↔ 계산 ${Math.round(c.actual).toLocaleString()}mm (차이 ${Math.round(c.target - c.actual).toLocaleString()}mm)`).join('\n') +
          `\n\n줄자로 다시 확인하거나, 틀린 값의 상태를 ‘추정값’으로 바꿔 주세요.`,
      );
    }
  }

  private async applyWallLength(w: Wall, newLength: number): Promise<void> {
    const store = this.ctx.store;
    const p = store.project;
    const g = wallGeom(p, w);
    if (Math.abs(g.a.x - g.b.x) <= 1 || Math.abs(g.a.y - g.b.y) <= 1) {
      this.autoMeasure('벽 길이 변경', { kind: 'wall', id: w.id, value: Math.round(newLength) });
      return;
    }
    const moves = planWallLength(p, w.id, newLength, this.anchor, this.stretchMode);
    await this.applyMovesWithPreview('벽 길이 변경', moves, this.stretchMode === 'stretch', (pp) => {
      const t = pp.walls.find((x) => x.id === w.id);
      if (t && t.length.status === 'measured') t.length.value = Math.round(newLength);
    });
  }

  private async applyMovesWithPreview(label: string, moves: VertexMoves, stretch: boolean, after?: (p: Project) => void): Promise<void> {
    const store = this.ctx.store;
    const p = store.project;
    if (!moves.size) return;
    const impact = analyzeMoves(p, moves);
    const ok = await impactDialog(`${label} — 영향 확인`, impact, (id) => {
      const ww = p.walls.find((x) => x.id === id);
      return ww ? wallDisplayName(p, ww) : id;
    });
    if (!ok) {
      this.render();
      return;
    }
    store.commit(label, (pp) => {
      applyVertexMoves(pp, moves);
      // 같은 영역의 고정 설비도 함께 이동 (벽에 붙은 설비가 따라가도록)
      if (stretch) moveFixturesWithStretch(p, pp, moves);
      after?.(pp);
    });
  }

  private vertexRow(label: string, v: Vertex): HTMLElement {
    const upd = (axis: 'x' | 'y', val: number) =>
      this.commit('꼭짓점 이동', (pp) => {
        const t = pp.vertices.find((x) => x.id === v.id);
        if (t) t[axis] = val;
      });
    return row(label, numInput(v.x, (val) => upd('x', val), { unit: 'X' }), numInput(v.y, (val) => upd('y', val), { unit: 'Y' }));
  }

  // ───────────── 방 ─────────────
  private renderRoom(p: Project, r: Room): void {
    this.title.textContent = r.name;
    const size = roomSize(p, r);
    const area = roomAreaM2(p, r);
    const store = this.ctx.store;
    const upd = (label: string, fn: (x: Room) => void) =>
      this.commit(label, (pp) => {
        const t = pp.rooms.find((x) => x.id === r.id);
        if (t) fn(t);
      });
    const resize = (axis: 'x' | 'y', v: number) =>
      this.autoMeasure(axis === 'x' ? '방 가로 변경' : '방 세로 변경', { kind: axis === 'x' ? 'roomW' : 'roomD', id: r.id, value: Math.round(v) });
    const dimStatus = (axis: 'x' | 'y') => (s: MeasureStatus) => {
      const cur = roomSize(store.project, r);
      if (s === 'measured') {
        this.autoMeasure('실측 상태', { kind: axis === 'x' ? 'roomW' : 'roomD', id: r.id, value: Math.round(axis === 'x' ? cur.innerWidth : cur.innerDepth) }, s);
        return;
      }
      upd('실측 상태', (x) => {
        const m = axis === 'x' ? x.innerWidth : x.innerDepth;
        m.status = s;
        m.value = Math.round(axis === 'x' ? cur.innerWidth : cur.innerDepth);
      });
    };
    this.body.append(
      h(
        'div',
        { class: 'btn-row' },
        button(h('span', null, icon('focus', 18), ' 3D에서 집중'), () => this.ctx.focusRoom(r.id)),
        button('2D 확대', () => this.ctx.zoomTo(size.minX, size.minY, size.maxX, size.maxY)),
      ),
      section(
        '기본',
        row('이름', textInput(r.name, (v) => upd('방 이름', (x) => (x.name = v || '방')))),
        row('용도', select(r.type, ROOM_TYPE_LABEL, (v) => upd('방 용도', (x) => (x.type = v)))),
        h('p', { class: 'muted' }, `바닥 면적(벽면 기준 추정) ${area.toFixed(2)}㎡ · ${m2ToPyeong(area).toFixed(2)}평`),
        measuredRow('실측 면적', r.measuredArea, (v) => upd('실측 면적', (x) => (x.measuredArea.value = v)), (s) => upd('실측 상태', (x) => (x.measuredArea.status = s)), { unit: '㎡', step: 0.01, min: 0 }),
      ),
      section(
        '내부 치수 (벽면~벽면)',
        userMeasuredValue(r.id, 'w') !== null
          ? lockedRow('가로', size.innerWidth)
          : row('가로', numInput(size.innerWidth, (v) => resize('x', v), { unit: 'mm', min: 100 }), statusSelect(r.innerWidth.status, dimStatus('x'))),
        userMeasuredValue(r.id, 'd') !== null
          ? lockedRow('세로', size.innerDepth)
          : row('세로', numInput(size.innerDepth, (v) => resize('y', v), { unit: 'mm', min: 100 }), statusSelect(r.innerDepth.status, dimStatus('y'))),
        h('p', { class: 'muted small' }, '치수를 입력하면 바로 도면에 반영됩니다. 다른 ‘실측 완료’ 치수는 그대로 지키고, 차이는 추정 구간이 흡수합니다.'),
        h('p', { class: 'muted small' }, `중심선 기준 ${f0(size.maxX - size.minX)} × ${f0(size.maxY - size.minY)} mm. 비정형 방은 외곽 사각형 기준이며, 세부 형태는 꼭짓점을 직접 편집하세요.`),
      ),
      section(
        '천장',
        userMeasuredValue(r.id, 'ceiling') !== null
          ? lockedRow('천장 높이', r.ceilingHeight.value)
          : measuredRow('천장 높이', r.ceilingHeight, (v) => upd('천장 높이', (x) => (x.ceilingHeight.value = v)), (s) => upd('실측 상태', (x) => (x.ceilingHeight.status = s))),
        checkbox(r.trayCeiling.enabled, (v) => upd('우물천장', (x) => (x.trayCeiling.enabled = v)), '우물천장 있음'),
        r.trayCeiling.enabled
          ? measuredRow('우물천장 높이', r.trayCeiling.height, (v) => upd('우물천장 높이', (x) => (x.trayCeiling.height.value = v)), (s) => upd('실측 상태', (x) => (x.trayCeiling.height.status = s)))
          : null,
        r.trayCeiling.enabled ? row('가장자리 폭', numInput(r.trayCeiling.inset, (v) => upd('우물천장 폭', (x) => (x.trayCeiling.inset = v)), { unit: 'mm', min: 0 })) : null,
      ),
      fold(
        `꼭짓점 좌표 (${r.vertexIds.length})`,
        ...r.vertexIds.map((id, i) => {
          const v = p.vertices.find((x) => x.id === id);
          return v ? this.vertexRow(`#${i + 1}`, v) : null;
        }).filter((x): x is HTMLElement => !!x),
        h('p', { class: 'muted small' }, '꼭짓점은 인접한 방·벽과 공유됩니다. 구조 편집을 켜면 평면도에서 끌어서 이동할 수 있습니다.'),
      ),
      fold('메모', textArea(r.memo ?? '', (v) => upd('메모', (x) => (x.memo = v || undefined)))),
    );
  }

  // ───────────── 문/창 ─────────────
  private renderOpening(p: Project, o: Opening): void {
    this.title.textContent = o.name ?? OPENING_TYPE_LABEL[o.type];
    const w = p.walls.find((x) => x.id === o.wallId);
    const store = this.ctx.store;
    const upd = (label: string, fn: (x: Opening) => void) =>
      this.commit(label, (pp) => {
        const t = pp.openings.find((x) => x.id === o.id);
        if (t) fn(t);
      });
    const L = w ? wallGeom(p, w).length : 0;
    put(this.body,
      section(
        '기본',
        row('이름', textInput(o.name ?? '', (v) => upd('이름', (x) => (x.name = v || undefined)))),
        row('종류', select(o.type, OPENING_TYPE_LABEL, (v) => upd('종류', (x) => {
          x.type = v;
          if (v === 'window' && x.sill.value === 0) x.sill.value = 900;
          if (v !== 'window') x.sill.value = 0;
        }))),
        w ? row('벽', button(wallDisplayName(p, w), () => store.select({ kind: 'wall', id: w.id }), { class: 'link-btn' })) : null,
      ),
      section(
        '치수',
        measuredRow('너비', o.width, (v) => upd('너비', (x) => (x.width.value = v)), (s) => upd('실측 상태', (x) => (x.width.status = s))),
        measuredRow('높이', o.height, (v) => upd('높이', (x) => (x.height.value = v)), (s) => upd('실측 상태', (x) => (x.height.status = s))),
        o.type === 'window'
          ? measuredRow('바닥~하단', o.sill, (v) => upd('창 하단 높이', (x) => (x.sill.value = v)), (s) => upd('실측 상태', (x) => (x.sill.status = s)))
          : null,
        measuredRow('벽 시작점~', o.offset, (v) => upd('위치', (x) => (x.offset.value = v)), (s) => upd('실측 상태', (x) => (x.offset.status = s))),
        h('p', { class: 'muted small' }, `벽 길이 ${f0(L)}mm · 벽 끝점까지 ${f0(L - o.offset.value - o.width.value)}mm`),
      ),
      o.type === 'door'
        ? section(
            '열림',
            h(
              'div',
              { class: 'btn-row' },
              button('경첩 반대로', () => upd('경첩 위치', (x) => (x.hinge = x.hinge === 'start' ? 'end' : 'start'))),
              button('열림 방향 반대로', () => upd('열림 방향', (x) => (x.side = x.side === 1 ? -1 : 1))),
            ),
            h('p', { class: 'muted' }, `열리는 데 필요한 공간: 반지름 ${f0(o.width.value)}mm 사분원 (약 ${doorClearanceArea(o).toFixed(2)}㎡)`),
          )
        : null,
      fold('메모', textArea(o.memo ?? '', (v) => upd('메모', (x) => (x.memo = v || undefined)))),
      h('div', { class: 'btn-row' }, button('삭제', () => {
        this.commit('개구부 삭제', (pp) => (pp.openings = pp.openings.filter((x) => x.id !== o.id)));
        store.select(null);
      }, { class: 'btn danger' })),
    );
  }

  // ───────────── 고정 설비 ─────────────
  private renderFixture(fx: Fixture): void {
    this.title.textContent = fx.name;
    const store = this.ctx.store;
    const upd = (label: string, fn: (x: Fixture) => void) =>
      this.commit(label, (pp) => {
        const t = pp.fixtures.find((x) => x.id === fx.id);
        if (t) fn(t);
      });
    this.body.append(
      section(
        '기본',
        row('이름', textInput(fx.name, (v) => upd('이름', (x) => (x.name = v || '설비')))),
        row('종류', select(fx.type, FIXTURE_TYPE_LABEL, (v) => upd('종류', (x) => (x.type = v)))),
        row('실측 상태', statusSelect(fx.status, (s) => upd('실측 상태', (x) => (x.status = s)))),
        row('색상', colorInput(fx.color, (v) => upd('색상', (x) => (x.color = v)))),
      ),
      section(
        '위치·치수 (mm)',
        row('X', numInput(fx.x, (v) => upd('X', (x) => (x.x = v)), { unit: 'mm' })),
        row('Y', numInput(fx.y, (v) => upd('Y', (x) => (x.y = v)), { unit: 'mm' })),
        row('설치 높이', numInput(fx.z, (v) => upd('Z', (x) => (x.z = v)), { unit: 'mm', min: 0 })),
        row('가로', numInput(fx.w, (v) => upd('가로', (x) => (x.w = v)), { unit: 'mm', min: 1 })),
        row('세로', numInput(fx.d, (v) => upd('세로', (x) => (x.d = v)), { unit: 'mm', min: 1 })),
        row('높이', numInput(fx.h, (v) => upd('높이', (x) => (x.h = v)), { unit: 'mm', min: 1 })),
        row('회전', numInput(fx.rotation, (v) => upd('회전', (x) => (x.rotation = v)), { unit: '°' })),
      ),
      fold('메모', textArea(fx.memo ?? '', (v) => upd('메모', (x) => (x.memo = v || undefined)))),
      h('div', { class: 'btn-row' }, button('삭제', () => {
        this.commit('설비 삭제', (pp) => (pp.fixtures = pp.fixtures.filter((x) => x.id !== fx.id)));
        store.select(null);
      }, { class: 'btn danger' })),
    );
  }

  // ───────────── 꼭짓점 ─────────────
  private renderVertex(p: Project, v: Vertex): void {
    this.title.textContent = '꼭짓점';
    const walls = wallsAtVertex(p, v.id);
    const rooms = p.rooms.filter((r) => r.vertexIds.includes(v.id));
    const store = this.ctx.store;
    this.body.append(
      section('좌표', this.vertexRow('위치', v)),
      section(
        '연결',
        h('p', { class: 'muted' }, `방: ${rooms.map((r) => r.name).join(', ') || '없음'}`),
        h('ul', { class: 'link-list' }, ...walls.map((w) => h('li', null, button(`${wallDisplayName(p, w)} · ${f0(wallGeom(p, w).length)}mm`, () => store.select({ kind: 'wall', id: w.id }), { class: 'link-btn' })))),
      ),
      h('p', { class: 'muted small' }, '구조 편집이 켜져 있으면 평면도에서 끌어 이동할 수 있습니다 (격자·다른 꼭짓점 정렬 스냅, Alt 키로 해제).'),
    );
  }
}

/** stretch 이동 시 고정 설비도 같은 방향으로 이동: 이동된 꼭짓점과 가장 가까운 기준으로 근사 */
function moveFixturesWithStretch(before: Project, after: Project, moves: VertexMoves): void {
  // 모든 이동이 같은 벡터인 경우(stretch)만 처리
  const deltas = [...moves.entries()].map(([id, np]) => {
    const v = before.vertices.find((x) => x.id === id)!;
    return { x: np.x - v.x, y: np.y - v.y, v };
  });
  if (!deltas.length) return;
  const d0 = deltas[0];
  if (!deltas.every((d) => Math.abs(d.x - d0.x) < 0.5 && Math.abs(d.y - d0.y) < 0.5)) return;
  const dir = { x: Math.sign(d0.x), y: Math.sign(d0.y) };
  if (dir.x === 0 && dir.y === 0) return;
  // 이동된 꼭짓점 중 이동 방향 최소 투영값 = 기준선
  const threshold = Math.min(...deltas.map((d) => dot(d.v, dir)));
  for (const fx of after.fixtures) {
    if (dot(fx, dir) >= threshold - 1) {
      fx.x += d0.x;
      fx.y += d0.y;
    }
  }
}

/** 채팅으로 받은 기준 실측값: 앱에서 고치지 않도록 읽기 전용 표시 */
function lockedRow(label: string, value: number): HTMLElement {
  return row(
    label,
    h(
      'span',
      { class: 'locked-val', title: '작성자가 실제로 잰 기준값입니다. 바꾸려면 작성자에게 새 실측값을 알려 주세요.' },
      `${Math.round(value).toLocaleString('ko-KR')} mm`,
      h('span', { class: 'st-badge st-measured' }, '실측 기준값'),
    ),
  );
}
