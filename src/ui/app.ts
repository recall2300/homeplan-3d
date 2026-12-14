/** 앱 셸: 레이아웃, 상단 바, 모바일 하단 바, 설정/프로젝트 메뉴, 자동 저장, 단축키 */
import { type Issue, structureIssues } from '../core/constraints';
import { type Vec2 } from '../core/geometry';
import { activeFurniture, cloneProject, createEmptyProject, type Project, type ThemeSetting } from '../core/project';
import { type ChangeKind, Store } from '../core/store';
import { applyPhotoFixes } from '../core/fixes';
import { applyUserMeasurements } from '../core/measurements';
import defaultProjectJson from '../data/default-project.json';
import { Interaction2D } from '../editors/interaction2d';
import { roomCentroid } from '../models/room';
import { Renderer2D } from '../renderers/renderer2d';
import type { CameraPreset, Quality3D, Renderer3D } from '../renderers/renderer3d';
import { downloadBlob, exportProjectFile, pickProjectFile, safeFileName } from '../storage/file-io';
import { browserKV, decideShared, fetchSharedProject, projectFingerprint, readSharedMeta, writeSharedMeta } from '../storage/shared';
import { duplicateProject, type StorageAdapter } from '../storage/storage';
import {
  CLOUD_KEY,
  type CloudConfig,
  type CloudHistoryItem,
  type CloudStatus,
  CloudSync,
  generateKey,
  makeInviteLink,
  normalizeProjectUrl,
  parseDoc,
  parseInvite,
  readCloudConfig,
  validAnonKey,
} from '../storage/cloud';
import { SupabaseBackend, type WebSocketLike } from '../storage/supabase';
import { assertProject } from '../storage/validate';
import { validatePlacement, type ValidationResult } from '../validation/placement';
import { alertDialog, confirmDialog, toast } from './dialogs';
import { clear, debounce, h, icon, isNarrow, put } from './dom';
import { button, checkbox, fold, numInput, row, section, select, textInput } from './fields';
import { Inspector } from './inspector';
import { Sidebar } from './sidebar';

/** 기본 도면 = 평면도 추정 구조 + 사진 보정 + 사용자 실측값 */
export function loadDefaultProject(): Project {
  const p = assertProject(cloneProject(defaultProjectJson as unknown as Project));
  applyPhotoFixes(p);
  applyUserMeasurements(p);
  return p;
}

export class App {
  readonly store: Store;
  private r2d!: Renderer2D;
  private i2d!: Interaction2D;
  private r3d: Renderer3D | null = null;
  private r3dLoading: Promise<Renderer3D | null> | null = null;
  private webgl = true;
  private inspector: Inspector;
  private sidebar: Sidebar;
  private validationCache: ValidationResult | null = null;
  private structureCache: Issue[] | null = null;
  private saveState: 'saved' | 'saving' | 'error' = 'saved';

  // DOM
  private root: HTMLElement;
  private stage!: HTMLElement;
  private stage2d!: HTMLElement;
  private stage3d!: HTMLElement;
  private topbar!: HTMLElement;
  private bottombar!: HTMLElement;
  private toolbar3d!: HTMLElement;
  private zoomCtl!: HTMLElement;
  private panelHost!: HTMLElement;
  private saveIndicator!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private uiRaf = 0;

  private readonly autosave = debounce(() => this.saveNow(), 600);

  // 실시간 공유
  private cloud: CloudSync | null = null;
  private cloudStatus: CloudStatus | null = null;
  private cloudDetail = '';
  private readonly clientId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  /** 비교용 자동 보정 (main.ts가 설정) */
  normalizeForCompare: ((p: Project) => Project) | null = null;

