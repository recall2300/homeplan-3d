import { describe, expect, it } from 'vitest';
import { applyPhotoFixes, fixBed1FromPhotos, fixBed2FromPhotos, fixDressroomFromPhotos, fixLivingKitchenFromPhotos } from '../src/core/fixes';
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
    const sw = (q: typeof p) => q.fixtures.filter((f) => ['switch', 'outlet', 'aircon'].includes(f.type) && /^(안방|대피공간)/.test(f.name)).map((f) => [f.name, f.x, f.y, f.z, f.w, f.d, f.h]).sort();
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

/** 주방·거실·다용도실 사진 확인 전(이전 기본 도면) 상태 */
const LDK_NEW = /^(주방 (키큰장|상부장|콘센트)|냉장고장|거실 |복도 스위치|가스 계량기|세탁기 수전|다용도실 하부)/;
function oldLdk() {
  const p = loadDefault();
  p.fixtures = p.fixtures.filter((f) => !LDK_NEW.test(f.name));
  const set = (name: string, nn: string, r: number[]) => {
    const f = p.fixtures.find((x) => x.name === name)!;
    Object.assign(f, { name: nn, x: (r[0] + r[2]) / 2, y: (r[1] + r[3]) / 2, w: r[2] - r[0], d: r[3] - r[1], color: '#e8e2d6' });
  };
  set('주방 장식장 (유리)', '주방 붙박이장', [7650, 2000, 8150, 4100]);
  set('주방 싱크대', '주방 싱크대', [4850, 100, 8150, 700]);
  set('아일랜드 (전기레인지)', '아일랜드/식탁 (평면도 표기)', [5500, 1950, 6100, 2900]);
  const d = p.openings.find((o) => o.name === '다용도실 접이문')!;
  Object.assign(d, { type: 'door', name: '다용도실 문', offset: { value: 100, status: 'estimated' }, width: { value: 600, status: 'estimated' }, hinge: 'end', side: 1 });
  const ut = p.rooms.find((r) => r.id === 'room_utility2')!;
  ut.name = '다용도실 (추정)';
  delete ut.memo;
  const lv = p.rooms.find((r) => r.id === 'room_living')!;
  lv.trayCeiling = { enabled: false, height: { value: 2400, status: 'unmeasured' }, inset: 400 };
  delete lv.memo;
  return p;
}

const fx = (q: ReturnType<typeof loadDefault>) =>
  q.fixtures.map((f) => [f.name, f.type, f.x, f.y, f.z, f.w, f.d, f.h, f.color].join('|')).sort();

describe('주방·거실·다용도실 사진 보정', () => {
  it('새 기본 도면에는 아무것도 바꾸지 않음', () => {
    expect(applyPhotoFixes(loadDefault())).toEqual([]);
  });

  it('이전 도면을 보정하면 새 기본 도면과 같아짐 (두 번째는 변경 없음)', () => {
    const p = oldLdk();
    const before = structuredClone(p.vertices);
    expect(fixLivingKitchenFromPhotos(p).length).toBeGreaterThan(0);
    const d = loadDefault();
    expect(fx(p)).toEqual(fx(d));
    const pick = (q: typeof p) => {
      const o = q.openings.find((x) => x.name === '다용도실 접이문')!;
      return [o.wallId, o.type, o.offset.value, o.width.value, o.hinge, o.side];
    };
    expect(pick(p)).toEqual(pick(d));
    for (const id of ['room_utility2', 'room_living']) {
      const a = p.rooms.find((r) => r.id === id)!;
      const b = d.rooms.find((r) => r.id === id)!;
      expect([a.name, a.memo, a.trayCeiling.enabled, a.trayCeiling.inset]).toEqual([b.name, b.memo, b.trayCeiling.enabled, b.trayCeiling.inset]);
    }
    expect(p.vertices).toEqual(before);
    expect(fixLivingKitchenFromPhotos(p)).toEqual([]);
  });

  it('사용자가 끈 우물천장·지운 설비를 다시 만들지 않음', () => {
    const p = loadDefault();
    p.rooms.find((r) => r.id === 'room_living')!.trayCeiling.enabled = false;
    p.fixtures = p.fixtures.filter((f) => f.name !== '거실 콘센트 (창 쪽)');
    expect(fixLivingKitchenFromPhotos(p)).toEqual([]);
  });

  it('실측으로 주방 폭이 바뀌어도 동쪽 냉장고장은 동쪽 벽에 붙음', () => {
    const p = oldLdk();
    const r = solveMeasurements(p, { kind: 'roomW', id: 'room_kitchen', value: 4300 });
    applySolve(p, r, { kind: 'roomW', id: 'room_kitchen', value: 4300 }, 'measured');
    fixLivingKitchenFromPhotos(p);
    const kb = p.rooms.find((x) => x.id === 'room_kitchen')!;
    const xs = kb.vertexIds.map((id) => p.vertices.find((v) => v.id === id)!.x);
    const maxX = Math.max(...xs);
    const cab = p.fixtures.find((f) => f.name === '주방 장식장 (유리)')!;
    expect(cab.x + cab.w / 2).toBeCloseTo(maxX - 50, 0);
  });
});

describe('작은방1 사진 보정', () => {
  it('이전 도면 → 새 기본 도면과 같아짐, 두 번째는 변경 없음', () => {
    const p = loadDefault();
    p.fixtures = p.fixtures.filter((f) => !f.name.startsWith('작은방1'));
    const w = p.openings.find((o) => o.name === '작은방1 창')!;
    w.sill.value = 900;
    w.height.value = 1200;
    expect(fixBed1FromPhotos(p).length).toBe(2);
    expect(fx(p)).toEqual(fx(loadDefault()));
    const d = loadDefault().openings.find((o) => o.name === '작은방1 창')!;
    expect([w.sill.value, w.height.value]).toEqual([d.sill.value, d.height.value]);
    expect(fixBed1FromPhotos(p)).toEqual([]);
  });

  it('실측한 창 높이는 바꾸지 않음', () => {
    const p = loadDefault();
    const w = p.openings.find((o) => o.name === '작은방1 창')!;
    w.sill = { value: 900, status: 'measured' };
    w.height = { value: 1200, status: 'measured' };
    expect(fixBed1FromPhotos(p)).toEqual([]);
  });
});

describe('작은방2 사진 보정', () => {
  it('이전 도면 → 새 기본 도면과 같아짐, 두 번째는 변경 없음', () => {
    const p = loadDefault();
    p.fixtures = p.fixtures.filter((f) => !f.name.startsWith('작은방2') || f.type === 'closet');
    const c = p.fixtures.find((f) => f.name === '작은방2 붙박이장')!;
    Object.assign(c, { x: 13525, y: 6125, w: 1450, d: 650, color: '#d8cdb9' });
    const w = p.openings.find((o) => o.name === '작은방2 창')!;
    w.sill.value = 900;
    w.height.value = 1200;
    expect(fixBed2FromPhotos(p).length).toBe(3);
    const d = loadDefault();
    expect(fx(p)).toEqual(fx(d));
    expect(c.memo).toBeTruthy();
    const dw = d.openings.find((o) => o.name === '작은방2 창')!;
    expect([w.sill.value, w.height.value]).toEqual([dw.sill.value, dw.height.value]);
    expect(fixBed2FromPhotos(p)).toEqual([]);
  });
});
