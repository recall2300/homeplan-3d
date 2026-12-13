/**
 * 프로젝트 데이터 모델 (원본 구조 데이터).
 * - 모든 길이 단위는 mm
 * - 2D/3D 렌더러는 이 데이터만 읽고, 렌더링 객체는 저장하지 않는다.
 * - 평면 좌표: +x 오른쪽, +y 아래(화면 기준). 높이(z)는 바닥 0 기준 위쪽 +.
 */

export const SCHEMA_VERSION = 1;

export type MeasureStatus = 'unmeasured' | 'estimated' | 'measured';

export const MEASURE_STATUS_LABEL: Record<MeasureStatus, string> = {
  unmeasured: '미측정',
  estimated: '추정값',
  measured: '실측 완료',
};

/** 실측 상태를 가지는 수치 */
export interface Measured {
  value: number;
  status: MeasureStatus;
}

export interface Vertex {
  id: string;
  x: number;
  y: number;
}

export type WallKind = 'exterior' | 'interior' | 'virtual';

export const WALL_KIND_LABEL: Record<WallKind, string> = {
  exterior: '외벽',
  interior: '내벽',
  virtual: '가상 경계(벽 없음)',
};

export interface Wall {
  id: string;
  a: string; // 시작 꼭짓점 id
  b: string; // 끝 꼭짓점 id
  kind: WallKind;
  thickness: Measured;
  height: Measured;
  /** 벽 중심선 길이의 기록값. 형상과 다르고 status=measured이면 충돌 경고 */
  length: Measured;
  memo?: string;
}

export type RoomType =
  | 'living'
  | 'kitchen'
  | 'bedroom'
  | 'dressroom'
  | 'bathroom'
  | 'entrance'
  | 'hallway'
  | 'balcony'
  | 'utility'
  | 'storage'
  | 'other';

export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  living: '거실',
  kitchen: '주방/식당',
  bedroom: '침실',
  dressroom: '드레스룸',
  bathroom: '욕실',
  entrance: '현관',
  hallway: '복도',
  balcony: '발코니',
  utility: '다용도/보조',
  storage: '수납',
  other: '기타',
};

export interface TrayCeiling {
  enabled: boolean;
  height: Measured; // 바닥에서 우물천장 상단까지
  inset: number; // 벽면에서 우물천장 가장자리까지 거리
}

export interface Room {
  id: string;
  name: string;
  type: RoomType;
  /** 폴리곤 꼭짓점 id (순서대로). 공유 꼭짓점 사용 */
  vertexIds: string[];
  ceilingHeight: Measured;
  trayCeiling: TrayCeiling;
  /** 내부 가로/세로(벽면 기준) 기록값 */
  innerWidth: Measured;
  innerDepth: Measured;
  /** 실측 바닥 면적 (㎡). 0이면 미입력 */
  measuredArea: Measured;
  memo?: string;
}

export type OpeningType = 'door' | 'sliding' | 'window' | 'opening';

export const OPENING_TYPE_LABEL: Record<OpeningType, string> = {
  door: '여닫이문',
  sliding: '미닫이/슬라이딩문',
  window: '창문',
  opening: '개구부(문 없음)',
};

export interface Opening {
  id: string;
  type: OpeningType;
  wallId: string;
  /** 벽 시작점(a)에서 개구부 시작 모서리까지 거리 */
  offset: Measured;
  width: Measured;
  height: Measured;
  /** 바닥에서 개구부 하단까지 (문은 0) */
  sill: Measured;
  /** 경첩 위치: 개구부의 a쪽(start) 또는 b쪽(end) 모서리 */
  hinge: 'start' | 'end';
  /** 열리는 방향: 벽 a→b 방향 기준 법선 (+1 / -1) */
  side: 1 | -1;
  name?: string;
  memo?: string;
}

export type FixtureType =
  | 'outlet'
  | 'lan'
  | 'switch'
  | 'aircon'
  | 'closet'
  | 'counter'
  | 'pipe'
  | 'column'
  | 'other';

export const FIXTURE_TYPE_LABEL: Record<FixtureType, string> = {
  outlet: '콘센트',
  lan: '랜포트',
  switch: '전등 스위치',
  aircon: '에어컨',
  closet: '붙박이장/수납',
  counter: '싱크대/카운터',
  pipe: '배관/샤프트',
  column: '기둥/돌출벽',
  other: '기타 설비',
};

export interface Fixture {
  id: string;
  type: FixtureType;
  name: string;
  x: number; // 중심
  y: number;
  z: number; // 하단 높이
  w: number;
  d: number;
  h: number;
  rotation: number; // 도(°), 시계 방향
  color: string;
  status: MeasureStatus;
  memo?: string;
}