  constructor(
    mount: HTMLElement,
    private readonly storage: StorageAdapter,
    private readonly persistent: boolean,
    initial: Project,
  ) {
    this.store = new Store(initial);
    this.root = mount;
    const ctx = {
      store: this.store,
      validation: () => this.validation(),
      structureIssues: () => this.structureIssues(),
      focusRoom: (id: string | null) => this.focusRoom(id),
      walkRoom: (id: string) => this.walkRoom(id),
      zoomTo: (a: number, b: number, c: number, d: number) => {
        this.setView('2d');
        this.r2d.fitBox(a, b, c, d);
      },
      viewCenter: () => this.viewCenter(),
      closePanels: () => {
        if (isNarrow()) this.store.setUI({ panel: 'none' });
      },
      updateShared: () => this.updateFromShared(true),
    };
    this.inspector = new Inspector(ctx);
    this.sidebar = new Sidebar(ctx);
    this.build();
    this.applyTheme();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
    this.store.on((k) => this.onChange(k));
    this.bindKeys();
    window.addEventListener('beforeunload', () => this.autosave.flush());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.autosave.flush();
    });
    this.refreshAll();
    this.storage.setLastOpenedId(initial.id);
    if (!this.persistent) toast('이 브라우저에서는 저장소를 사용할 수 없어 새로고침 시 데이터가 사라집니다. JSON으로 내보내세요.', 6000);
  }

  // ───────────── 레이아웃 ─────────────
  private build(): void {
    this.saveIndicator = h('span', { class: 'save-ind', title: '자동 저장 상태' });
    this.undoBtn = button(icon('undo'), () => this.store.undo(), { class: 'icon-btn', title: '실행 취소 (Ctrl+Z)' });
    this.redoBtn = button(icon('redo'), () => this.store.redo(), { class: 'icon-btn', title: '다시 실행 (Ctrl+Shift+Z)' });
    this.topbar = h('header', { class: 'topbar' });
    this.stage2d = h('div', { class: 'stage-2d' });
    this.stage3d = h('div', { class: 'stage-3d', hidden: true });
    this.toolbar3d = h('div', { class: 'toolbar-3d', hidden: true });
    this.zoomCtl = h(
      'div',
      { class: 'zoom-ctl', role: 'group', 'aria-label': '확대/축소' },
      button(icon('plus', 20), () => this.zoomStep(1.35), { class: 'zoom-btn', title: '확대', 'aria-label': '확대' }),
      button(icon('minus', 20), () => this.zoomStep(1 / 1.35), { class: 'zoom-btn', title: '축소', 'aria-label': '축소' }),
      button(icon('fit', 19), () => this.fitAll(), { class: 'zoom-btn', title: '전체 보기 (F)', 'aria-label': '전체 보기' }),
    );
    this.stage = h('main', { class: 'stage' }, this.stage2d, this.stage3d, this.toolbar3d, this.zoomCtl);
    this.bottombar = h('footer', { class: 'bottombar' });
    this.panelHost = h('div', { class: 'panel-host' });
    this.root.append(
      h(
        'div',
        { class: 'app' },
        this.topbar,
        this.sidebar.el,
        h('div', { class: 'scrim', onclick: () => this.store.setUI({ panel: 'none' }) }),
        this.stage,
        this.inspector.el,
        this.bottombar,
      ),
      this.panelHost,
    );
    this.r2d = new Renderer2D(this.stage2d, this.store);
    this.i2d = new Interaction2D(this.r2d, this.store);
  }

  private renderTopbar(): void {
    const ui = this.store.ui;
    const p = this.store.project;
    const edit = ui.mode === 'edit';
    clear(this.topbar);
    const viewSeg = h(
      'div',
      { class: 'seg view-seg', role: 'group', 'aria-label': '2D/3D 전환' },
      button('2D', () => this.setView('2d'), { class: `seg-btn${ui.view === '2d' ? ' active' : ''}`, 'aria-pressed': String(ui.view === '2d') }),
      button('3D', () => this.setView('3d'), { class: `seg-btn${ui.view === '3d' ? ' active' : ''}`, 'aria-pressed': String(ui.view === '3d'), disabled: !this.webgl, title: this.webgl ? '' : 'WebGL을 사용할 수 없어 3D 보기를 지원하지 않습니다' }),
    );
    const modeBtn = edit
      ? button(h('span', null, icon('check', 17), h('span', { class: 'lbl' }, '편집 완료')), () => this.store.setUI({ mode: 'view', tool: 'select', structureEdit: false }), {
          class: 'btn mode-btn editing',
          title: '편집을 마치고 보기 모드로 (가구가 움직이지 않음)',
        })
      : button(h('span', null, icon('edit', 17), h('span', { class: 'lbl' }, '편집')), () => this.store.setUI({ mode: 'edit' }), {
          class: 'btn mode-btn',
          title: '편집 모드: 가구 이동, 치수 입력',
        });
    put(
      this.topbar,
      h(
        'div',
        { class: 'brand' },
        h('span', { class: 'logo-mark', 'aria-hidden': 'true' }, icon('home', 18)),
        h('span', { class: 'brand-text' }, h('span', { class: 'logo' }, 'HomePlan'), h('span', { class: 'proj-name', title: p.info.name }, p.info.name)),
      ),
      h('div', { class: 'top-center' }, viewSeg),
      h(
        'div',
        { class: 'top-right' },
        this.saveIndicator,
        edit ? h('div', { class: 'top-actions' }, this.undoBtn, this.redoBtn) : null,
        modeBtn,
        button(icon('menu'), () => this.togglePanel('settings'), { class: 'icon-btn', title: '메뉴 · 설정 · 백업', 'aria-label': '메뉴' }),
      ),
    );
    this.updateUndo();
    this.updateSaveIndicator();
  }

  private renderBottombar(): void {
    const ui = this.store.ui;
    clear(this.bottombar);
    const b = (ic: string, label: string, onClick: () => void, active = false, disabled = false) =>
      button(h('span', { class: 'bb' }, icon(ic, 22), h('span', { class: 'bb-label' }, label)), onClick, { class: `bb-btn${active ? ' active' : ''}`, disabled });
    const walking = !!this.r3d?.walking && ui.view === '3d';
    put(
      this.bottombar,
      b('list', '목록', () => this.togglePanel('list'), ui.panel === 'list'),
      b('ruler', '측정', () => this.setTool(ui.tool === 'measure' ? 'select' : 'measure'), ui.tool === 'measure'),
      b('walk', walking ? '걷기 끝내기' : '걸어보기', () => (walking ? this.r3d?.stopWalk() : this.walkRoom()), walking, !this.webgl),
    );
  }

  /** 2D 도구 모음: 글자 있는 버튼, 편집 도구는 편집 모드에서만 */
  private renderFloatingTools(): void {
    let box = this.stage.querySelector('.float-tools') as HTMLElement | null;
    if (!box) {
      box = h('div', { class: 'float-tools' });
      this.stage.append(box);
    }
    clear(box);
    const ui = this.store.ui;
    const p = this.store.project;
    this.zoomCtl.hidden = ui.view !== '2d';
    if (ui.view !== '2d') {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const edit = ui.mode === 'edit';
    const tb = (ic: string, label: string, title: string, active: boolean, fn: () => void, cls = '') =>
      button(h('span', null, icon(ic, 17), label), fn, { class: `tool-chip${active ? ' active' : ''} ${cls}`, title });
    put(
      box,
      tb('ruler', '측정', '두 지점 사이 거리 측정 (M)', ui.tool === 'measure', () => this.setTool(ui.tool === 'measure' ? 'select' : 'measure'), 'm-hide'),
      p.referenceImage
        ? tb('layers', '원본 평면도', '원본 평면도 이미지를 겹쳐 보기', p.referenceImage.visible, () =>
            this.store.commit('평면도 오버레이', (pp) => pp.referenceImage && (pp.referenceImage.visible = !pp.referenceImage.visible)),
          )
        : null,
      edit ? h('span', { class: 'tool-sep' }) : null,
      edit ? tb('wall', '벽 그리기', '두 점을 눌러 벽 추가', ui.tool === 'wall', () => this.setTool(ui.tool === 'wall' ? 'select' : 'wall')) : null,
      edit ? tb('cursor', '꼭짓점 편집', '벽·방 모서리를 끌어서 구조 수정', ui.structureEdit, () => this.store.setUI({ structureEdit: !ui.structureEdit })) : null,
    );
    const hint =
      ui.tool === 'measure'
        ? '두 지점을 차례로 탭하면 거리를 표시합니다'
        : ui.tool === 'wall'
          ? '시작점과 끝점을 탭해 벽을 추가 (연속). Esc로 종료'
          : ui.structureEdit && ui.mode === 'edit'
            ? '꼭짓점 편집: 벽이나 방을 누른 뒤 파란 점을 끌어 이동'
            : '';
    let hintEl = this.stage.querySelector('.tool-hint') as HTMLElement | null;
    if (!hintEl) {
      hintEl = h('div', { class: 'tool-hint' });
      this.stage.append(hintEl);
    }
    hintEl.textContent = hint;
    hintEl.hidden = !hint || ui.view !== '2d';
  }

  private tb3dOpen = !isNarrow();

  private render3DToolbar(): void {
    const t = this.toolbar3d;
    clear(t);
    const ui = this.store.ui;
    t.hidden = ui.view !== '3d';
    if (ui.view !== '3d' || !this.r3d) return;
    const r3 = this.r3d;
    const s = this.store.project.settings;
    const preset = (k: CameraPreset, label: string) => button(label, () => r3.setPreset(k), { class: 'chip' });
    const q = r3.currentQuality;
    const qualitySeg = h(
      'div',
      { class: 'seg small', role: 'group', 'aria-label': '3D 품질' },
      button('사실적', () => this.setQuality3d('realistic'), { class: `seg-btn${q === 'realistic' ? ' active' : ''}`, title: '나무 바닥·타일·조명·그림자(데스크톱) 표시' }),
      button('간단', () => this.setQuality3d('simple'), { class: `seg-btn${q === 'simple' ? ' active' : ''}`, title: '단색으로 가볍게 (오래된 기기에서 빠름)' }),
    );
    if (r3.walking) {
      put(
        t,
        h('div', { class: 'chip-row' },
          button('■ 걷기 끝내기', () => r3.stopWalk(), { class: 'chip active' }),
          qualitySeg,
        ),
      );
      return;
    }
    put(
      t,
      h('div', { class: 'chip-row' },
        button('🚶 걸어보기', () => this.walkRoom(), { class: 'chip primary-chip', title: '사람 눈높이로 집 안을 걸어 봅니다 (선택한 방 또는 거실에서 시작)' }),
        preset('aerial', '조감'), preset('top', '상단'), preset('front', '정면'), preset('side', '측면'),
        button(r3.projection === 'perspective' ? '원근' : '직교', () => {
          r3.setProjection(r3.projection === 'perspective' ? 'orthographic' : 'perspective');
          this.render3DToolbar();
        }, { class: 'chip', title: '원근/직교 투영 전환' }),
        button(this.tb3dOpen ? '옵션 ▴' : '옵션 ▾', () => {
          this.tb3dOpen = !this.tb3dOpen;
          this.render3DToolbar();
        }, { class: 'chip' })),
      !this.tb3dOpen ? null : h(
        'div',
        { class: 'chip-row' },
        qualitySeg,
        checkbox(s.showWalls, (v) => this.store.commit('벽 표시', (p) => (p.settings.showWalls = v)), '벽'),
        checkbox(s.showCeiling, (v) => this.store.commit('천장 표시', (p) => (p.settings.showCeiling = v)), '천장'),
        checkbox(s.showFurniture, (v) => this.store.commit('가구 표시', (p) => (p.settings.showFurniture = v)), '가구'),
        ui.focusRoomId ? button('방 집중 해제', () => this.focusRoom(null), { class: 'chip active' }) : null,
      ),
      !this.tb3dOpen ? null : h(
        'div',
        { class: 'chip-row' },
        h('label', { class: 'range' }, '벽 높이', this.range(s.wallDisplayHeight ?? 2300, 100, 3000, 50, (v) => this.store.commit('벽 표시 높이', (p) => (p.settings.wallDisplayHeight = v >= 3000 ? null : v)))),
        h('label', { class: 'range' }, '투명도', this.range(s.wallOpacity * 100, 10, 100, 5, (v) => this.store.commit('벽 투명도', (p) => (p.settings.wallOpacity = v / 100)))),
      ),
    );
  }

  private range(value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLInputElement {
    const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
    r.addEventListener('change', () => onChange(Number(r.value)));
    return r;
  }

  // ───────────── 패널 (메뉴/목록/가구추가) ─────────────
  private togglePanel(panel: 'list' | 'settings'): void {
    this.store.setUI({ panel: this.store.ui.panel === panel ? 'none' : panel });
  }

  private renderPanel(): void {
    const ui = this.store.ui;
    clear(this.panelHost);
    this.root.querySelector('.app')?.classList.toggle('show-list', ui.panel === 'list');
    if (ui.panel === 'none' || ui.panel === 'list') return;
    const close = () => this.store.setUI({ panel: 'none' });
    const body = this.settingsPanel();
    const title = '메뉴 · 설정';
    this.panelHost.append(
      h(
        'div',
        { class: 'panel-overlay', onclick: (e: Event) => e.target === e.currentTarget && close() },
        h('div', { class: `panel panel-${ui.panel}`, role: 'dialog', 'aria-label': title }, h('div', { class: 'panel-head' }, h('h2', null, title), button(icon('close'), close, { class: 'icon-btn', title: '닫기' })), body),
      ),
    );
  }

  private settingsPanel(): HTMLElement {
    const p = this.store.project;
    const s = p.settings;
    const set = (label: string, fn: (p: Project) => void) => this.store.commit(label, fn);
    const list = this.storage.list();
    const img = p.referenceImage;
    return h(
      'div',
      { class: 'panel-body' },
      this.cloud
        ? null
        : button(h('span', null, icon('refresh', 18), '최신 도면 받기'), () => this.updateFromShared(true), {
            class: 'btn primary full update-btn',
            title: '작성자가 올린 최신 도면(실측값 포함)으로 바꿉니다',
          }),
      section(
        '화면',
        row('테마', select<ThemeSetting>(s.theme, { system: '시스템 설정', light: '밝게', dark: '어둡게' }, (v) => set('테마', (pp) => (pp.settings.theme = v)))),
        checkbox(s.showDimensions, (v) => set('치수 표시', (pp) => (pp.settings.showDimensions = v)), '치수·면적 표시'),
        checkbox(s.showAllWallDims, (v) => set('모든 벽 치수', (pp) => (pp.settings.showAllWallDims = v)), '모든 벽 길이 항상 표시 (끄면 선택한 방·벽만)'),
        checkbox(s.showGrid, (v) => set('격자 표시', (pp) => (pp.settings.showGrid = v)), '격자 표시'),
      ),
      this.cloudSection(),
      section(
        '저장 · 공유',
        h(
          'div',
          { class: 'btn-row wrap' },
          button('평면도 PNG 저장', () => this.exportPng()),
          button('3D 화면 PNG 저장', () => this.export3dPng(), { disabled: !this.webgl }),
          button('JSON 내보내기', () => exportProjectFile(this.store.project)),
          button('JSON 불러오기', () => this.importJson()),
          button('공유용 파일로 내보내기', () => this.exportShared(), { title: 'project.json 으로 저장 → public/shared/ 에 넣고 배포하면 다른 사람에게 보입니다' }),
        ),
        h(
          'p',
          { class: 'notice' },
          '데이터는 이 기기·이 브라우저에만 자동 저장됩니다. 다른 기기와 자동으로 공유되지 않고 브라우저 데이터를 지우면 사라질 수 있으니, 가끔 JSON 내보내기로 백업하세요.',
        ),
      ),
      fold(
        '편집 설정 (격자·스냅)',
        row('격자 간격', numInput(s.gridSize, (v) => set('격자 간격', (pp) => (pp.settings.gridSize = v)), { unit: 'mm', min: 10 })),
        checkbox(s.snapGrid, (v) => set('격자 스냅', (pp) => (pp.settings.snapGrid = v)), '격자 스냅'),
        row('스냅 간격', numInput(s.snapStep, (v) => set('스냅 간격', (pp) => (pp.settings.snapStep = v)), { unit: 'mm', min: 1 })),
        checkbox(s.snapWall, (v) => set('벽면 스냅', (pp) => (pp.settings.snapWall = v)), '벽면 스냅 (가구를 벽에 붙임)'),
        row('최소 동선 여유', numInput(s.clearanceMin, (v) => set('동선 여유', (pp) => (pp.settings.clearanceMin = v)), { unit: 'mm', min: 0 })),
      ),
      img
        ? fold(
            '원본 평면도 오버레이',
            checkbox(img.visible, (v) => set('오버레이', (pp) => pp.referenceImage && (pp.referenceImage.visible = v)), '겹쳐 보기'),
            h('label', { class: 'range' }, '투명도', this.range(img.opacity * 100, 5, 100, 5, (v) => set('오버레이 투명도', (pp) => pp.referenceImage && (pp.referenceImage.opacity = v / 100)))),
            row('X', numInput(img.x, (v) => set('오버레이 위치', (pp) => pp.referenceImage && (pp.referenceImage.x = v)), { unit: 'mm' })),
            row('Y', numInput(img.y, (v) => set('오버레이 위치', (pp) => pp.referenceImage && (pp.referenceImage.y = v)), { unit: 'mm' })),
            row('가로 크기', numInput(img.width, (v) => set('오버레이 크기', (pp) => {
              if (!pp.referenceImage) return;
              const ratio = pp.referenceImage.height / pp.referenceImage.width;
              pp.referenceImage.width = v;
              pp.referenceImage.height = v * ratio;
            }), { unit: 'mm', min: 100 })),
            button('다른 평면도 이미지 사용', () => this.replaceImage()),
            h('p', { class: 'muted small' }, '실측 구조와 맞지 않으면 위치/크기를 조정해 정합하세요 (비율 유지).'),
          )
        : fold('원본 평면도 오버레이', button('평면도 이미지 불러오기', () => this.replaceImage())),
      fold(
        '프로젝트 관리',
        list.length > 1
          ? row(
              '열기',
              select(p.id, list.map((x) => [x.id, `${x.name} (${new Date(x.updatedAt).toLocaleDateString('ko-KR')})`] as [string, string]), (id) => this.openProject(id)),
            )
          : null,
        h(
          'div',
          { class: 'btn-row wrap' },
          button('프로젝트 복제', () => this.duplicateCurrent()),
          button('새 프로젝트(기본 구조)', () => this.newProject(false)),
          button('빈 프로젝트', () => this.newProject(true)),
          button('현재 프로젝트 초기화', () => this.resetProject(), { class: 'btn danger' }),
          list.length > 1 ? button('현재 프로젝트 삭제', () => this.deleteCurrent(), { class: 'btn danger' }) : null,
        ),
      ),
      fold(
        '도움말 · 단축키',
        h(
          'ul',
          { class: 'help' },
          h('li', null, '한 손가락/마우스 드래그: 화면 이동 (편집 모드에서 가구 위라면 가구 이동)'),
          h('li', null, '두 손가락: 확대/축소·이동, 마우스 휠/트랙패드 핀치: 확대/축소'),
          h('li', null, '3D: 한 손가락 회전, 두 손가락 확대·이동. 편집 모드에서만 가구를 끌 수 있습니다'),
          h('li', null, '단축키: Ctrl+Z / Ctrl+Shift+Z, Delete 삭제, R 회전, 방향키 10mm 이동(Shift 100mm), M 측정, F 전체 보기, Esc 선택 해제'),
          h('li', null, 'Alt(Option) 키를 누른 채 끌면 스냅 없이 이동합니다'),
        ),
      ),
    );
  }

  // ───────────── 상태 변화 처리 ─────────────
  private onChange(kind: ChangeKind): void {
    if (kind === 'project' || kind === 'replace') {
      this.validationCache = null;
      this.structureCache = null;
      if (kind === 'replace') this.storage.setLastOpenedId(this.store.project.id);
      this.saveState = 'saving';
      this.autosave();
      this.applyTheme();
      if (this.cloud && !this.store.inTransaction) {
        this.cloud.notifyLocalChange();
        this.cloud.flushPending();
      }
    }
    this.r2d.validation = this.validation();
    this.r2d.requestRender(true);
    if (this.r3d && this.store.ui.view === '3d') {
      this.r3d.validation = this.validation();
      this.r3d.rebuild();
    }
    if (kind === 'selection') this.focusSelectionPending = true;
    this.scheduleUI(kind);
  }

  private scheduleUI(_kind: ChangeKind): void {
    if (this.uiRaf) return;
    this.uiRaf = requestAnimationFrame(() => {
      this.uiRaf = 0;
      // 입력 중이던 필드 포커스 복원 (Tab 이동 등)
      const active = document.activeElement as HTMLElement | null;
      const fields = [...this.inspector.el.querySelectorAll('input,select,textarea,button')];
      const idx = active && this.inspector.el.contains(active) ? fields.indexOf(active) : -1;
      this.inspector.render();
      if (idx >= 0) (this.inspector.el.querySelectorAll('input,select,textarea,button')[idx] as HTMLElement | undefined)?.focus();
      // 끌기(드래그) 중에는 속성 패널만 갱신 → 나머지는 끝날 때 한 번
      if (this.store.inTransaction) return;
      this.sidebar.render();
      this.renderTopbar();
      this.renderBottombar();
      this.renderFloatingTools();
      this.render3DToolbar();
      this.renderPanel();
      this.updateSheet();
      if (this.focusSelectionPending) {
        this.focusSelectionPending = false;
        this.revealSelection();
      }
    });
  }

  private focusSelectionPending = false;

  /** 모바일: 선택한 객체가 하단 시트에 가려지지 않게 화면 이동 */
  private revealSelection(): void {
    const sel = this.store.selection;
    if (!sel || this.store.ui.view !== '2d' || this.store.inTransaction) return;
    const p = this.store.project;
    let pt: Vec2 | null = null;
    if (sel.kind === 'room') {
      const r = p.rooms.find((x) => x.id === sel.id);
      if (r) pt = roomCentroid(p, r);
    } else if (sel.kind === 'furniture') {
      const f = activeFurniture(p).find((x) => x.id === sel.id);
      if (f) pt = { x: f.x, y: f.y };
    } else if (sel.kind === 'fixture') {
      const f = p.fixtures.find((x) => x.id === sel.id);
      if (f) pt = { x: f.x, y: f.y };
    } else if (sel.kind === 'wall') {
      const w = p.walls.find((x) => x.id === sel.id);
      const a = w && p.vertices.find((v) => v.id === w.a);
      const b = w && p.vertices.find((v) => v.id === w.b);
      if (a && b) pt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    } else if (sel.kind === 'vertex') {
      const v = p.vertices.find((x) => x.id === sel.id);
      if (v) pt = { x: v.x, y: v.y };
    }
    if (!pt) return;
    // 시트는 슬라이드 애니메이션 중일 수 있으므로 transform 영향이 없는 높이로 계산
    const stageRect = this.stage.getBoundingClientRect();
    const open = this.inspector.el.classList.contains('open');
    if (!isNarrow()) {
      this.r2d.ensureVisible(pt, 0);
      return;
    }
    const inset = open ? Math.max(0, this.inspector.el.offsetHeight - (window.innerHeight - stageRect.bottom)) : 0;
    this.r2d.ensureVisible(pt, inset);
  }

  private refreshAll(): void {
    this.onChange('replace');
  }

  /** 속성 카드 표시: 선택했을 때 (데스크톱 편집 모드에서는 선택 없이도 프로젝트 정보) */
  private updateSheet(): void {
    const has = !!this.store.selection;
    const narrow = isNarrow();
    const open = narrow ? has && this.store.ui.sheetOpen : has || this.store.ui.mode === 'edit';
    this.inspector.el.classList.toggle('open', open);
    this.inspector.el.classList.toggle('no-sel', !has);
    this.root.querySelector('.app')?.classList.toggle('has-selection', has);
    // 데스크톱: 오른쪽 떠 있는 카드만큼 평면도 가운데를 왼쪽으로
    const inset = !narrow && open ? this.inspector.el.offsetWidth + 24 : 0;
    if (inset !== this.r2d.insetRight) {
      this.r2d.insetRight = inset;
      if (!this.r2d.userMovedView) this.r2d.fit();
    }
  }

  private updateUndo(): void {
    const hst = this.store.history;
    this.undoBtn.disabled = !hst.canUndo;
    this.redoBtn.disabled = !hst.canRedo;
    this.undoBtn.title = hst.canUndo ? `실행 취소: ${hst.undoLabel}` : '실행 취소';
    this.redoBtn.title = hst.canRedo ? `다시 실행: ${hst.redoLabel}` : '다시 실행';
  }

  private updateSaveIndicator(): void {
    const el = this.saveIndicator;
    if (this.cloud && this.cloudStatus) {
      const st = this.cloudStatus;
      el.className = `save-ind ${st === 'live' ? 'saved' : st === 'saving' || st === 'connecting' ? 'saving' : 'error'}`;
      el.textContent = { live: '실시간 공유 중', saving: '올리는 중…', connecting: '연결 중…', offline: '오프라인 (이 기기에 저장)', error: '공유 오류' }[st];
      el.title = this.cloudDetail || '실시간 공유 상태';
      return;
    }
    el.title = '자동 저장 상태';
    el.className = `save-ind ${this.saveState}`;
    el.textContent = !this.persistent ? '저장 안 됨' : this.saveState === 'saved' ? '저장됨' : this.saveState === 'saving' ? '저장 중…' : '저장 실패';
  }

  private saveNow(): void {
    try {
      this.storage.save(this.store.project);
      this.saveState = 'saved';
    } catch (e) {
      this.saveState = 'error';
      console.error(e);
      toast('자동 저장 실패: 저장 공간이 부족할 수 있습니다. JSON으로 내보내세요.', 5000);
    }
    this.updateSaveIndicator();
  }

  validation(): ValidationResult {
    if (!this.validationCache) this.validationCache = validatePlacement(this.store.project);
    return this.validationCache;
  }

  structureIssues(): Issue[] {
    if (!this.structureCache) this.structureCache = structureIssues(this.store.project);
    return this.structureCache;
  }

  private applyTheme(): void {
    const t = this.store.project.settings.theme;
    const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    const want = dark ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== want) {
      document.documentElement.dataset.theme = want;
      this.r3d?.applyTheme();
    }
  }

  // ───────────── 보기 / 도구 ─────────────
  async setView(view: '2d' | '3d'): Promise<void> {
    if (view === '3d' && !this.webgl) return;
    this.store.setUI({ view, tool: 'select' });
    this.i2d.resetTool();
    this.stage2d.hidden = view !== '2d';
    this.stage3d.hidden = view !== '3d';
    if (view === '3d') {
      const r3 = await this.ensure3D();
      if (r3 && this.store.ui.view === '3d') {
        r3.validation = this.validation();
        r3.setActive(true);
        r3.rebuild();
        this.render3DToolbar();
      }
    } else {
      this.r3d?.setActive(false);
      this.r2d.requestRender(true);
    }
  }

  private async ensure3D(): Promise<Renderer3D | null> {
    if (this.r3d) return this.r3d;
    if (!this.r3dLoading) {
      this.stage3d.append(h('div', { class: 'loading' }, '3D 불러오는 중…'));
      this.r3dLoading = import('../renderers/renderer3d')
        .then((mod) => {
          if (!mod.webglAvailable()) throw new Error('WebGL 사용 불가');
          clear(this.stage3d);
          this.r3d = new mod.Renderer3D(this.stage3d, this.store, this.quality3d());
          this.r3d.onWalkChange = () => {
            this.render3DToolbar();
            this.renderBottombar();
          };
          return this.r3d;
        })
        .catch(async (e) => {
          console.error(e);
          this.webgl = false;
          clear(this.stage3d);
          await alertDialog('3D 보기 사용 불가', `이 기기/브라우저에서 3D(WebGL)를 사용할 수 없습니다. 2D 평면도는 계속 사용할 수 있습니다.\n(${(e as Error).message})`);
          this.setView('2d');
          return null;
        });
    }
    return this.r3dLoading;
  }

  private setTool(tool: 'select' | 'measure' | 'wall'): void {
    if (tool !== 'select' && this.store.ui.view !== '2d') this.setView('2d');
    if (tool === 'wall') this.store.setUI({ mode: 'edit' });
    this.i2d.resetTool();
    this.store.setUI({ tool });
  }

  private zoomStep(factor: number): void {
    const r = this.r2d.svg.getBoundingClientRect();
    const visW = r.width - this.r2d.insetRight;
    this.r2d.zoomAt(r.left + visW / 2, r.top + r.height / 2, factor, true);
  }

  private fitAll(): void {
    if (this.store.ui.view === '2d') this.r2d.fit();
    else this.r3d?.setPreset('aerial');
  }

  /** 사람 눈높이로 집 안 걷기 (roomId 방에서 시작, 없으면 선택한 방 또는 거실) */
  private async walkRoom(roomId?: string | null): Promise<void> {
    if (!this.webgl) return;
    const sel = this.store.selection;
    const id = roomId ?? (sel?.kind === 'room' ? sel.id : this.store.ui.focusRoomId);
    if (this.store.ui.focusRoomId) this.store.setUI({ focusRoomId: null });
    await this.setView('3d');
    const r3 = this.r3d;
    if (!r3) return;
    if (!r3.startWalk(id)) toast('걸을 수 있는 위치를 찾지 못했습니다');
    if (isNarrow()) this.store.select(null); // 하단 시트가 화면을 가리지 않게
  }

  private quality3d(): Quality3D {
    try {
      return localStorage.getItem('homeplan3d:quality3d') === 'simple' ? 'simple' : 'realistic';
    } catch {
      return 'realistic';
    }
  }

  private setQuality3d(q: Quality3D): void {
    try {
      localStorage.setItem('homeplan3d:quality3d', q);
    } catch {
      /* 저장 불가: 이번 세션만 */
    }
    this.r3d?.setQuality(q);
    this.render3DToolbar();
  }

  private focusRoom(id: string | null): void {
    this.store.setUI({ focusRoomId: id });
    if (id) {
      this.setView('3d').then(() => this.r3d?.focusRoom(id));
    } else {
      this.r3d?.focusRoom(null);
    }
  }

  private viewCenter(): Vec2 {
    const r = this.r2d.svg.getBoundingClientRect();
    if (r.width > 1 && this.store.ui.view === '2d') return this.r2d.screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
    const sel = this.store.selection;
    if (sel?.kind === 'room') {
      const room = this.store.project.rooms.find((x) => x.id === sel.id);
      const vs = room?.vertexIds.map((id) => this.store.project.vertices.find((v) => v.id === id)!).filter(Boolean) ?? [];
      if (vs.length) return { x: vs.reduce((s, v) => s + v.x, 0) / vs.length, y: vs.reduce((s, v) => s + v.y, 0) / vs.length };
    }
    const vs = this.store.project.vertices;
    if (!vs.length) return { x: 0, y: 0 };
    return { x: vs.reduce((s, v) => s + v.x, 0) / vs.length, y: vs.reduce((s, v) => s + v.y, 0) / vs.length };
  }

  // ───────────── 프로젝트 작업 ─────────────
  private async importJson(): Promise<void> {
    try {
      const p = await pickProjectFile();
      if (!p) return;
      const exists = this.storage.list().some((x) => x.id === p.id);
      if (exists && !(await confirmDialog('불러오기', `같은 ID의 프로젝트 "${p.info.name}"가 이미 있습니다. 덮어쓸까요?\n(취소하면 아무것도 바뀌지 않습니다)`, '덮어쓰기', true))) return;
      this.autosave.flush();
      this.storage.save(p);
      this.store.replaceProject(p);
      this.store.setUI({ panel: 'none' });
      this.r2d.fit();
      toast(`"${p.info.name}" 불러옴`);
    } catch (e) {
      await alertDialog('불러오기 실패', (e as Error).message);
    }
  }

  /** 공유본으로 바꾼 뒤 실행 (main.ts: 시작 시 자동 보정) */
  onSharedReplaced: ((shared: Project) => void) | null = null;
  private sharedBusy = false;

  /**
   * 작성자가 올린 최신 도면(공유본) 받기.
   * manual=true: 버튼으로 요청 → 결과를 항상 알려 줌.
   * manual=false: 화면으로 돌아왔을 때 조용히 확인 → 새 도면이면 알림 + 받기 버튼.
   */
  async updateFromShared(manual: boolean): Promise<void> {
    if (this.cloud) {
      if (manual) toast('실시간 공유 중에는 항상 최신 도면입니다', 3000);
      return;
    }
    if (this.sharedBusy) return;
    this.sharedBusy = true;
    try {
      const shared = await fetchSharedProject();
      if (!shared) {
        if (manual) toast('최신 도면을 받지 못했습니다. 인터넷 연결을 확인하세요', 4000);
        return;
      }
      const local = this.store.project;
      const kv = browserKV();
      const meta = readSharedMeta(kv);
      if (projectFingerprint(local) === projectFingerprint(shared)) {
        if (manual) toast('이미 최신 도면입니다');
        return;
      }
      const decision = decideShared(local, shared, meta);
      if (!manual) {
        // 이미 받았거나 거절한 공유본이면 조용히
        if (meta && meta.id === shared.id && meta.sharedFp === projectFingerprint(shared)) return;
        if (decision === 'use-shared') {
          this.applyShared(shared, true);
          return;
        }
        toast('작성자가 새 도면을 올렸습니다', 8000, { label: '받기', run: () => this.updateFromShared(true) });
        return;
      }
      if (decision !== 'use-shared') {
        const ok = await confirmDialog(
          '최신 도면 받기',
          `작성자가 올린 최신 도면으로 바꿉니다.\n이 기기에서 직접 고친 내용이 있으면 사라집니다. (필요하면 먼저 메뉴 → JSON 내보내기로 백업)`,
          '최신 도면 받기',
        );
        if (!ok) return;
      }
      this.applyShared(shared, false);
    } finally {
      this.sharedBusy = false;
    }
  }

  private applyShared(p: Project, quiet: boolean): void {
    this.replaceWithShared(p, quiet);
    this.onSharedReplaced?.(p);
  }

  /** 공유본으로 교체 (확인은 호출하는 쪽에서) */
  replaceWithShared(p: Project, quiet = false): void {
    this.autosave.flush();
    this.storage.save(p);
    writeSharedMeta(browserKV(), p, p);
    const moved = this.r2d.userMovedView;
    // 사본으로 교체: 이후 자동 보정이 원본(공유본 지문 계산용)을 바꾸지 않게
    this.store.replaceProject(cloneProject(p));
    this.store.setUI({ panel: 'none' });
    if (!quiet || !moved) this.r2d.fit();
    toast('최신 도면으로 업데이트했습니다');
  }

  // ───────────── 실시간 공유 (Supabase) ─────────────
  get cloudActive(): boolean {
    return !!this.cloud;
  }

  /** 저장된 설정으로 연결 (main.ts에서 시작 시 호출) */
  startCloudFromStorage(): boolean {
    const c = readCloudConfig(browserKV());
    if (!c) return false;
    this.startCloud(c);
    return true;
  }

  startCloud(config: CloudConfig): void {
    this.cloud?.stop();
    const kv = browserKV();
    const saveConfig = (c: CloudConfig) => {
      try {
        kv?.setItem(CLOUD_KEY, JSON.stringify(c));
      } catch {
        /* 저장 불가 */
      }
    };
    saveConfig(config);
    this.cloud = new CloudSync(
      config,
      {
        getProject: () => this.store.project,
        isBusy: () => this.store.inTransaction,
        applyRemote: (p) => {
          const first = !this.r2d.userMovedView && this.store.project.id !== p.id;
          this.store.applyRemote(p);
          if (first) this.r2d.fit();
        },
        resolveConflict: async (_remote, at) => {
          const when = at ? new Date(at).toLocaleString('ko-KR') : '방금';
          const overwrite = await confirmDialog(
            '다른 기기에서도 고쳤습니다',
            `이 기기에서 고친 내용을 올리기 전에 다른 기기에서 먼저 바꿨습니다 (${when}).\n\n· 받기: 다른 기기 도면으로 바꿉니다. 이 기기에서 고친 도면은 "내 변경 백업"으로 따로 저장됩니다.\n· 내 것으로 덮어쓰기: 다른 기기에서 바꾼 내용이 사라집니다.`,
            '내 것으로 덮어쓰기',
            true,
            '받기 (내 것은 백업)',
          );
          if (overwrite) return 'local';
          const backup = duplicateProject(this.store.project);
          backup.info.name = `${this.store.project.info.name} (내 변경 백업)`;
          try {
            this.storage.save(backup);
          } catch {
            /* 저장 공간 부족 */
          }
          toast('다른 기기 도면을 받았습니다. 내 변경은 메뉴 → 프로젝트 목록에 백업했습니다', 6000);
          return 'remote';
        },
        normalize: (p) => (this.normalizeForCompare ? this.normalizeForCompare(p) : p),
        onStatus: (st, detail) => {
          const was = this.cloudStatus;
          this.cloudStatus = st;
          this.cloudDetail = detail ?? '';
          if (st === 'error' && was !== 'error' && detail) toast(detail, 6000);
          this.updateSaveIndicator();
        },
        saveConfig,
      },
      new SupabaseBackend(config, {
        fetch: (url, init) => fetch(url, init),
        webSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t as number),
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: (t) => clearInterval(t as number),
      }),
      {
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t as number),
        now: () => new Date().toISOString(),
        clientId: this.clientId,
      },
    );
    this.cloud.start();
    this.updateSaveIndicator();
  }

  stopCloud(): void {
    this.cloud?.stop();
    this.cloud = null;
    this.cloudStatus = null;
    try {
      browserKV()?.setItem(CLOUD_KEY, '');
    } catch {
      /* 무시 */
    }
    this.updateSaveIndicator();
  }

  inviteLink(): string | null {
    const c = this.cloud?.config;
    return c ? makeInviteLink(location.href, c) : null;
  }

  /** 초대 링크로 참여 (확인 후). 이 기기 도면은 공유 도면으로 바뀜 */
  async joinCloud(link: string): Promise<boolean> {
    const inv = parseInvite(link);
    if (!inv) {
      await alertDialog('초대 링크 오류', '링크 형식이 올바르지 않습니다. 공유를 시작한 기기에서 "초대 링크 복사"로 다시 받아 주세요.');
      return false;
    }
    if (this.cloud?.config.key === inv.key) {
      toast('이미 이 공유에 참여 중입니다');
      return true;
    }
    const ok = await confirmDialog(
      '실시간 공유 참여',
      '이 기기 화면이 공유 도면으로 바뀌고, 이후 고치는 내용은 공유에 참여한 모든 기기에 바로 반영됩니다.\n(지금 도면이 필요하면 먼저 메뉴 → JSON 내보내기로 백업하세요)',
      '참여하기',
    );
    if (!ok) return false;
    this.startCloud({ ...inv, rev: 0, syncedFp: '' });
    return true;
  }

  private cloudSection(): HTMLElement {
    if (this.cloud) {
      const link = this.inviteLink() ?? '';
      return section(
        '실시간 공유',
        h('p', { class: 'muted small' }, '이 도면은 공유에 참여한 모든 기기에 바로 반영됩니다. 같이 볼 사람에게 초대 링크를 보내세요. 링크를 아는 사람은 누구나 보고 고칠 수 있습니다.'),
        h(
          'div',
          { class: 'btn-row wrap' },
          button('초대 링크 복사', async () => {
            try {
              await navigator.clipboard.writeText(link);
              toast('초대 링크를 복사했습니다');
            } catch {
              await alertDialog('초대 링크', link);
            }
          }, { class: 'btn primary' }),
          button('공유 끊기', async () => {
            if (!(await confirmDialog('공유 끊기', '이 기기만 실시간 공유에서 빠집니다. 도면은 이 기기에 그대로 남고, 서버의 공유 도면도 지워지지 않습니다.', '끊기'))) return;
            this.stopCloud();
            this.renderPanel();
            toast('실시간 공유를 끊었습니다');
          }),
        ),
        this.historyFold(),
      );
    }
    const inviteIn = textInput('', () => undefined, '받은 초대 링크 붙여넣기');
    const urlIn = textInput('', () => undefined, 'https://xxxx.supabase.co');
    const anonIn = textInput('', () => undefined, 'sb_publishable_… 또는 eyJ…');
    return section(
      '실시간 공유',
      h('p', { class: 'muted small' }, '여러 기기에서 같은 도면을 실시간으로 보고 고칩니다 (Supabase). 변경 이력이 남아 예전 판으로 되돌릴 수 있습니다.'),
      h('label', { class: 'field col' }, h('span', { class: 'field-label' }, '초대 링크로 참여'), inviteIn),
      button('참여하기', async () => {
        if (await this.joinCloud(inviteIn.value)) this.renderPanel();
      }),
      fold(
        '새 공유 시작 (처음 한 번)',
        h('p', { class: 'muted small' }, 'Supabase 프로젝트 설정 → API(또는 Data API) 화면의 주소와 공개 키(publishable/anon). 비밀 키(secret/service_role)는 넣지 마세요.'),
        h('label', { class: 'field col' }, h('span', { class: 'field-label' }, '프로젝트 주소'), urlIn),
        h('label', { class: 'field col' }, h('span', { class: 'field-label' }, '공개 키'), anonIn),
        button('지금 도면으로 공유 시작', async () => {
          const url = normalizeProjectUrl(urlIn.value);
          const anon = anonIn.value.trim();
          if (!url) {
            await alertDialog('주소 오류', 'Supabase 프로젝트 주소(https://xxxx.supabase.co)를 넣어 주세요.');
            return;
          }
          if (!validAnonKey(anon)) {
            await alertDialog('키 오류', '공개 키(sb_publishable_… 또는 anon 키 eyJ…)를 넣어 주세요. 비밀 키는 사이트에 넣으면 안 됩니다.');
            return;
          }
          const key = generateKey((n) => crypto.getRandomValues(new Uint8Array(n)));
          this.startCloud({ url, anon, key, rev: 0, syncedFp: '' });
          this.renderPanel();
          toast('공유를 시작했습니다. 초대 링크를 복사해 보내세요', 5000);
        }),
      ),
    );
  }

  /** 변경 이력: 서버에 남은 예전 판 목록 → 골라서 되돌리기 (새 판으로 저장, 이 기기에선 실행 취소 가능) */
  private historyFold(): HTMLElement {
    const box = h('div', { class: 'history-box' });
    const load = async () => {
      const backend = this.cloud?.backend;
      if (!backend?.history || !backend.getRev) return;
      clear(box);
      box.append(h('p', { class: 'muted small' }, '불러오는 중…'));
      let items: CloudHistoryItem[] = [];
      try {
        items = await backend.history();
      } catch {
        clear(box);
        box.append(h('p', { class: 'muted small' }, '이력을 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
        return;
      }
      clear(box);
      if (!items.length) {
        box.append(h('p', { class: 'muted small' }, '아직 이력이 없습니다.'));
        return;
      }
      const cur = this.cloud?.config.rev ?? 0;
      const list = h('ul', { class: 'item-list' });
      for (const it of items) {
        const mine = it.by === this.clientId;
        list.append(
          h(
            'li',
            null,
            h(
              'button',
              {
                type: 'button',
                class: 'item',
                disabled: it.rev === cur,
                onclick: async () => {
                  const when = new Date(it.at).toLocaleString('ko-KR');
                  if (!(await confirmDialog('예전 판으로 되돌리기', `${when} 판(${it.rev}번)으로 되돌립니다.\n모든 기기에 새 판으로 반영되고, 지금 판도 이력에 남아 다시 돌아올 수 있습니다.`, '되돌리기'))) return;
                  try {
                    const parsed = parseDoc(await backend.getRev!(it.rev));
                    if (!parsed || parsed === 'invalid') throw new Error('손상된 판');
                    const old = parsed.project;
                    this.store.commit(`${it.rev}번 판으로 되돌리기`, (p) => {
                      for (const k of Object.keys(p)) delete (p as unknown as Record<string, unknown>)[k];
                      Object.assign(p, old);
                    });
                    toast(`${it.rev}번 판으로 되돌렸습니다`);
                    this.renderPanel();
                  } catch {
                    await alertDialog('되돌리기 실패', '그 판을 불러오지 못했습니다.');
                  }
                },
              },
              h('span', { class: 'item-name' }, `${it.rev}번 ${it.rev === cur ? '(지금)' : ''}`),
              h('span', { class: 'item-sub' }, `${new Date(it.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${mine ? ' · 이 기기' : ''}`),
            ),
          ),
        );
      }
      box.append(list);
    };
    box.append(button('이력 불러오기', () => void load()));
    return fold('변경 이력 (예전 판으로 되돌리기)', box);
  }

  /** 화면으로 돌아왔을 때 등: 서버 최신본 확인 */
  refreshCloud(): void {
    void this.cloud?.refresh();
  }

  private exportShared(): void {
    const json = JSON.stringify(this.store.project, null, 2);
    downloadBlob(new Blob([json], { type: 'application/json' }), 'project.json');
    toast('project.json 을 public/shared/ 폴더에 넣고 배포하면 공유됩니다', 5000);
  }

  private duplicateCurrent(): void {
    this.autosave.flush();
    const c = duplicateProject(this.store.project);
    this.storage.save(c);
    this.store.replaceProject(c);
    toast('프로젝트를 복제해 열었습니다');
  }

  private async newProject(empty: boolean): Promise<void> {
    this.autosave.flush();
    const p = empty ? createEmptyProject() : duplicateProject(loadDefaultProject());
    if (!empty) p.info.name = loadDefaultProject().info.name;
    this.storage.save(p);
    this.store.replaceProject(p);
    this.store.setUI({ panel: 'none' });
    this.r2d.fit();
  }

  private async resetProject(): Promise<void> {
    if (!(await confirmDialog('프로젝트 초기화', '현재 프로젝트를 평면도 기본 구조로 되돌립니다. 입력한 실측값과 가구가 모두 사라집니다.\n먼저 JSON으로 백업하는 것을 권장합니다.', '초기화', true))) return;
    const d = loadDefaultProject();
    d.id = this.store.project.id;
    d.info.createdAt = this.store.project.info.createdAt;
    this.store.replaceProject(d);
    this.saveNow();
    this.store.setUI({ panel: 'none' });
    this.r2d.fit();
  }

  private async deleteCurrent(): Promise<void> {
    const p = this.store.project;
    if (!(await confirmDialog('프로젝트 삭제', `"${p.info.name}"를 이 브라우저에서 삭제할까요?`, '삭제', true))) return;
    this.autosave.flush();
    this.storage.remove(p.id);
    const next = this.storage.list()[0];
    const np = next ? this.storage.load(next.id) : null;
    this.store.replaceProject(np ?? loadDefaultProject());
    this.store.setUI({ panel: 'none' });
    this.r2d.fit();
  }

  private openProject(id: string): void {
    this.autosave.flush();
    try {
      const p = this.storage.load(id);
      if (p) {
        this.store.replaceProject(p);
        this.store.setUI({ panel: 'none' });
        this.r2d.fit();
      }
    } catch (e) {
      alertDialog('열기 실패', (e as Error).message);
    }
  }

  private replaceImage(): void {
    const input = h('input', { type: 'file', accept: 'image/*' }) as HTMLInputElement;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 2_500_000) {
        alertDialog('이미지가 큽니다', 'LocalStorage 용량(약 5MB) 때문에 2.5MB 이하 이미지만 사용할 수 있습니다. 크기를 줄여서 다시 시도하세요.');
        return;
      }
      const fr = new FileReader();
      fr.onload = () => {
        const src = String(fr.result);
        const im = new Image();
        im.onload = () => {
          const p = this.store.project;
          const pts = p.vertices;
          const width = pts.length ? Math.max(...pts.map((v) => v.x)) - Math.min(...pts.map((v) => v.x)) : 12000;
          this.store.commit('평면도 이미지 변경', (pp) => {
            pp.referenceImage = {
              src,
              x: pts.length ? Math.min(...pts.map((v) => v.x)) : 0,
              y: pts.length ? Math.min(...pts.map((v) => v.y)) : 0,
              width,
              height: (width * im.height) / im.width,
              opacity: 0.4,
              visible: true,
            };
          });
        };
        im.src = src;
      };
      fr.readAsDataURL(file);
    };
    input.click();
  }

  /** 2D 평면도 PNG 내보내기 (참조 이미지는 제외) */
  private async exportPng(): Promise<void> {
    const svg = this.r2d.svg.cloneNode(true) as SVGSVGElement;
    svg.querySelector('.l-image')?.remove();
    svg.querySelector('.l-tools')?.remove();
    const vb = this.fullViewBox();
    svg.setAttribute('viewBox', vb.join(' '));
    const W = 2400;
    const H = Math.round((W * vb[3]) / vb[2]);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.style.setProperty('--u', String(vb[2] / W));
    // 계산된 스타일을 인라인으로 (외부 CSS 미적용 대비)
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = collectPlanCss();
    svg.prepend(style);
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim() || '#fff';
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    try {
      await img.decode();
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d')!;
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      g.drawImage(img, 0, 0, W, H);
      c.toBlob((b) => b && downloadBlob(b, `${safeFileName(this.store.project.info.name)}_평면도.png`), 'image/png');
    } catch (e) {
      alertDialog('PNG 저장 실패', (e as Error).message);
    }
  }

  private export3dPng(): void {
    if (!this.r3d) {
      alertDialog('3D 화면 저장', '먼저 3D 보기로 전환하세요.');
      return;
    }
    const url = this.r3d.snapshot();
    fetch(url)
      .then((r) => r.blob())
      .then((b) => downloadBlob(b, `${safeFileName(this.store.project.info.name)}_3D.png`));
  }

  private fullViewBox(): [number, number, number, number] {
    const vs = this.store.project.vertices;
    if (!vs.length) return [0, 0, 10000, 8000];
    const xs = vs.map((v) => v.x);
    const ys = vs.map((v) => v.y);
    const pad = 800;
    return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + pad * 2, Math.max(...ys) - Math.min(...ys) + pad * 2];
  }

  // ───────────── 단축키 ─────────────
  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.modal-overlay')) return;
      const mod = e.metaKey || e.ctrlKey;
      const st = this.store;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        exportProjectFile(st.project);
        return;
      }
      const sel = st.selection;
      const f = sel?.kind === 'furniture' ? activeFurniture(st.project).find((x) => x.id === sel.id) : undefined;
      if (e.key === 'Escape') {
        if (this.r3d?.walking && st.ui.view === '3d') return this.r3d.stopWalk();
        if (st.ui.tool !== 'select') this.setTool('select');
        else if (st.ui.panel !== 'none') st.setUI({ panel: 'none' });
        else st.select(null);
        return;
      }
      if (e.key.toLowerCase() === 'm' && !mod) return this.setTool(st.ui.tool === 'measure' ? 'select' : 'measure');
      if (e.key.toLowerCase() === 'f' && !mod) return this.fitAll();
      if (!f || st.ui.mode !== 'edit') return;
      if (f.locked) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        st.commit('가구 삭제', (p) => {
          const sc = p.scenarios.find((x) => x.id === p.activeScenarioId)!;
          sc.furniture = sc.furniture.filter((x) => x.id !== f.id);
        });
        st.select(null);
        return;
      }
      if (e.key.toLowerCase() === 'r' && !mod) {
        st.commit('가구 회전', (p) => {
          const t2 = activeFurniture(p).find((x) => x.id === f.id);
          if (t2) t2.rotation = (t2.rotation + (e.shiftKey ? 270 : 90)) % 360;
        });
        return;
      }
      const step = e.shiftKey ? 100 : 10;
      const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const d = dirs[e.key];
      if (d) {
        e.preventDefault();
        st.commit('가구 이동', (p) => {
          const t2 = activeFurniture(p).find((x) => x.id === f.id);
          if (t2) {
            t2.x += d[0] * step;
            t2.y += d[1] * step;
          }
        });
      }
    });
  }
}

/** PNG 내보내기에 필요한 평면도 CSS 규칙 수집 (현재 테마 변수 포함) */
function collectPlanCss(): string {
  const rules: string[] = [];
  const cs = getComputedStyle(document.documentElement);
  const vars: string[] = [];
  for (let i = 0; i < cs.length; i++) {
    const name = cs[i];
    if (name.startsWith('--')) vars.push(`${name}:${cs.getPropertyValue(name)}`);
  }
  rules.push(`svg{${vars.join(';')}}`);
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule.cssText.includes('.plan2d') || /\.(room|wall|opening|fixture|furn|grid|glass|door|dist|measure)/.test(rule.cssText)) rules.push(rule.cssText);
      }
    } catch {
      /* cross-origin */
    }
  }
  return rules.join('\n');
}
