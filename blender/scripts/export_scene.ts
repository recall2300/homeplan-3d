// HomePlan 3D 저장소의 순수 로직(벽·개구부·가구 부품)을 그대로 써서
// 3D 장면을 상자/원기둥/바닥 다각형 목록(scene.json)으로 내보낸다.
// renderer3d.ts 의 '사실적(realistic)' 보기 규칙을 따른다. 단위: mm, 좌표: 평면 x(오른쪽), 평면 y(아래), 높이 z.
// 실행: node --experimental-transform-types --import ./register.mjs export_scene.ts <저장소 src 경로> <project.json> <furniture.json> <scene.json>
import { readFileSync, writeFileSync } from 'node:fs';

const [SRC, projectPath, furniturePath, outPath] = process.argv.slice(2);
const { wallGeom, wallPieces3D } = await import(SRC + '/models/wall.ts');
const { roomPolygon } = await import(SRC + '/models/room.ts');
const { openingGeom, doorSwing } = await import(SRC + '/models/opening.ts');
const { pointInPolygon } = await import(SRC + '/core/geometry.ts');
const { furnitureParts } = await import(SRC + '/furniture/shapes.ts');

const p = JSON.parse(readFileSync(projectPath, 'utf8'));
const furniture = JSON.parse(readFileSync(furniturePath, 'utf8'));

// renderer3d.ts 의 바닥 재질 (사실적 보기)
const FLOOR_REAL: Record<string, { kind: string; color: string }> = {
  living: { kind: 'wood', color: '#e3cfb4' },
  kitchen: { kind: 'wood', color: '#e3cfb4' },
  hallway: { kind: 'wood', color: '#e3cfb4' },
  bedroom: { kind: 'wood', color: '#e3cfb4' },
  dressroom: { kind: 'wood', color: '#e3cfb4' },
  storage: { kind: 'wood', color: '#cdb595' },
  other: { kind: 'wood', color: '#cdb595' },
  bathroom: { kind: 'tile', color: '#e3e8eb' },
  balcony: { kind: 'tile', color: '#a98f78' },
  utility: { kind: 'tile', color: '#d4d4d2' },
  entrance: { kind: 'tile', color: '#bdb8b0' },
};

type Mat = { name: string; color: string; rough: number; metal?: number; alpha?: number; kind?: string };
const mats: Record<string, Mat> = {};
const mat = (name: string, color: string, rough: number, metal = 0, alpha = 1, kind?: string): string => {
  if (!mats[name]) mats[name] = { name, color, rough, metal, alpha, kind };
  return name;
};

interface Prim {
  shape: 'box' | 'cyl';
  name: string;
  group: string;
  mat: string;
  // 크기: sx = 로컬 가로, sy = 로컬 깊이, sz = 높이 (원기둥은 sx = 지름)
  size: [number, number, number];
  // 중심: 평면 x, 평면 y, 높이
  center: [number, number, number];
  // 평면에서 로컬 가로축의 각도 (rad, atan2(dy, dx))
  angle: number;
}
const prims: Prim[] = [];
// three 의 rotY 값(r)과 평면 각도의 관계: 로컬 x → 평면 (cos(-r), sin(-r))
const addBox = (group: string, name: string, m: string, len: number, h: number, t: number, x: number, z: number, y: number, rotY: number) =>
  prims.push({ shape: 'box', name, group, mat: m, size: [len, t, h], center: [x, y, z], angle: -rotY });

const vmap = new Map(p.vertices.map((v: any) => [v.id, v]));

// 바닥 / 천장
const floors: any[] = [];
const ceilings: any[] = [];
for (const r of p.rooms) {
  const poly = roomPolygon(p, r, vmap);
  if (poly.length < 3) continue;
  const fr = FLOOR_REAL[r.type] ?? FLOOR_REAL.other;
  const m = mat(`floor_${fr.kind}_${fr.color.slice(1)}`, fr.color, fr.kind === 'wood' ? 0.55 : 0.35, 0, 1, fr.kind);
  floors.push({ name: `바닥_${r.name}`, room: r.id, type: r.type, mat: m, poly: poly.map((q: any) => [q.x, q.y]) });
  ceilings.push({
    name: `천장_${r.name}`,
    room: r.id,
    height: r.ceilingHeight.value,
    tray: r.trayCeiling?.enabled ? { height: r.trayCeiling.height.value, inset: r.trayCeiling.inset } : null,
    poly: poly.map((q: any) => [q.x, q.y]),
  });
}