export interface Furniture {
  id: string;
  presetKey: string;
  name: string;
  brand?: string;
  product?: string;
  w: number; // 가로
  d: number; // 세로(깊이)
  h: number; // 높이
  x: number; // 중심 X
  y: number; // 중심 Y
  z: number; // 바닥에서 하단까지 높이 (다른 가구 위에 올릴 때 사용)
  rotation: number; // 도(°), 시계 방향
  color: string;
  price?: number;
  url?: string;
  memo?: string;
  locked: boolean;
  /** 동선 여유 검사 대상 여부 (의자 등은 false) */
  clearanceCheck: boolean;
  /** 충돌 검사에서 제외할 가구 id (침대 프레임 + 매트리스 등) */
  ignoreCollisionWith: string[];
}

export interface Scenario {
  id: string;
  name: string;
  furniture: Furniture[];
}

export type ThemeSetting = 'system' | 'light' | 'dark';

export interface ReferenceImage {
  src: string; // 상대 경로 또는 data URL
  x: number; // 이미지 좌상단 (mm)
  y: number;
  width: number; // mm
  height: number; // mm
  opacity: number; // 0~1
  visible: boolean;
}

export interface Settings {
  theme: ThemeSetting;
  gridSize: number; // 격자 간격 mm
  showGrid: boolean;
  snapGrid: boolean;
  snapStep: number; // 스냅 간격 mm
  snapWall: boolean;
  showDimensions: boolean;
  /** 모든 벽 길이 표시 (false면 선택한 벽/방의 벽만) */
  showAllWallDims: boolean;
  showFurniture: boolean;
  showCeiling: boolean;
  showWalls: boolean;
  /** 3D 시각화 전용 벽 높이(mm). null이면 실제 높이 사용. 실제 치수 데이터와 분리 */
  wallDisplayHeight: number | null;
  wallOpacity: number; // 0.1~1
  /** 최소 동선 여유 (mm) */
  clearanceMin: number;
}

export interface ProjectInfo {
  name: string;
  address: string;
  memo: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  schemaVersion: number;
  id: string;
  info: ProjectInfo;
  units: 'mm';
  defaultCeilingHeight: Measured;
  vertices: Vertex[];
  walls: Wall[];
  rooms: Room[];
  openings: Opening[];
  fixtures: Fixture[];
  scenarios: Scenario[];
  activeScenarioId: string;
  referenceImage: ReferenceImage | null;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  gridSize: 500,
  showGrid: true,
  snapGrid: true,
  snapStep: 50,
  snapWall: true,
  showDimensions: true,
  showAllWallDims: false,
  showFurniture: true,
  showCeiling: false,
  showWalls: true,
  wallDisplayHeight: null,
  wallOpacity: 1,
  clearanceMin: 600,
};

let idCounter = 0;
/** 충돌 가능성이 매우 낮은 짧은 고유 ID */
export function uid(prefix: string): string {
  idCounter = (idCounter + 1) % 1679616;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}

export function m(value: number, status: MeasureStatus = 'estimated'): Measured {
  return { value, status };
}

export function cloneProject(p: Project): Project {
  return JSON.parse(JSON.stringify(p)) as Project;
}

export function activeScenario(p: Project): Scenario {
  return p.scenarios.find((s) => s.id === p.activeScenarioId) ?? p.scenarios[0];
}

export function activeFurniture(p: Project): Furniture[] {
  return activeScenario(p)?.furniture ?? [];
}

export function vertexMap(p: Project): Map<string, Vertex> {
  return new Map(p.vertices.map((v) => [v.id, v]));
}

/** 모든 객체에서 id로 찾기 (선택/표시용) */
export type EntityKind = 'vertex' | 'wall' | 'room' | 'opening' | 'fixture' | 'furniture';

export interface Selection {
  kind: EntityKind;
  id: string;
}

export function findEntity(p: Project, sel: Selection): unknown {
  switch (sel.kind) {
    case 'vertex':
      return p.vertices.find((v) => v.id === sel.id);
    case 'wall':
      return p.walls.find((w) => w.id === sel.id);
    case 'room':
      return p.rooms.find((r) => r.id === sel.id);
    case 'opening':
      return p.openings.find((o) => o.id === sel.id);
    case 'fixture':
      return p.fixtures.find((f) => f.id === sel.id);
    case 'furniture':
      return activeFurniture(p).find((f) => f.id === sel.id);
  }
}

export function createEmptyProject(name = '새 프로젝트'): Project {
  const now = new Date().toISOString();
  const scenarioId = uid('sc');
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid('prj'),
    info: { name, address: '', memo: '', createdAt: now, updatedAt: now },
    units: 'mm',
    defaultCeilingHeight: m(2300),
    vertices: [],
    walls: [],
    rooms: [],
    openings: [],
    fixtures: [],
    scenarios: [{ id: scenarioId, name: 'A안', furniture: [] }],
    activeScenarioId: scenarioId,
    referenceImage: null,
    settings: { ...DEFAULT_SETTINGS },
  };
}
