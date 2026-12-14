/**
 * 애플리케이션 상태 저장소.
 * - project: 원본 데이터 (저장 대상)
 * - selection / ui: 화면 상태 (저장 대상 아님)
 * 변경은 반드시 commit()/transaction 으로 수행해 실행 취소 기록과 렌더 갱신을 일관되게 한다.
 */
import { syncWallLengths } from '../models/wall';
import { History } from './history';
import { type Project, type Selection } from './project';

export type ViewMode = '2d' | '3d';
export type InteractionMode = 'view' | 'edit';
export type Tool = 'select' | 'measure' | 'wall';

export interface UIState {
  view: ViewMode;
  mode: InteractionMode;
  tool: Tool;
  /** 3D에서 특정 방만 집중 */
  focusRoomId: string | null;
  /** 구조(벽/꼭짓점) 드래그 편집 허용 */
  structureEdit: boolean;
  sheetOpen: boolean;
  panel: 'none' | 'list' | 'settings';
}

export type ChangeKind = 'project' | 'selection' | 'ui' | 'replace';
type Listener = (kind: ChangeKind) => void;

export class Store {
  project: Project;
  selection: Selection | null = null;
  ui: UIState = {
    view: '2d',
    mode: 'view', // 처음에는 보기 모드 (실수로 가구가 움직이지 않도록)
    tool: 'select',
    focusRoomId: null,
    structureEdit: false,
    sheetOpen: false,
    panel: 'none',
  };
  readonly history = new History(100);
  private listeners = new Set<Listener>();
  private txSnapshot: string | null = null;
  private txLabel = '';

  constructor(project: Project) {
    this.project = project;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(kind: ChangeKind): void {
    for (const l of this.listeners) l(kind);
  }

  /** 단일 변경: 직전 상태 기록 → 변경 → 알림 */
  commit(label: string, fn: (p: Project) => void): void {
    if (this.txSnapshot !== null) {
      fn(this.project);
      syncWallLengths(this.project);
      this.emit('project');
      return;
    }
    const before = JSON.stringify(this.project);
    fn(this.project);
    syncWallLengths(this.project);
    if (JSON.stringify(this.project) !== before) this.history.record(label, before);
    this.emit('project');
  }

  /** 드래그처럼 연속 변경: begin → live(…) 반복 → end (실행 취소 1단계) */
  begin(label: string): void {
    if (this.txSnapshot !== null) return;
    this.txSnapshot = JSON.stringify(this.project);
    this.txLabel = label;
  }

  live(fn: (p: Project) => void): void {
    fn(this.project);
    this.emit('project');
  }

  end(): void {
    if (this.txSnapshot === null) return;
    syncWallLengths(this.project);
    const now = JSON.stringify(this.project);
    if (now !== this.txSnapshot) this.history.record(this.txLabel, this.txSnapshot);
    this.txSnapshot = null;
    this.emit('project');
  }

  get inTransaction(): boolean {
    return this.txSnapshot !== null;
  }

  undo(): void {
    if (this.inTransaction) this.end();
    const snap = this.history.undo(JSON.stringify(this.project));
    if (snap) this.restore(snap);
  }

  redo(): void {
    const snap = this.history.redo(JSON.stringify(this.project));
    if (snap) this.restore(snap);
  }

  private restore(snap: string): void {
    this.project = JSON.parse(snap) as Project;
    if (this.selection && !this.exists(this.selection)) this.selection = null;
    this.emit('replace');
  }

  /** 다른 프로젝트로 교체 (불러오기/초기화). 실행 취소 기록 초기화 */
  replaceProject(p: Project): void {
    this.project = p;
    this.selection = null;
    this.ui.focusRoomId = null;
    this.history.clear();
    this.emit('replace');
  }

  /** 다른 기기에서 바뀐 같은 도면 받기 (실시간 공유). 선택·화면 상태는 유지, 실행 취소 기록은 초기화
   *  (되돌리기로 다른 사람의 변경을 지우지 않도록) */
  applyRemote(p: Project): void {
    this.project = p;
    this.history.clear();
    if (this.selection && !this.exists(this.selection)) this.selection = null;
    if (this.ui.focusRoomId && !p.rooms.some((r) => r.id === this.ui.focusRoomId)) this.ui.focusRoomId = null;
    this.emit('replace');
  }

  select(sel: Selection | null): void {
    const same = sel?.kind === this.selection?.kind && sel?.id === this.selection?.id;
    if (same) return;
    this.selection = sel;
    if (sel) this.ui.sheetOpen = true;
    this.emit('selection');
  }

  setUI(patch: Partial<UIState>): void {
    Object.assign(this.ui, patch);
    this.emit('ui');
  }

  exists(sel: Selection): boolean {
    const p = this.project;
    switch (sel.kind) {
      case 'vertex':
        return p.vertices.some((x) => x.id === sel.id);
      case 'wall':
        return p.walls.some((x) => x.id === sel.id);
      case 'room':
        return p.rooms.some((x) => x.id === sel.id);
      case 'opening':
        return p.openings.some((x) => x.id === sel.id);
      case 'fixture':
        return p.fixtures.some((x) => x.id === sel.id);
      case 'furniture':
        return p.scenarios.some((s) => s.id === p.activeScenarioId && s.furniture.some((f) => f.id === sel.id));
    }
  }
}
