import { describe, expect, it } from 'vitest';
import { fixDressroomFromPhotos } from '../src/core/fixes';
import { applySolve, solveMeasurements } from '../src/core/measure-solver';
import { loadDefault } from './helpers';

/** 사진 확인 전(이전 기본 도면) 상태로 되돌린 데이터 */
function oldStyle() {
  const p = loadDefault();
  const op3 = p.openings.find((o) => o.id === 'op3')!;
  op3.type = 'opening';
  op3.name = '드레스룸 입구';
  op3.offset.value = 500;
  op3.width.value = 900;
  const op4 = p.openings.find((o) => o.id === 'op4')!;
  op4.wallId = 'w33'; // 이전 위치: 안방 북쪽 벽(욕실 앞, x 1700~3500)
  op4.offset.value = 100;
  const st = p.rooms.find((r) => r.id === 'room_storage1')!;
  st.name = '안방 수납 (추정)';
  st.type = 'storage';
  p.fixtures = p.fixtures.filter((f) => !['switch', 'outlet'].includes(f.type) && !f.name.includes('에어컨 배관'));
  p.openings.find((o) => o.id === 'op5')!.name = '안방 수납 문';
  return p;
}

const pick = (o: { wallId: string; type: string; offset: { value: number }; width: { value: number }; hinge: string; side: number }) => ({
  wallId: o.wallId, type: o.type, offset: o.offset.value, width: o.width.value, hinge: o.hinge, side: o.side,
});

describe('사진 기준 구조 보정', () => {
  it('새 기본 도면에는 아무것도 바꾸지 않음 (멱등)', () => {
    expect(fixDressroomFromPhotos(loadDefault())).toEqual([]);
  });

  it('이전 도면을 보정하면 새 기본 도면과 같은 문 배치가 됨', () => {
    const p = oldStyle();
    const changes = fixDressroomFromPhotos(p);
    expect(changes.length).toBe(4); // 붙박이장 색은 이미 새 값
    const d = loadDefault();
    for (const id of ['op3', 'op4']) {
      expect(pick(p.openings.find((o) => o.id === id)!), id).toEqual(pick(d.openings.find((o) => o.id === id)!));
    }
    expect(p.rooms.find((r) => r.id === 'room_storage1')!.name).toBe('대피공간');
    const sw = (q: typeof p) => q.fixtures.filter((f) => ['switch', 'outlet', 'aircon'].includes(f.type)).map((f) => [f.name, f.x, f.y, f.z, f.w, f.d, f.h]).sort();
    expect(sw(p)).toEqual(sw(d));
    expect(fixDressroomFromPhotos(p)).toEqual([]); // 두 번째는 변경 없음
  });

  it('실측 반영으로 기준선이 옮겨진 뒤에도 현재 형상 기준으로 배치', () => {
    const p = oldStyle();
    const r = solveMeasurements(p, { kind: 'roomW', id: 'room_dress', value: 1900 });
    applySolve(p, r, { kind: 'roomW', id: 'room_dress', value: 1900 }, 'measured');
    const before = structuredClone(p.vertices);
    fixDressroomFromPhotos(p);
    expect(p.vertices).toEqual(before); // 꼭짓점은 건드리지 않음
    const op4 = p.openings.find((o) => o.id === 'op4')!;
    expect(op4.type).toBe('door');
    expect(op4.width.value).toBe(700);
  });
});

describe('안방 사진 설비', () => {
  it('이전 보정의 1개짜리 스위치를 2개짜리로 교체하고 콘센트 추가', () => {
    const p = loadDefault();
    p.fixtures = p.fixtures.filter((f) => !f.name.startsWith('안방 ') || f.type === 'closet');
    p.fixtures.push({ id: 'fx_ph1', type: 'switch', name: '안방 조명 스위치', x: 4040, y: 5460, z: 1050, w: 20, d: 120, h: 120, rotation: 0, color: '#c9c9c9', status: 'estimated' });
    const ch = fixDressroomFromPhotos(p);
    expect(ch.some((c) => c.includes('2개로'))).toBe(true);
    expect(p.fixtures.filter((f) => f.name === '안방 스위치 (2개)').length).toBe(1);
    expect(p.fixtures.filter((f) => f.type === 'outlet' && f.name.startsWith('안방')).length).toBe(3);
    expect(fixDressroomFromPhotos(p)).toEqual([]);
  });
});
