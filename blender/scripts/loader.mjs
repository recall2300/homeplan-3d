import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('.') || spec.startsWith('/')) && ctx.parentURL) {
    const u = new URL(spec, ctx.parentURL);
    const p = fileURLToPath(u);
    if (!/\.\w+$/.test(p) && existsSync(p + '.ts')) return next(spec + '.ts', ctx);
    if (p.endsWith('.json')) return next(spec, { ...ctx, importAttributes: { type: 'json' } });
  }
  return next(spec, ctx);
}