// 벽 (개구부를 피한 조각) + 걸레받이·천장 몰딩
const roomPolys = p.rooms.map((r: any) => roomPolygon(p, r, vmap)).filter((q: any) => q.length >= 3);
const facesRoom = (x: number, y: number) => roomPolys.some((q: any) => pointInPolygon({ x, y }, q));
const wallExt = mat('wall_exterior', '#eeebe5', 0.92);
const wallInt = mat('wall_interior', '#f6f4ef', 0.92);
const trimMat = mat('trim', '#f3eee6', 0.6);
for (const w of p.walls) {
  if (w.kind === 'virtual') continue;
  const g = wallGeom(p, w, vmap);
  if (g.length < 1) continue;
  const H = w.height.value;
  const t = Math.max(w.thickness.value, 20);
  const angle = Math.atan2(g.dir.y, g.dir.x);
  const m = w.kind === 'exterior' ? wallExt : wallInt;
  for (const pc of wallPieces3D(p, w, H)) {
    const ext0 = pc.u0 <= 0.5 ? t / 2 - 0.5 : 0;
    const ext1 = pc.u1 >= g.length - 0.5 ? t / 2 - 0.5 : 0;
    const u0 = pc.u0 - ext0;
    const u1 = pc.u1 + ext1;
    const len = u1 - u0;
    const h = pc.z1 - pc.z0;
    if (len <= 0 || h <= 0) continue;
    const mid = (u0 + u1) / 2;
    const cx = g.a.x + g.dir.x * mid;
    const cy = g.a.y + g.dir.y * mid;
    prims.push({ shape: 'box', name: `벽_${w.id}`, group: '벽', mat: m, size: [len, t, h], center: [cx, cy, (pc.z0 + pc.z1) / 2], angle });
    for (const side of [1, -1]) {
      const nx = g.normal.x * side;
      const ny = g.normal.y * side;
      if (!facesRoom(cx + nx * (t / 2 + 60), cy + ny * (t / 2 + 60))) continue;
      const put = (nm: string, hh: number, depth: number, z: number) =>
        prims.push({ shape: 'box', name: nm, group: '몰딩', mat: trimMat, size: [len, depth, hh], center: [cx + nx * (t / 2 + depth / 2), cy + ny * (t / 2 + depth / 2), z], angle });
      if (pc.z0 <= 0.5) put(`걸레받이_${w.id}`, 70, 12, 35);
      if (pc.z1 >= H - 0.5) put(`천장몰딩_${w.id}`, 45, 22, H - 22.5);
    }
  }
}

