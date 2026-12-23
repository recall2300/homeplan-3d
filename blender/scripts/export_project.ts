import { writeFileSync } from 'node:fs';
const SRC = process.argv[2];
const out = process.argv[3];
const { cloneProject } = await import(SRC + '/core/project.ts');
const { applyPhotoFixes } = await import(SRC + '/core/fixes.ts');
const { applyUserMeasurements } = await import(SRC + '/core/measurements.ts');
const { planReconcile } = await import(SRC + '/core/measure-solver.ts');
const json = (await import(SRC + '/data/default-project.json', { with: { type: 'json' } })).default;
const p = cloneProject(json);
console.log('photo fixes', applyPhotoFixes(p));
console.log('measurements', applyUserMeasurements(p));
const rec = planReconcile(p); if (rec) { rec.apply(p); console.log('reconcile', rec.summary); }
writeFileSync(out, JSON.stringify(p, null, 1));
