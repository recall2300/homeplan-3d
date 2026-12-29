import { describe, expect, it } from 'vitest';
import { structureIssues } from '../src/core/constraints';
import { applyPhotoFixes } from '../src/core/fixes';
import { planReconcile } from '../src/core/measure-solver';
import { applyUserMeasurements, USER_CEILINGS, USER_FIXTURES, USER_MEASUREMENTS } from '../src/core/measurements';
import type { Project } from '../src/core/project';
import { roomSize } from '../src/models/room';
import { validatePlacement } from '../src/validation/placement';
import { parseProjectJson } from '../src/storage/storage';
import { loadDefault } from './helpers';
import sharedJson from './fixtures/old-saved-project.json';

const loadShared = (): Project => parseProjectJson(JSON.stringify(sharedJson))!;

function expectAllMeasured(p: Project): void {
  for (const m of USER_MEASUREMENTS) {
    const r = p.rooms.find((x) => x.id === m.room)!;
    const s = roomSize(p, r);
    expect(Math.abs((m.dim === 'w' ? s.innerWidth : s.innerDepth) - m.value), `${m.room} ${m.dim}`).toBeLessThan(1);
    expect((m.dim === 'w' ? r.innerWidth : r.innerDepth).status).toBe('measured');
  }
  for (const c of USER_CEILINGS) expect(p.rooms.find((x) => x.id === c.room)!.ceilingHeight).toEqual({ value: c.value, status: 'measured' });
  for (const f of USER_FIXTURES) {
    const fx = p.fixtures.find((x) => x.id === f.id)!;
    expect([fx.w, fx.d, fx.status]).toEqual([f.w, f.d, 'measured']);
  }
}