// 개구부: 창 유리·창틀, 문틀, 문짝(80° 열림), 손잡이
const glass = mat('glass', '#cfe4f2', 0.05, 0, 0.28);
const frame = mat('frame', '#e6d7bf', 0.55);
const woodDoor = mat('door_wood', '#e5d6bf', 0.55);
const handle = mat('handle_metal', '#a9adb2', 0.3, 0.8);
for (const o of p.openings) {
  const og = openingGeom(p, o);
  if (!og) continue;
  const w = p.walls.find((x: any) => x.id === o.wallId);
  if (!w || w.kind === 'virtual') continue;
  const H = w.height.value;
  const rot = -Math.atan2(og.dir.y, og.dir.x);
  const cx = (og.start.x + og.end.x) / 2;
  const cz = (og.start.y + og.end.y) / 2;
  const width = o.width.value;
  const grp = o.type === 'window' ? '창문' : '문';
  if (o.type === 'window' || o.type === 'sliding') {
    const z0 = o.type === 'window' ? Math.min(o.sill.value, H) : 0;
    const z1 = Math.min(z0 + o.height.value, H);
    if (z1 > z0) {
      addBox(grp, `유리_${o.name}`, glass, width, z1 - z0, 20, cx, (z0 + z1) / 2, cz, rot);
      const fw = 45;
      const ft = Math.min(og.thickness, 80);
      const ux = Math.cos(-rot);
      const uz = Math.sin(-rot);
      const yMid = (z0 + z1) / 2;
      addBox(grp, `창틀_${o.name}`, frame, width, fw, ft, cx, z0 + fw / 2, cz, rot);
      addBox(grp, `창틀_${o.name}`, frame, width, fw, ft, cx, z1 - fw / 2, cz, rot);
      for (const s of [-1, 0, 1]) {
        const off = (s * (width - fw)) / 2;
        addBox(grp, `창틀_${o.name}`, frame, fw, z1 - z0, ft, cx + ux * off, yMid, cz + uz * off, rot);
      }
    }
  }
  if (o.type !== 'window') {
    const fw = 55;
    const depth = og.thickness + 24;
    const top = Math.min(o.height.value, H);
    const ux = Math.cos(-rot);
    const uz = Math.sin(-rot);
    for (const s2 of [-1, 1]) {
      const off = (s2 * (width + fw)) / 2;
      addBox(grp, `문틀_${o.name}`, frame, fw, top, depth, cx + ux * off, top / 2, cz + uz * off, rot);
    }
    if (top < H - 1) addBox(grp, `문틀_${o.name}`, frame, width + fw * 2, fw, depth, cx, top + fw / 2, cz, rot);
  }
  if (o.type === 'door') {
    const sw = doorSwing(p, o);
    if (!sw) continue;
    const doorH = Math.min(o.height.value, H) - 10;
    const leafW = width - 20;
    const ang = sw.startAngle + sw.sweep * (80 / 90);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    addBox('문', `문짝_${o.name}`, woodDoor, leafW, doorH, 38, sw.hinge.x + dx * (leafW / 2 + 10), doorH / 2, sw.hinge.y + dy * (leafW / 2 + 10), -ang);
    addBox('문', `손잡이_${o.name}`, handle, 120, 20, 80, sw.hinge.x + dx * (leafW - 60), 1000, sw.hinge.y + dy * (leafW - 60), -ang);
  }
}

// 고정 설비 (붙박이장·주방장·기둥·샤프트·콘센트 등): 앱과 같이 상자
for (const f of p.fixtures) {
  const m = mat(`fixture_${f.color.slice(1)}`, f.color, 0.8);
  addBox('설비', `설비_${f.name}`, m, f.w, f.h, f.d, f.x, f.z + f.h / 2, f.y, -(f.rotation * Math.PI) / 180);
}

// 가구: shapes.ts 의 부품 목록(앱의 기본 모델)과 같은 톤 규칙
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
function tone(t: string, base: string): [string, number, number] {
  const c = hex(base);
  switch (t) {
    case 'dark':
      return [toHex(c.map((v) => v * 0.55)), 0.6, 0];
    case 'light':
      return [toHex(c.map((v) => v + (1 - v) * 0.3)), 0.9, 0];
    case 'fabric':
      return ['#f2eee6', 0.95, 0];
    case 'metal':
      return ['#b9bec4', 0.35, 0.7];
    case 'screen':
      return ['#15171a', 0.15, 0];
    case 'white':
      return ['#eef0f2', 0.4, 0];
    default:
      return [base, 0.75, 0];
  }
}
for (const f of furniture) {
  const parts = furnitureParts(f.shapeKey, f.w, f.d, f.h);
  const r = -(f.rotation * Math.PI) / 180; // group.rotation.y
  const c = Math.cos(r);
  const s = Math.sin(r);
  for (const part of parts) {
    const [col, rough, metal] = tone(part.tone, f.color);
    const m = mat(`furn_${col.slice(1)}_${rough}_${metal}`, col, rough, metal);
    // three: Y 축 회전 → x' = x cos r + z sin r, z' = -x sin r + z cos r
    const wx = f.x + part.x * c + part.z * s;
    const wz = f.y + -part.x * s + part.z * c;
    prims.push({
      shape: part.shape,
      name: `가구_${f.name}`,
      group: `가구/${f.name}`,
      mat: m,
      size: [part.sx, part.sz, part.sy],
      center: [wx, wz, f.z + part.y],
      angle: -r,
    });
  }
}

writeFileSync(outPath, JSON.stringify({ units: 'mm', materials: mats, floors, ceilings, prims, furniture }, null, 0));
console.log(`floors ${floors.length}, prims ${prims.length}, materials ${Object.keys(mats).length}`);
