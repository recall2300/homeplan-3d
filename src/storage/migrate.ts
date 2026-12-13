/**
 * 스키마 마이그레이션. 새 schemaVersion을 추가할 때:
 * 1) project.ts 의 SCHEMA_VERSION 증가
 * 2) MIGRATIONS 에 (이전 버전 → 다음 버전) 변환 함수 추가
 * 3) tests/storage.test.ts 에 이전 버전 샘플 불러오기 테스트 추가
 */
import { DEFAULT_SETTINGS, SCHEMA_VERSION } from '../core/project';

type AnyObj = Record<string, unknown>;

const MIGRATIONS: Record<number, (d: AnyObj) => AnyObj> = {
  // 예) 1: (d) => ({ ...d, schemaVersion: 2, newField: ... }),
};

export function migrate(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) return data;
  let d = data as AnyObj;
  let ver = typeof d.schemaVersion === 'number' ? d.schemaVersion : 0;
  if (ver > SCHEMA_VERSION) {
    throw new Error(
      `이 파일은 더 새로운 버전(schemaVersion ${ver})에서 만들어졌습니다. 앱을 업데이트한 뒤 불러오세요.`,
    );
  }
  while (ver < SCHEMA_VERSION) {
    const fn = MIGRATIONS[ver];
    if (!fn) break;
    d = fn(d);
    ver = d.schemaVersion as number;
  }
  // 누락된 설정값은 기본값으로 보완 (하위 호환)
  if (typeof d.settings === 'object' && d.settings !== null) {
    d.settings = { ...DEFAULT_SETTINGS, ...(d.settings as AnyObj) };
  }
  return d;
}
