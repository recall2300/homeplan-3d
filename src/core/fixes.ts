/**
 * 실제 집 사진으로 확인한 구조 보정 (기존 사용자 데이터에 1회 적용, DOM 비의존).
 * - 조건이 맞을 때만 바꾸므로 여러 번 호출해도 안전(멱등).
 * - 꼭짓점/실측값은 건드리지 않고 문 종류·위치·이름만 바꾼다.
 * - 현재 형상(실측 반영으로 기준선이 옮겨졌을 수 있음)을 기준으로 위치를 다시 계산한다.
 */
import { bbox } from './geometry';
import type { Fixture, Opening, Project } from './project';
import { roomPolygon } from '../models/room';
import { wallGeom } from '../models/wall';

const TOL = 1;

/** 사진 확인(2026-12): 드레스룸 입구 문, 안방 욕실 문 위치, 대피공간 */
export function fixDressroomFromPhotos(p: Project): string[] {
  const changes: string[] = [];
  const dress = p.rooms.find((r) => r.id === 'room_dress');
  const bath = p.rooms.find((r) => r.id === 'room_master_bath');
  if (!dress || !bath) return changes;
  const db = bbox(roomPolygon(p, dress));
  const bb = bbox(roomPolygon(p, bath));

  /** 벽 위 두 점(평면 좌표)으로 offset/hinge/side 설정 */
  const place = (o: Opening, wallId: string, hingePt: { x: number; y: number }, endPt: { x: number; y: number }, toward: { x: number; y: number }) => {
    const w = p.walls.find((x) => x.id === wallId)!;
    const g = wallGeom(p, w);
    const along = (q: { x: number; y: number }) => (q.x - g.a.x) * g.dir.x + (q.y - g.a.y) * g.dir.y;
    const th = along(hingePt);
    const te = along(endPt);
    o.wallId = wallId;
    o.offset = { value: Math.round(Math.min(th, te)), status: 'estimated' };
    o.width = { value: Math.round(Math.abs(te - th)), status: o.width.status === 'measured' ? 'estimated' : o.width.status };
    o.hinge = th <= te ? 'start' : 'end';
    const mx = (hingePt.x + endPt.x) / 2;
    const my = (hingePt.y + endPt.y) / 2;
    o.side = (toward.x - mx) * g.normal.x + (toward.y - my) * g.normal.y >= 0 ? 1 : -1;
  };

  // 1) 드레스룸 입구: 문 없는 개구부 → 왼쪽 경첩 문 (드레스룸 쪽으로 열림)
  const entry = p.openings.find((o) => o.id === 'op3');
  if (entry && entry.type === 'opening') {
    const w = p.walls.find((x) => x.id === entry.wallId);
    if (w) {
      const g = wallGeom(p, w);
      if (Math.abs(g.a.y - g.b.y) <= TOL) {
        const y = g.a.y;
        entry.type = 'door';
        entry.name = '드레스룸 문';
        place(entry, w.id, { x: db.minX + 600, y }, { x: db.minX + 1450, y }, { x: db.minX + 1000, y: y - 450 });
        changes.push('드레스룸 입구를 문(드레스룸 쪽으로 열림)으로 변경');
      }
    }
  }

  // 2) 안방 욕실 문: 안방 벽 → 드레스룸 안, 입구 바로 옆 (욕실 쪽으로 열림)
  const bathDoor = p.openings.find((o) => o.id === 'op4');
  if (bathDoor) {
    const x = bb.minX;
    const hingeY = bb.maxY - 150;
    const endY = hingeY - 700;
    const target = p.walls.find((w) => {
      if (w.kind === 'virtual') return false;
      const g = wallGeom(p, w);
      const ys = [g.a.y, g.b.y].sort((a, b) => a - b);
      return Math.abs(g.a.x - x) <= TOL && Math.abs(g.b.x - x) <= TOL && ys[0] <= endY + TOL && ys[1] >= hingeY - TOL;
    });
    if (target && bathDoor.wallId !== target.id) {
      place(bathDoor, target.id, { x, y: hingeY }, { x, y: endY }, { x: x + 450, y: (hingeY + endY) / 2 });
      changes.push('안방 욕실 문을 드레스룸 안쪽(입구 옆)으로 이동');
    }
  }

  // 3) 안방 수납(추정) → 대피공간
  const storage = p.rooms.find((r) => r.id === 'room_storage1');
  if (storage && storage.name === '안방 수납 (추정)') {
    storage.name = '대피공간';
    storage.type = 'utility';
    for (const o of p.openings) {
      if (o.name === '안방 수납 문') o.name = '대피공간 문';
      if (o.name === '안방 수납 창') o.name = '대피공간 창';
    }
    changes.push('‘안방 수납’을 ‘대피공간’으로 변경');
  }
  // 4) 드레스룸 붙박이장: 사진상 흰색 평판 문
  const closet = p.fixtures.find((f) => f.name === '드레스룸 붙박이장' && f.color.toLowerCase() === '#d8cdb9');
  if (closet) {
    closet.color = '#eeebe3';
    changes.push('드레스룸 붙박이장 색을 흰색으로');
  }
  // 5) 사진으로 확인한 스위치 (같은 이름이 없을 때만 추가, 현재 방 위치 기준)
  const master = p.rooms.find((r) => r.id === 'room_master');
  if (master) {
    const mb = bbox(roomPolygon(p, master));
    const add = (name: string, x0: number, y0: number, x1: number, y1: number, h: number, color: string, type: Fixture['type'] = 'switch', z = 1050) => {
      if (p.fixtures.some((f) => f.name === name)) return false;
      let n = 1;
      while (p.fixtures.some((f) => f.id === `fx_ph${n}`)) n++;
      p.fixtures.push({
        id: `fx_ph${n}`, type, name, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z,
        w: x1 - x0, d: y1 - y0, h, rotation: 0, color, status: 'estimated', memo: '사진 기준 위치(추정)',
      });
      return true;
    };
    // 이전 보정에서 넣은 1개짜리 → 사진상 2개 스위치로 교체
    const old = p.fixtures.find((f) => f.name === '안방 조명 스위치' && f.status !== 'measured');
    if (old) {
      Object.assign(old, { name: '안방 스위치 (2개)', x: mb.maxX - 60, y: mb.minY + 1240, z: 1060, w: 20, d: 220, h: 90 });
      changes.push('안방 스위치를 2개로 수정');
    }
    const added = [
      add('안방 스위치 (2개)', mb.maxX - 70, mb.minY + 1130, mb.maxX - 50, mb.minY + 1350, 90, '#c9c9c9', 'switch', 1060),
      add('안방 에어컨 배관 단자', mb.maxX - 80, mb.minY + 1530, mb.maxX - 50, mb.minY + 1730, 180, '#d9d9d6', 'aircon', 1850),
      add('안방 에어컨 콘센트', mb.maxX - 70, mb.minY + 2630, mb.maxX - 50, mb.minY + 2710, 90, '#e9e9e6', 'outlet', 2020),
      add('안방 콘센트 (동쪽 벽)', mb.maxX - 70, mb.minY + 1830, mb.maxX - 50, mb.minY + 1990, 80, '#e9e9e6', 'outlet', 220),
      add('안방 콘센트 (북쪽 벽)', mb.minX + 2120, mb.minY + 50, mb.minX + 2280, mb.minY + 70, 80, '#e9e9e6', 'outlet', 220),
      add('안방 욕실 스위치 (환기·조명)', bb.minX - 70, bb.maxY - 1100, bb.minX - 50, bb.maxY - 940, 120, '#a9a9a9'),
      add('대피공간 조명 스위치', bb.minX - 70, bb.minY, bb.minX - 50, bb.minY + 80, 80, '#a9a9a9'),
    ].filter(Boolean).length;
    if (added) changes.push(`사진에서 확인한 스위치·콘센트 ${added}개 추가`);
  }
  return changes;
}
