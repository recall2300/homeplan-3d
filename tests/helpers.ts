import defaultProjectJson from '../src/data/default-project.json';
import { type Project, cloneProject, createEmptyProject, m } from '../src/core/project';

export function loadDefault(): Project {
  return cloneProject(defaultProjectJson as unknown as Project);
}

/** 3000 x 2000 직사각형 방 하나 (외벽 200) */
export function simpleRoom(): Project {
  const p = createEmptyProject('test');
  const pts = [
    [0, 0],
    [3000, 0],
    [3000, 2000],
    [0, 2000],
  ];
  p.vertices = pts.map(([x, y], i) => ({ id: `v${i}`, x, y }));
  p.walls = pts.map((_, i) => ({
    id: `w${i}`,
    a: `v${i}`,
    b: `v${(i + 1) % 4}`,
    kind: 'exterior' as const,
    thickness: m(200),
    height: m(2300),
    length: m(i % 2 === 0 ? 3000 : 2000),
  }));
  p.rooms = [
    {
      id: 'r1',
      name: '방',
      type: 'bedroom',
      vertexIds: ['v0', 'v1', 'v2', 'v3'],
      ceilingHeight: m(2300),
      trayCeiling: { enabled: false, height: m(2400), inset: 400 },
      innerWidth: m(0, 'unmeasured'),
      innerDepth: m(0, 'unmeasured'),
      measuredArea: m(0, 'unmeasured'),
    },
  ];
  return p;
}
