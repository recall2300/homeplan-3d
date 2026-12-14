import { describe, expect, it } from 'vitest';
import { structureIssues } from '../src/core/constraints';
import { applyPhotoFixes } from '../src/core/fixes';
import { planReconcile } from '../src/core/measure-solver';
import { applyUserMeasurements, USER_CEILINGS, USER_FIXTURES, USER_MEASUREMENTS } from '../src/core/measurements';
import type { Project } from '../src/core/project';
import { roomSize } from '../src/models/room';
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

  it('예전 공유본(기기 저장 데이터 예시)도 이미 최신 실측값이다', () => {
    const p = loadShared();
    expect(applyPhotoFixes(p)).toEqual([]);
    expect(applyUserMeasurements(p)).toEqual([]);
    expectAllMeasured(p);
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
    const pts = (p: Project) => p.vertices.map((v) => `${v.id}:${Math.round(v.x)},${Math.round(v.y)}`).sort();
    expect(pts(s)).toEqual(pts(d));
    const fx = (p: Project) => p.fixtures.map((f) => `${f.name}:${Math.round(f.x)},${Math.round(f.y)},${f.w},${f.d}`).sort();
    expect(fx(s)).toEqual(fx(d));
    expect(s.info.name).toBe('우리집');
  });
});
