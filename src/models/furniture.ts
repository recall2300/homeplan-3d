import { type Polygon, rectCorners } from '../core/geometry';
import { type Fixture, type Furniture, uid } from '../core/project';
import { type FurniturePreset, PRESETS } from '../furniture/presets';

export function furnitureCorners(f: Pick<Furniture, 'x' | 'y' | 'w' | 'd' | 'rotation'>): Polygon {
  return rectCorners(f.x, f.y, f.w, f.d, f.rotation);
}

export function createFurniture(preset: FurniturePreset, x: number, y: number): Furniture {
  return {
    id: uid('f'),
    presetKey: preset.key,
    name: preset.name,
    w: preset.w,
    d: preset.d,
    h: preset.h,
    x: Math.round(x),
    y: Math.round(y),
    z: preset.z ?? 0,
    rotation: 0,
    color: preset.color,
    locked: false,
    clearanceCheck: preset.clearanceCheck ?? true,
    ignoreCollisionWith: [],
  };
}

export function presetByKey(key: string): FurniturePreset | undefined {
  return PRESETS.find((p) => p.key === key);
}

export function duplicateFurniture(f: Furniture): Furniture {
  return {
    ...JSON.parse(JSON.stringify(f)),
    id: uid('f'),
    name: f.name,
    x: f.x + 200,
    y: f.y + 200,
    locked: false,
    ignoreCollisionWith: [],
  };
}

/** 고정 설비 중 가구 배치 장애물로 취급하는 유형 */
export function fixtureIsObstacle(f: Fixture): boolean {
  return !['outlet', 'lan', 'switch'].includes(f.type);
}

export function fixtureCorners(f: Fixture): Polygon {
  return rectCorners(f.x, f.y, f.w, f.d, f.rotation);
}

/** a 위에 b를 올려놓기: b.z = a.z + a.h 로 맞추고 서로 충돌 예외 등록 */
export function stackOn(base: Furniture, top: Furniture): void {
  top.z = base.z + base.h;
  if (!top.ignoreCollisionWith.includes(base.id)) top.ignoreCollisionWith.push(base.id);
  if (!base.ignoreCollisionWith.includes(top.id)) base.ignoreCollisionWith.push(top.id);
}

export function isIgnoredPair(a: Furniture, b: Furniture): boolean {
  return a.ignoreCollisionWith.includes(b.id) || b.ignoreCollisionWith.includes(a.id);
}