describe('사용자 실측값 (채팅으로 받은 값이 기준)', () => {
  it('기본 도면에 적용하면 모든 실측값이 맞고 구조 경고가 없다', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    expect(applyUserMeasurements(p).length).toBeGreaterThan(0);
    expectAllMeasured(p);
    expect(structureIssues(p)).toEqual([]);
    expect(planReconcile(p)).toBeNull();
  });

  it('두 번 적용해도 바뀌지 않는다 (멱등)', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    const snap = JSON.stringify(p);
    expect(applyUserMeasurements(p)).toEqual([]);
    expect(JSON.stringify(p)).toBe(snap);
  });

  it('예전 공유본(기기 저장 데이터 예시)에는 주방 실측·가전·에어드레서만 새로 반영된다', () => {
    const p = loadShared();
    expect(applyPhotoFixes(p)).toEqual([]);
    const first = applyUserMeasurements(p);
    expect(first.every((c) => /아일랜드|냉장고장|삼성 가전|에어드레서|거실 창/.test(c))).toBe(true);
    expect(applyUserMeasurements(p)).toEqual([]);
    expectAllMeasured(p);
  });

  it('주방 실측: 아일랜드 1160×680×860, 냉장고장 두 칸 각 폭 1060·깊이 620·높이 1900', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    const fx = (n: string) => p.fixtures.find((f) => f.name === n)!;
    expect([fx('아일랜드 (전기레인지)').w, fx('아일랜드 (전기레인지)').d, fx('아일랜드 (전기레인지)').h]).toEqual([680, 1160, 860]);
    const ys = ['냉장고장 옆판', '냉장고장 칸막이', '냉장고장 끝 옆판'].map((n) => fx(n).y);
    expect(Math.round(ys[1] - ys[0] - 20)).toBe(1060);
    expect(Math.round(ys[2] - ys[1] - 20)).toBe(1060);
    expect([fx('냉장고장 옆판').w, fx('냉장고장 옆판').h, fx('냉장고장 상부장').z]).toEqual([620, 1900, 1900]);
    expect(structureIssues(p)).toEqual([]);
  });

  it('삼성 가전은 한 번만 놓고, 지워도 다시 넣지 않는다', () => {
    const p = loadDefault();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    const sc = p.scenarios.find((s) => s.id === p.activeScenarioId)!;
    const ids = sc.furniture.filter((f) => f.id.startsWith('fu_appl_')).map((f) => f.id).sort();
    expect(ids).toEqual(['fu_appl_airdresser', 'fu_appl_fridge', 'fu_appl_induction', 'fu_appl_purifier', 'fu_appl_robot', 'fu_appl_washer']);
    sc.furniture = sc.furniture.filter((f) => f.id !== 'fu_appl_washer');
    expect(applyUserMeasurements(p)).toEqual([]);
    expect(sc.furniture.some((f) => f.id === 'fu_appl_washer')).toBe(false);
  });

  it('거실 창 실측(폭 3000·높이 2100·창턱 250, 위 커튼박스 100, TV 쪽 450·소파 쪽 420), 한 번만', () => {
    for (const p of [loadDefault(), loadShared()]) {
      applyPhotoFixes(p);
      applyUserMeasurements(p);
      const o = p.openings.find((x) => x.id === 'op19')!;
      expect(o.width).toEqual({ value: 3000, status: 'measured' });
      expect([o.height, o.sill]).toEqual([{ value: 2100, status: 'measured' }, { value: 250, status: 'measured' }]);
      expect(p.walls.find((w) => w.id === o.wallId)!.height.value).toBe(2450);
      expect(p.rooms.find((r) => r.id === 'room_living')!.memo).toContain('커튼박스');
      const w = p.walls.find((x) => x.id === o.wallId)!;
      const ax = p.vertices.find((v) => v.id === w.a)!.x;
      const size = roomSize(p, p.rooms.find((x) => x.id === 'room_living')!);
      const east = size.maxX - size.tRight / 2 - (ax - o.offset.value);
      const west = ax - o.offset.value - 3000 - (size.minX + size.tLeft / 2);
      expect(Math.abs(east - 450)).toBeLessThanOrEqual(1);
      expect(Math.abs(west - 420)).toBeLessThanOrEqual(1);
      // 직전 배포본(메모에 레일 내장이라고 적힌 것)도 새 메모 한 줄로 바뀜
      const living = p.rooms.find((x) => x.id === 'room_living')!;
      living.memo = living.memo!.split('\n').map((l) => (l.startsWith('남쪽 창 실측') ? '남쪽 창 실측: 폭 3000. 커튼박스(커튼 레일 내장, 사진).' : l)).join('\n');
      applyUserMeasurements(p);
      expect(living.memo).not.toContain('레일 내장');
      expect(living.memo!.match(/남쪽 창 실측/g)).toHaveLength(1);
      expect(applyUserMeasurements(p)).toEqual([]);
      expect(structureIssues(p)).toEqual([]);
    }
  });

  it('에어드레서는 작은방 2 서쪽 벽에 한 번만, 방문 열림·다른 가구와 겹치지 않게', () => {
    const p = loadShared();
    applyPhotoFixes(p);
    applyUserMeasurements(p);
    const sc = p.scenarios.find((s) => s.id === p.activeScenarioId)!;
    const a = sc.furniture.find((f) => f.id === 'fu_appl_airdresser')!;
    expect([a.w, a.d, a.h, a.rotation, a.color]).toEqual([595, 595, 1960, 270, '#b8bdc2']);
    // 처음 배포본(흰색)으로 이미 놓인 기기 데이터는 크리스탈 미러로 한 번 바뀜
    a.color = '#ecebe6';
    expect(applyUserMeasurements(p)).toEqual(['에어드레서 색상: 크리스탈 미러']);
    expect(a.color).toBe('#b8bdc2');
    expect(a.name).toContain('크리스탈 미러');
    expect(applyUserMeasurements(p)).toEqual([]);
    expect(a.x - 595 / 2).toBeCloseTo(10540 + 50 + 20);
    expect(a.y - 595 / 2).toBeGreaterThanOrEqual(5714.9 + 50 + 900);
    const issues = validatePlacement(p).issues.filter((i) => i.furnitureId === a.id && i.severity === 'error');
    expect(issues).toEqual([]);
    sc.furniture = sc.furniture.filter((f) => f.id !== a.id);
    expect(applyUserMeasurements(p)).toEqual([]);
    expect(sc.furniture.some((f) => f.id === a.id)).toBe(false);
  });

  it('예전 실측값이 저장된 기기 데이터도 새 값으로 바뀐다', () => {
    const p = loadShared();
    const r = p.rooms.find((x) => x.id === 'room_bed1')!;
    r.innerDepth = { value: 2570, status: 'measured' };
    expect(applyUserMeasurements(p)).toContain('작은방 1 세로 2,595');
    expectAllMeasured(p);
  });
});

describe('기본 도면 = 예전 공유본', () => {
  it('새 프로젝트(기본 도면 + 보정 + 실측)와 공유본의 구조가 같다', () => {
    const d = loadDefault();
    applyPhotoFixes(d);
    applyUserMeasurements(d);
    const s = loadShared();
    applyUserMeasurements(s); // 공유본 이후에 받은 실측(주방)도 같은 방식으로 반영
    const pts = (p: Project) => p.vertices.map((v) => `${v.id}:${Math.round(v.x)},${Math.round(v.y)}`).sort();
    expect(pts(s)).toEqual(pts(d));
    const fx = (p: Project) => p.fixtures.map((f) => `${f.name}:${Math.round(f.x)},${Math.round(f.y)},${f.w},${f.d}`).sort();
    expect(fx(s)).toEqual(fx(d));
    expect(s.info.name).toBe('우리집');
  });
});
